/**
 * 审批主体适配器：审批引擎与业务表之间的唯一接口
 *
 * 引擎不认识表单实例、新闻或外部单据，只依赖这里声明的五种能力：
 * 描述主体（标题/链接/字段值/字段清单）、按字段取引用、按字段取部门、
 * 写入节点可写字段、终态回写业务。
 */

import type {
	ApprovalInstanceResult,
	FlowFieldDescriptor,
} from "@fsdx/approval/schema";
import type { JsonValue } from "@fsdx/form-engine/schema";
import type { Db, Tx } from "#/db/index";
import type { ApprovalActorKind } from "#/db/schema";

/** 事务或普通连接：适配器写入时可与流程推进共用同一事务 */
export type ApprovalExecutor = Db | Tx;

/** 主体快照：启动审批与刷新时由适配器生成 */
export interface ApprovalSubjectSnapshot {
	title: string;
	/** 业务详情页地址（站内路由或外部 URL） */
	url?: string;
	/** 条件表达式与字段规则使用的扁平值域 */
	values: Record<string, JsonValue>;
	/** 字段清单：详情渲染、变更对比与可写字段校验的依据 */
	fields: FlowFieldDescriptor[];
	/** 业务侧版本标识（如表单实例修订号），用于检测审批期间的外部修改 */
	revision?: string;
	/** refId → 展示文案：详情与变更对比中的引用字段用 */
	refLabels?: Record<string, string>;
}

/** 节点可写字段的写入上下文 */
export interface ApprovalPatchContext {
	readonly actorId: string | null;
	readonly actorKind: ApprovalActorKind;
	/** 允许写入的字段（节点可写 ∩ 角色字段权限） */
	readonly allowedFields: readonly string[];
	/** 实例当前轮次 */
	readonly round: number;
	/** 事务执行器：主体写入与流程推进保持同一事务 */
	readonly executor?: ApprovalExecutor;
}

/** 终态回写上下文 */
export interface ApprovalOutcomeContext {
	readonly instanceId: string;
	readonly round: number;
	readonly actorId: string | null;
	readonly actorKind: ApprovalActorKind;
	readonly executor?: ApprovalExecutor;
}

/** 创建主体的入参：跨表单编排用，源单据字段映射成目标单据初始值 */
export interface ApprovalSubjectCreateInput {
	/** 目标主体标识（表单场景为表单定义 id） */
	readonly targetKey: string | null;
	readonly values: Record<string, JsonValue>;
	readonly submitterId: string | null;
	readonly submitterKind: ApprovalActorKind;
}

/** 主体适配器契约 */
export interface ApprovalSubjectAdapter {
	/** 主体类型标识，与 approval_binding.subject_type 一致 */
	readonly type: string;
	/** 主体是否可写（外部只读主体为 false） */
	readonly writable?: boolean;
	/** 读取主体快照 */
	describe(subjectId: string): Promise<ApprovalSubjectSnapshot>;
	/** 字段值 → 用户 id 列表（引用字段作审批人） */
	resolveFieldRef?(subjectId: string, fieldKey: string): Promise<string[]>;
	/** 字段值 → 部门 id 列表（字段部门负责人规则） */
	resolveFieldDepts?(subjectId: string, fieldKey: string): Promise<string[]>;
	/** 写入节点可写字段 */
	applyPatch?(
		subjectId: string,
		patch: Record<string, JsonValue>,
		context: ApprovalPatchContext,
	): Promise<void>;
	/** 终态回写业务（通过/驳回/退回/撤回/终止） */
	applyOutcome(
		subjectId: string,
		outcome: ApprovalInstanceResult,
		context: ApprovalOutcomeContext,
	): Promise<void>;
	/** 进入审批中：业务侧切到「审批中」状态（无此类状态的主体可不实现） */
	applyRunning?(
		subjectId: string,
		context: ApprovalOutcomeContext,
	): Promise<void>;
	/**
	 * 创建主体：跨表单编排用（审批通过后自动发起另一张单据）
	 *
	 * 不支持创建的主体（新闻、外部单据）不实现该方法，编排规则会校验并拒绝。
	 */
	createSubject?(
		input: ApprovalSubjectCreateInput,
	): Promise<{ subjectId: string; snapshot: ApprovalSubjectSnapshot }>;
}

const registry = new Map<string, ApprovalSubjectAdapter>();

/** 注册主体适配器（重名抛错，避免静默覆盖） */
export function registerApprovalSubjectAdapter(
	adapter: ApprovalSubjectAdapter,
): void {
	if (registry.has(adapter.type)) {
		throw new Error(`审批主体适配器已注册：${adapter.type}`);
	}
	registry.set(adapter.type, adapter);
}

/**
 * 确保内置适配器已注册
 *
 * 正常由 bootstrap 注册；开发态 HMR 可能重新求值模块导致注册表为空，
 * 这里按需惰性补齐一次（生产环境为无操作）。
 */
export async function ensureApprovalSubjectAdapters(): Promise<void> {
	if (registry.size > 0) return;
	const { registerApprovalSubjectAdapters } = await import(
		"./adapters/index.server"
	);
	registerApprovalSubjectAdapters();
}

/** 取主体适配器 */
export function getApprovalSubjectAdapter(
	type: string,
): ApprovalSubjectAdapter | undefined {
	return registry.get(type);
}

/** 主体是否已接入 */
export function hasApprovalSubjectAdapter(type: string): boolean {
	return registry.has(type);
}

/** 已注册的主体类型清单（配置页展示用） */
export function listApprovalSubjectTypes(): string[] {
	return [...registry.keys()];
}

/** 描述主体；未接入类型直接抛错，避免流程静默不启动 */
export async function describeApprovalSubject(
	type: string,
	subjectId: string,
): Promise<ApprovalSubjectSnapshot> {
	await ensureApprovalSubjectAdapters();
	const adapter = getApprovalSubjectAdapter(type);
	if (!adapter) throw new Error(`未接入审批主体类型：${type}`);
	return adapter.describe(subjectId);
}
