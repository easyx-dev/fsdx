/**
 * 批量导入：CSV / XLSX 解析（hucre）、列映射、逐行校验与分批写入
 *
 * 关键约束：**导入与单条提交走同一套服务端复校验**（validateInstanceData），
 * 否则会出现「界面里提交不了的数据，用 Excel 却能塞进去」的口径分裂。
 *
 * 失败行不阻断其它行：每行独立校验与写入，最终返回可下载的失败清单。
 */

import {
	type FieldAccess,
	type FormSchema,
	type JsonValue,
	normalizeFieldValue,
	type PersonContext,
	parseFormSchema,
} from "@fsdx/form-engine/schema";
import { parseCsv } from "hucre/csv";
import { readXlsx } from "hucre/xlsx";
import { db } from "#/db/index";
import { formInstance } from "#/db/schema";
import { buildRefSnapshot, validateInstanceData } from "./form-data.server";
import { getFormDefinition } from "./form-definition.server";
import {
	resolveReferenceLabels,
	validateReferences,
} from "./form-reference.server";
import { appendRevision } from "./form-revision.server";

/** 单元格值：hucre 返回的稠密矩形单元 */
export type CellValue = string | number | boolean | null | undefined | Date;

/** 解析结果 */
export interface ParsedSheet {
	/** 表头行 */
	headers: string[];
	/** 数据行（不含表头），每行与表头等长 */
	rows: CellValue[][];
}

/** 文件格式 */
export type ImportFormat = "csv" | "xlsx";

/** 单次导入的行数上限：每行都要做引用校验与独立写入，超限会拖垮单次请求 */
export const MAX_IMPORT_ROWS = 5000;

/** 行数守卫：解析入口与服务入口各校验一次（服务层是唯一能力入口） */
function assertImportRows(rows: readonly unknown[]): void {
	if (rows.length > MAX_IMPORT_ROWS) {
		throw new Error(
			`单次最多导入 ${MAX_IMPORT_ROWS} 行，当前 ${rows.length} 行，请拆分文件`,
		);
	}
}

/**
 * 解析上传文件为二维表
 *
 * 不在此处做字段校验——先让调用方拿到表头并完成列映射，
 * 避免「文件解析失败」与「数据不合法」两类错误混在一起难以定位。
 */
export async function parseImportSheet(args: {
	format: ImportFormat;
	/** XLSX 的二进制内容 */
	buffer?: Uint8Array;
	/** CSV 的文本内容 */
	text?: string;
}): Promise<ParsedSheet> {
	let grid: CellValue[][];

	if (args.format === "xlsx") {
		if (!args.buffer) throw new Error("缺少 XLSX 文件内容");
		const workbook = await readXlsx(args.buffer);
		grid = (workbook.sheets[0]?.rows ?? []) as CellValue[][];
	} else {
		if (args.text === undefined) throw new Error("缺少 CSV 内容");
		grid = parseCsv(args.text) as CellValue[][];
	}

	if (grid.length === 0) throw new Error("文件为空或没有可读取的工作表");

	// 单元格收敛为 JSON 可表达类型：Date 转 ISO 文本，其余保持原值
	grid = grid.map((row) =>
		row.map((cell) => {
			if (cell instanceof Date) return cell.toISOString();
			if (cell === undefined) return null;
			if (typeof cell === "object" && cell !== null)
				return JSON.stringify(cell);
			return cell as CellValue;
		}),
	);

	const headerRow = grid[0] ?? [];
	const headers = headerRow.map((cell) => String(cell ?? "").trim());
	const rows = grid
		.slice(1)
		.filter((row) => row.some((cell) => String(cell ?? "").trim()));

	assertImportRows(rows);
	return { headers, rows };
}

/** 列映射：表头文案 → 字段 key */
export type ColumnMapping = Record<string, string>;

/**
 * 智能列映射：按字段 label 与 key 匹配表头
 * 无法自动匹配的列留空，由用户在映射界面手工指定
 */
export function suggestColumnMapping(
	schema: FormSchema,
	headers: readonly string[],
): ColumnMapping {
	const mapping: ColumnMapping = {};
	const fields = schema.fields.filter(
		(field) =>
			field.type !== "group" &&
			field.type !== "divider" &&
			field.type !== "subform",
	);
	for (const header of headers) {
		if (!header) continue;
		const hit =
			fields.find((field) => field.label === header) ??
			fields.find((field) => field.key === header) ??
			fields.find(
				(field) => field.label.includes(header) || header.includes(field.label),
			);
		if (hit) mapping[header] = hit.key;
	}
	return mapping;
}

/** 单元格 → 字段值：日期等按字段类型归一，其余交给 normalizeFieldValue */
function cellToValue(
	schema: FormSchema,
	fieldKey: string,
	cell: CellValue,
): unknown {
	const field = schema.fields.find((item) => item.key === fieldKey);
	if (!field) return cell;
	if (cell instanceof Date) {
		return field.type === "date"
			? cell.toISOString().slice(0, 10)
			: cell.toISOString().slice(0, 19).replace("T", " ");
	}
	if (typeof cell === "string") {
		const trimmed = cell.trim();
		if (!trimmed) return null;
		// 多值字段：支持顿号、逗号、分号分隔
		if (
			field.type === "multiSelect" ||
			field.type === "checkbox" ||
			(field.type === "reference" && field.reference?.multiple)
		) {
			return trimmed
				.split(/[、,;]/)
				.map((item) => item.trim())
				.filter(Boolean);
		}
		return trimmed;
	}
	return normalizeFieldValue(field, cell);
}

/** 行数据转换为字段数据对象 */
function rowToData(
	schema: FormSchema,
	headers: readonly string[],
	row: CellValue[],
	mapping: ColumnMapping,
): Record<string, JsonValue> {
	const data: Record<string, JsonValue> = {};
	headers.forEach((header, index) => {
		const fieldKey = mapping[header];
		if (!fieldKey) return;
		data[fieldKey] = cellToValue(schema, fieldKey, row[index]) as JsonValue;
	});
	return data;
}

/** 预览结果 */
export interface ImportPreview {
	/** 可导入行数 */
	validCount: number;
	/** 失败行（行号从 1 开始，对应文件中的数据行序号） */
	errors: Array<{ row: number; fieldKey: string; message: string }>;
	/** 前若干行的解析结果（界面预览用） */
	sample: Array<Record<string, JsonValue>>;
}

/** 预览：逐行校验但不写库 */
export async function previewImport(args: {
	definitionId: string;
	sheet: ParsedSheet;
	mapping: ColumnMapping;
	person?: PersonContext;
	fieldAccess?: Readonly<Record<string, FieldAccess>>;
	sampleSize?: number;
}): Promise<ImportPreview> {
	assertImportRows(args.sheet.rows);
	const schema = await loadSchema(args.definitionId);
	const errors: ImportPreview["errors"] = [];
	const sample: Array<Record<string, JsonValue>> = [];
	let validCount = 0;

	for (const [index, row] of args.sheet.rows.entries()) {
		const rowNumber = index + 1;
		const raw = rowToData(schema, args.sheet.headers, row, args.mapping);
		const validated = await validateInstanceData(schema, raw, {
			person: args.person,
			fieldAccess: args.fieldAccess,
			validateReference: validateReferences,
		});
		if (validated.issues.length > 0) {
			for (const issue of validated.issues) {
				errors.push({
					row: rowNumber,
					fieldKey: issue.fieldKey,
					message: issue.message,
				});
			}
			continue;
		}
		validCount += 1;
		if (sample.length < (args.sampleSize ?? 5)) sample.push(validated.data);
	}

	return { validCount, errors, sample };
}

/** 导入结果 */
export interface ImportResult {
	imported: number;
	failed: number;
	errors: Array<{ row: number; fieldKey: string; message: string }>;
}

/**
 * 执行导入：逐行校验 → 写入实例 → 落 import 来源修订
 *
 * 单实例部署、无并发迁移压力，故用逐行写入换取「失败行定位准确」；
 * 大批量（>1 万行）应先拆文件，避免单请求过长。
 */
export async function commitImport(args: {
	definitionId: string;
	sheet: ParsedSheet;
	mapping: ColumnMapping;
	actor: { userId: string; kind: "admin" | "client" };
	person?: PersonContext;
	fieldAccess?: Readonly<Record<string, FieldAccess>>;
}): Promise<ImportResult> {
	assertImportRows(args.sheet.rows);
	const definition = await loadDefinition(args.definitionId);
	const schema = definition.schema;
	const errors: ImportResult["errors"] = [];
	let imported = 0;

	for (const [index, row] of args.sheet.rows.entries()) {
		const rowNumber = index + 1;
		const raw = rowToData(schema, args.sheet.headers, row, args.mapping);
		const validated = await validateInstanceData(schema, raw, {
			person: args.person,
			fieldAccess: args.fieldAccess,
			validateReference: validateReferences,
		});
		if (validated.issues.length > 0) {
			for (const issue of validated.issues) {
				errors.push({
					row: rowNumber,
					fieldKey: issue.fieldKey,
					message: issue.message,
				});
			}
			continue;
		}

		try {
			const refSnapshot = await buildRefSnapshot(
				schema,
				validated.data,
				resolveReferenceLabels,
			);
			const [created] = await db
				.insert(formInstance)
				.values({
					definitionId: definition.id,
					definitionVersion: definition.version,
					schemaSnapshot: schema,
					data: validated.data,
					refSnapshot,
					status: "submitted",
					submitterId: args.actor.userId,
					submitterKind: args.actor.kind,
					submittedAt: new Date(),
				})
				.returning({ id: formInstance.id });

			await appendRevision({
				instanceId: created.id,
				data: validated.data,
				refSnapshot,
				changedBy: args.actor.userId,
				changedByKind: args.actor.kind,
				source: "import",
			});
			imported += 1;
		} catch (error) {
			errors.push({
				row: rowNumber,
				fieldKey: "",
				message: error instanceof Error ? error.message : "写入失败",
			});
		}
	}

	return { imported, failed: errors.length, errors };
}

/** 读定义（优先发布版本，未发布时退回草稿，供预览/导入使用） */
async function loadDefinition(definitionId: string) {
	const definition = await getFormDefinition(definitionId);
	if (!definition) throw new Error("表单不存在或已删除");
	const parsed = parseFormSchema(definition.schema);
	if (!parsed.ok) throw new Error("表单定义已损坏，无法导入");
	return {
		id: definition.id,
		version: definition.version,
		schema: parsed.schema,
		isPublished: definition.isPublished,
	};
}

/** 只取 schema（预览用，允许未发布表单先试导入） */
async function loadSchema(definitionId: string): Promise<FormSchema> {
	const definition = await loadDefinition(definitionId);
	return definition.schema;
}
