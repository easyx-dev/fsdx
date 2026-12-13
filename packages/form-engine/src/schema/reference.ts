/**
 * 引用源模型：引擎只持不透明 refId，目标表结构完全由宿主适配器封装
 *
 * 为什么统一为字符串而非结构化对象：
 * 1. 目标主键可能是 uuid、业务码、联合主键，甚至不是数据库表（外部系统记录）；
 *    若存成对象，jsonb 结构会随引用源类型分叉，GIN 等值筛选、列生成与 AI 契约全要特例；
 * 2. 编码成单字符串后，无论目标表是单键还是复合键，等值筛选与索引照常工作；
 * 3. 快照只冻结 { refId, label }，目标数据被删时仍能降级显示。
 *
 * 三条硬约束（宿主实现必须遵守，否则历史数据会失效）：
 * - encodeIdentity 必须使用**不可变**标识（uuid 或稳定业务码）。用会变的自然键（如允许修改的
 *   部门编码）会让历史引用失联——提交时快照只保住「显示」，保不住「关联」。
 * - 编码必须可逆且无歧义（分隔符要转义，或直接 base64url(JSON)）。
 * - 唯一性与可见性校验（软删过滤、跨组织隔离）由适配器负责；引擎的 lint 只能校验引用源是否已声明。
 */

import type { FunctionRegistry } from "./expression";
import type { Aggregation } from "./form.constants";

/** 引用候选项：refId 为不透明标识，label 为展示文案 */
export interface RefOption {
	refId: string;
	label: string;
	disabled?: boolean;
}

/** 引用源的可用字段声明（跨表汇总与 lookup 取数依赖它） */
export interface RefFieldDef {
	key: string;
	label: string;
	/** 该字段支持的聚合方式；缺省表示只能取值、不能聚合 */
	aggs?: readonly Aggregation[];
}

/** 搜索参数 */
export interface RefSearchParams {
	keyword: string;
	page: number;
	pageSize: number;
	/** source 为 form 时指向的目标表单编码 */
	formCode?: string;
}

/** 引用 ID 校验问题 */
export interface RefValidationIssue {
	refId: string;
	code: string;
	message: string;
}

/** 引用标签快照：字段路径（含子表单位置，如 `items[0].assignee`） → 提交时冻结的标签 */
export type RefSnapshotMap = Record<
	string,
	Array<{ refId: string; label: string }>
>;

/** 引用源适配器：宿主按 source key 注册实现 */
export interface ReferenceSource {
	/** 引用源标识（user / dept / org / form / 衍生项目自定义） */
	readonly key: string;
	/** 展示名 */
	readonly label: string;
	/** 该源是否天然多值（字段仍可按字段级 multiple 覆盖） */
	readonly multiple?: boolean;
	/** 目标记录 → refId；缺省表示直接取记录 id */
	readonly encodeIdentity?: (record: Record<string, unknown>) => string;
	/** 搜索分页（客户端经 SFn 实现） */
	readonly search?: (params: RefSearchParams) => Promise<RefOption[]>;
	/** refId → 标签（回显与快照）；ctx 用于 form 源定位目标表单 */
	readonly resolveLabels?: (
		refIds: readonly string[],
		ctx?: { formCode?: string },
	) => Promise<RefOption[]>;
	/** 存在性与可见性校验（服务端实现） */
	readonly validateIds?: (
		refIds: readonly string[],
		ctx: { formCode?: string },
	) => Promise<RefValidationIssue[]>;
	/** 可汇总字段清单 */
	readonly listFields?: (ctx: { formCode?: string }) => Promise<RefFieldDef[]>;
	/**
	 * 批量取引用记录的某个字段值（lookup 字段用）
	 * 与 aggregateBatch 的分工：取单值 vs 聚合
	 */
	readonly fetchValues?: (
		refIds: readonly string[],
		field: string,
		ctx: { formCode?: string },
	) => Promise<Array<{ refId: string; value: unknown }>>;
	/** 批量聚合：rows 为每行记录的引用集合，返回与之等长的聚合值 */
	readonly aggregateBatch?: (
		rows: ReadonlyArray<readonly string[]>,
		field: string,
		agg: Aggregation,
		ctx: { formCode?: string },
	) => Promise<Array<number | null>>;
}

/** 引擎运行时：引用源注册表 + 函数库，显式传入而非全局单例 */
export interface FormEngineRuntime {
	readonly references: ReadonlyMap<string, ReferenceSource>;
	readonly functions: FunctionRegistry;
}

/** 运行时构建选项 */
export interface CreateRuntimeOptions {
	references: readonly ReferenceSource[];
	functions: FunctionRegistry;
}

/**
 * 构建运行时并校验引用源唯一性
 * 同名重复注册直接抛错——避免「后注册静默覆盖」导致线上取数来源与代码不符
 */
export function createFormEngineRuntime(
	options: CreateRuntimeOptions,
): FormEngineRuntime {
	const table = new Map<string, ReferenceSource>();
	for (const source of options.references) {
		if (table.has(source.key)) {
			throw new Error(`引用源「${source.key}」重复注册`);
		}
		table.set(source.key, source);
	}
	return { references: table, functions: options.functions };
}

/** 取引用源，缺失时报错（配置错误应在开发期暴露，而非静默返回空） */
export function getReferenceSource(
	runtime: FormEngineRuntime,
	key: string,
): ReferenceSource {
	const source = runtime.references.get(key);
	if (!source) {
		throw new Error(`未注册的引用源「${key}」`);
	}
	return source;
}

/** 引用源 key 清单：注入 AI 契约，避免模型编造数据源 */
export function listReferenceSources(
	runtime: FormEngineRuntime,
): Array<{ key: string; label: string; multiple: boolean }> {
	return [...runtime.references.values()].map((source) => ({
		key: source.key,
		label: source.label,
		multiple: source.multiple ?? false,
	}));
}

/**
 * 引用值归一为字符串数组
 * 单选存字符串、多选存字符串数组；落库与筛选时统一按数组处理更省分支
 */
export function toRefIdList(value: unknown): string[] {
	if (value === null || value === undefined || value === "") return [];
	if (Array.isArray(value)) {
		return value
			.filter((item): item is string => typeof item === "string")
			.map((item) => item.trim())
			.filter(Boolean);
	}
	return typeof value === "string" ? [value.trim()].filter(Boolean) : [];
}
