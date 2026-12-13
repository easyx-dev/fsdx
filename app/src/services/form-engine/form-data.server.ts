/**
 * 实例数据的服务端复校验与引用快照构建
 *
 * 为什么服务端必须重算一遍：客户端校验可被绕过（直接调 Server Function 或 API），
 * 必填、条件显隐、字段可写性与引用存在性都必须在服务端按**实例自己的 schema 快照**复算。
 * 这里不读 cookie / request 全局态——调用者上下文显式传入，将来接开放 API 可直接复用。
 */

import {
	collectDefaultValues,
	DEFAULT_FUNCTION_REGISTRY,
	type FieldAccess,
	type FormField,
	type FormSchema,
	type JsonValue,
	normalizeFormData,
	type PersonContext,
	type RefOption,
	type RefSnapshotMap,
	resolveFieldStates,
	toRefIdList,
	validateValues,
} from "@fsdx/form-engine/schema";

/** 引用校验函数：由宿主注入（不同引用源实现不同） */
export type ReferenceValidator = (
	source: string,
	refIds: readonly string[],
	ctx: { formCode?: string },
) => Promise<Array<{ refId: string; message: string }>>;

/** 引用标签解析函数 */
export type ReferenceLabelResolver = (
	source: string,
	refIds: readonly string[],
	ctx: { formCode?: string },
) => Promise<RefOption[]>;

/** 复校验选项 */
export interface ValidateInstanceOptions {
	/** 人员类函数上下文 */
	person?: PersonContext;
	/** 字段级权限：非可写字段的提交值会被剔除 */
	fieldAccess?: Readonly<Record<string, FieldAccess>>;
	/** 引用 id 存在性校验；缺省时跳过 */
	validateReference?: ReferenceValidator;
}

/** 单条数据问题 */
export interface InstanceDataIssue {
	fieldKey: string;
	code: string;
	message: string;
}

/** 复校验结果 */
export interface InstanceValidationResult {
	/** 规范化后的数据（可直接入库） */
	data: Record<string, JsonValue>;
	/** 数据问题；非空即不可提交 */
	issues: InstanceDataIssue[];
}

/**
 * 按实例快照复校验数据
 *
 * 顺序：规范化 → 解算联动状态 → 必填与范围校验 → 引用存在性。
 * 计算字段的值一律以解算结果为准（忽略用户提交值，防止伪造）。
 */
export async function validateInstanceData(
	schema: FormSchema,
	rawData: Record<string, JsonValue>,
	options: ValidateInstanceOptions = {},
): Promise<InstanceValidationResult> {
	const normalized = normalizeFormData(schema.fields, rawData) as Record<
		string,
		JsonValue
	>;

	const { states, issues: ruleIssues } = resolveFieldStates(
		schema.fields,
		schema.rules ?? [],
		{
			values: normalized,
			functions: DEFAULT_FUNCTION_REGISTRY,
			person: options.person,
		},
	);

	const data: Record<string, JsonValue> = { ...normalized };
	// 计算字段与派生字段以解算值覆盖
	for (const [key, state] of Object.entries(states)) {
		if (state.computed) data[key] = state.value as JsonValue;
	}
	// 非可写字段剔除提交值（库中原值由调用方保留），且不参与必填校验——
	// 否则「字段被权限隐藏」会让用户永远无法提交
	for (const [key, access] of Object.entries(options.fieldAccess ?? {})) {
		if (access === "write") continue;
		delete data[key];
		const state = states[key];
		if (state) state.required = false;
	}

	const issues: InstanceDataIssue[] = [
		...validateValues(schema.fields, data, states),
		...ruleIssues.map((issue) => ({
			fieldKey: issue.fieldKey ?? "",
			code: issue.code,
			message: issue.message,
		})),
	];

	if (options.validateReference) {
		issues.push(
			...(await validateReferenceValues(
				schema,
				data,
				options.validateReference,
			)),
		);
	}

	return { data, issues };
}

/** 校验顶层引用字段的 refId 是否存在且可见 */
async function validateReferenceValues(
	schema: FormSchema,
	data: Record<string, JsonValue>,
	validate: ReferenceValidator,
): Promise<InstanceDataIssue[]> {
	const issues: InstanceDataIssue[] = [];
	for (const field of schema.fields) {
		if (field.type !== "reference") continue;
		const refIds = toRefIdList(data[field.key]);
		if (refIds.length === 0) continue;
		const found = await validate(field.reference?.source ?? "", refIds, {
			formCode: field.reference?.formCode,
		});
		for (const item of found) {
			issues.push({
				fieldKey: field.key,
				code: "invalid_reference",
				message: item.message,
			});
		}
	}

	// 子表单内的引用字段按行校验，错误定位带行下标
	for (const field of schema.fields) {
		if (field.type !== "subform") continue;
		const rows = Array.isArray(data[field.key])
			? (data[field.key] as Array<Record<string, JsonValue>>)
			: [];
		for (const [index, row] of rows.entries()) {
			for (const child of field.children ?? []) {
				if (child.type !== "reference") continue;
				const refIds = toRefIdList(row[child.key]);
				if (refIds.length === 0) continue;
				const found = await validate(child.reference?.source ?? "", refIds, {
					formCode: child.reference?.formCode,
				});
				for (const item of found) {
					issues.push({
						fieldKey: `${field.key}[${index}].${child.key}`,
						code: "invalid_reference",
						message: item.message,
					});
				}
			}
		}
	}

	return issues;
}

/**
 * 构建提交时的引用标签快照（键为字段路径，子表单内为 `items[0].assignee`）
 *
 * 只在提交时冻结，草稿不写：OA 单据常作审计凭证，显示内容不应因用户改名
 * 或部门撤销而变形；同时保留 refId 以维持真正的关联能力。
 */
export async function buildRefSnapshot(
	schema: FormSchema,
	data: Record<string, JsonValue>,
	resolveLabels: ReferenceLabelResolver,
): Promise<RefSnapshotMap> {
	const snapshot: RefSnapshotMap = {};

	const freeze = async (
		field: FormField,
		refIds: readonly string[],
		path: string,
	) => {
		if (refIds.length === 0) return;
		const labels = await resolveLabels(field.reference?.source ?? "", refIds, {
			formCode: field.reference?.formCode,
		});
		snapshot[path] = labels.map((option) => ({
			refId: option.refId,
			label: option.label,
		}));
	};

	for (const field of schema.fields) {
		if (field.type === "reference") {
			await freeze(field, toRefIdList(data[field.key]), field.key);
			continue;
		}
		if (field.type !== "subform") continue;
		const rows = Array.isArray(data[field.key])
			? (data[field.key] as Array<Record<string, JsonValue>>)
			: [];
		for (const [index, row] of rows.entries()) {
			for (const child of field.children ?? []) {
				if (child.type !== "reference") continue;
				await freeze(
					child,
					toRefIdList(row[child.key]),
					`${field.key}[${index}].${child.key}`,
				);
			}
		}
	}

	return snapshot;
}

/** 新建实例时的初始数据（字段默认值 + 子表单空数组） */
export function initialInstanceData(
	schema: FormSchema,
): Record<string, JsonValue> {
	return collectDefaultValues(schema.fields) as Record<string, JsonValue>;
}
