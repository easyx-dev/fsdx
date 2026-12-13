/**
 * 审批流程 DSL 的类型定义（zod 定义见 flow.schema.ts）
 *
 * 流程用「节点 + 边」的图模型表达：边携带条件决定走向，节点位置随 DSL 持久化，
 * 设计器与只读流程图共用同一份坐标，刷新与重开不变形。
 *
 * 执行语义是令牌驱动：网关分流产生多条分支，汇合节点按配对分组收齐后放行；
 * 审批节点可按 returnTargets 回退，回退在同轮内以新的 entrySeq 重入。
 */

import type {
	ApprovalMode,
	ApprovalNodeRunStatus,
	ApprovalTaskStatus,
	CalendarMode,
	EmptyApproverPolicy,
	EscalationAction,
	FlowNodeKind,
	GatewayDirection,
	GatewayMode,
	ProgressNodeState,
	RejectStrategy,
	SelfPolicy,
	TimeoutAction,
	WithdrawPolicy,
} from "./flow.constants";

/** 画布坐标（左上角原点的设计器坐标） */
export interface FlowPoint {
	readonly x: number;
	readonly y: number;
}

/** 规则级条件：命中才参与解析，使同一节点可按条件选不同审批人 */
export interface ConditionalRule {
	/** 条件表达式；为空表示恒命中 */
	readonly condition?: string;
}

/** 审批人解析规则：一个节点可配置多条，结果取并集 */
export type ApproverRule =
	| ({
			readonly type: "user";
			readonly userIds: readonly string[];
	  } & ConditionalRule)
	| ({
			readonly type: "role";
			readonly roleIds: readonly string[];
	  } & ConditionalRule)
	| ({
			readonly type: "dept_leader";
			readonly dept: "submitter" | "field";
			readonly fieldKey?: string;
	  } & ConditionalRule)
	| ({ readonly type: "submitter_leader" } & ConditionalRule)
	| ({ readonly type: "field"; readonly fieldKey: string } & ConditionalRule)
	| ({ readonly type: "submitter" } & ConditionalRule)
	| ({ readonly type: "external" } & ConditionalRule);

/** 超时升级的一级：超时 afterHours 小时后执行 action */
export interface FlowEscalationLevel {
	/** 超时时长（小时），按节点的 calendar 口径换算 */
	readonly afterHours: number;
	readonly action: EscalationAction;
	/** notify / transfer / add_sign 的接收人 */
	readonly target?: readonly ApproverRule[];
	/** 升级留痕意见 */
	readonly comment?: string;
}

interface BaseNode {
	readonly id: string;
	readonly name?: string;
	readonly position: FlowPoint;
	readonly kind: FlowNodeKind;
}

export interface StartNode extends BaseNode {
	readonly kind: "start";
}

export interface EndNode extends BaseNode {
	readonly kind: "end";
}

/** 审批节点 */
export interface ApproveNode extends BaseNode {
	readonly kind: "approve";
	readonly name: string;
	/** 审批人规则（并集，逐条按 condition 过滤） */
	readonly approver: readonly ApproverRule[];
	/** 单人 / 或签 / 会签 */
	readonly mode: ApprovalMode;
	/** 会签驳回策略，缺省 any（任一驳回即终止） */
	readonly rejectStrategy?: RejectStrategy;
	/** 节点内可写字段（与角色字段权限取更严格者） */
	readonly writableFields?: readonly string[];
	/** 同意时必须填写意见 */
	readonly commentRequired?: boolean;
	/** 时限（小时）：写入任务 dueAt */
	readonly dueHours?: number;
	/** 时限计算口径，缺省 natural */
	readonly calendar?: CalendarMode;
	/** 超时决议 */
	readonly timeoutAction?: TimeoutAction;
	/** 超时升级链：按顺序逐级执行 */
	readonly escalation?: readonly FlowEscalationLevel[];
	/** 审批人恰好是发起人时的策略 */
	readonly selfPolicy?: SelfPolicy;
	/** 允许回退到的目标节点：落在此列表内的节点可作为回退目标 */
	readonly returnTargets?: readonly string[];
}

/** 抄送节点：到达即通知，不产生待办 */
export interface CcNode extends BaseNode {
	readonly kind: "cc";
	readonly name: string;
	readonly recipients: readonly ApproverRule[];
}

/** 自动通过节点：条件命中即记一条 auto_approve 记录并继续 */
export interface AutoNode extends BaseNode {
	readonly kind: "auto";
	readonly name: string;
	/** 进入条件：不满足则跳过该节点 */
	readonly condition?: string;
}

/**
 * 网关：分流与汇合共用一种节点类型，靠 direction 区分
 *
 * 同一对 spawn/join 通过 pairId 配对：分流时给每个后继令牌打上 splitGroupId，
 * 汇合节点收齐该组令牌后放行。
 */
export interface GatewayNode extends BaseNode {
	readonly kind: "gateway";
	readonly name: string;
	/** 并行（全部分支）/ 包容（条件命中的分支）/ 排他（首个命中分支） */
	readonly mode: GatewayMode;
	readonly direction: GatewayDirection;
	/** 配对组 id：同一对分流与汇合节点取值相同 */
	readonly pairId: string;
}

/** 延时节点：令牌等待到指定时长后由定时任务激活 */
export interface DelayNode extends BaseNode {
	readonly kind: "delay";
	readonly name: string;
	/** 等待小时数（与 until 二选一） */
	readonly hours?: number;
	/** 等到某时刻的表达式（与 hours 二选一），求值为日期时间 */
	readonly until?: string;
	/** 时长计算口径，缺省 natural */
	readonly calendar?: CalendarMode;
}

export type FlowNode =
	| StartNode
	| ApproveNode
	| CcNode
	| AutoNode
	| GatewayNode
	| DelayNode
	| EndNode;

/** 连线：条件命中决定走向，priority 大者优先，isDefault 为兜底 */
export interface FlowEdge {
	readonly id: string;
	readonly source: string;
	readonly target: string;
	/** 条件表达式；为空表示无条件命中 */
	readonly condition?: string;
	/** 条件标签（画布展示，缺省用条件原文） */
	readonly label?: string;
	readonly priority?: number;
	readonly isDefault?: boolean;
}

/** 流程定义（发布后不可变） */
export interface ApprovalFlowConfig {
	readonly version: 1;
	readonly title?: string;
	/** 主类型：form_instance / news / external / * */
	readonly subjectType?: string;
	/** 解析不出审批人时的策略（节点级无覆盖时使用） */
	readonly emptyApproverPolicy: EmptyApproverPolicy;
	/** 撤回策略：严格（本轮无任何处理）/ 放宽（未终结即可） */
	readonly withdrawPolicy?: WithdrawPolicy;
	readonly nodes: readonly FlowNode[];
	readonly edges: readonly FlowEdge[];
}

/** 条件求值可用的主体字段描述 */
export interface FlowFieldDescriptor {
	readonly key: string;
	readonly label: string;
	/** 字段类型（用于 AI 契约与值格式化提示） */
	readonly type?: string;
}

/** 校验/预览时的上下文 */
export interface FlowValidationOptions {
	/** 主体可用字段（条件与可写字段的引用依据） */
	readonly fields?: readonly FlowFieldDescriptor[];
}

/** 一条校验问题 */
export interface FlowIssue {
	readonly code: string;
	readonly message: string;
	readonly severity: "error" | "warn";
	/** 定位路径，如 nodes.2.approver */
	readonly path?: string;
}

/** 单个节点的一次激活（回退重入与并行分支会产生多条） */
export interface FlowNodeActivation {
	readonly nodeId: string;
	readonly entrySeq: number;
	readonly state: ProgressNodeState;
}

/** 只读流程图的进度着色输入 */
export interface FlowProgress {
	/** 主激活节点（首个活跃节点），供列表页展示 */
	readonly currentNodeId?: string | null;
	/** 同时活跃的节点集合（并行分支） */
	readonly activeNodeIds?: readonly string[];
	readonly nodeStates: Readonly<Record<string, ProgressNodeState>>;
	readonly edgeStates?: Readonly<Record<string, "taken" | "skipped">>;
	/** 多次进入时的激活明细（回退与并行分支） */
	readonly activations?: readonly FlowNodeActivation[];
}

/** 列表与详情页使用的节点摘要（`summarizeFlowNodes` 的返回契约） */
export interface FlowNodeSummary {
	readonly id: string;
	readonly kind: FlowNodeKind;
	readonly name: string;
	/** 审批人 / 抄送人的规则类型（供 AI 上下文，非展示文案） */
	readonly approverLabels: string[];
	readonly mode: ApprovalMode | null;
	readonly dueHours?: number;
	/** 面向人的节点摘要（由 describeFlowNode 生成） */
	readonly detail: string;
}

/** 节点运行态（服务端返回，供进度图与统计） */
export interface FlowNodeRun {
	readonly nodeId: string;
	readonly round: number;
	readonly entrySeq: number;
	readonly status: ApprovalNodeRunStatus;
	readonly startedAt: string | null;
	readonly finishedAt: string | null;
	readonly skipReason?: string | null;
}

/** 任务快照（服务端返回，供详情页展示处理人） */
export interface FlowTaskView {
	readonly id: string;
	readonly nodeId: string;
	readonly round: number;
	readonly entrySeq: number;
	readonly status: ApprovalTaskStatus;
	readonly assigneeId: string | null;
	readonly assigneeName: string | null;
	readonly assigneeExternalId?: string | null;
	readonly dueAt: string | null;
	readonly completedAt: string | null;
}
