/**
 * 审批流程 DSL 的枚举与阈值常量
 *
 * 取值统一在此声明，避免视图层、服务端与 AI 契约各写一份字符串而漂移。
 */

/** 节点类型：开始 / 审批 / 抄送 / 自动通过 / 网关 / 延时 / 结束 */
export const FLOW_NODE_KINDS = [
	"start",
	"approve",
	"cc",
	"auto",
	"gateway",
	"delay",
	"end",
] as const;
export type FlowNodeKind = (typeof FLOW_NODE_KINDS)[number];

/** 审批人解析规则类型 */
export const APPROVER_RULE_TYPES = [
	"user",
	"role",
	"dept_leader",
	"submitter_leader",
	"field",
	"submitter",
	"external",
] as const;
export type ApproverRuleType = (typeof APPROVER_RULE_TYPES)[number];

/** 节点多人规则：单人 / 或签（任一通过）/ 会签（全员通过） */
export const APPROVAL_MODES = ["single", "or", "all"] as const;
export type ApprovalMode = (typeof APPROVAL_MODES)[number];

/** 会签驳回策略：任一驳回即终止 / 驳回后继续收集意见 / 多数通过 */
export const REJECT_STRATEGIES = ["any", "continue", "majority"] as const;
export type RejectStrategy = (typeof REJECT_STRATEGIES)[number];

/** 网关模式：并行（全部分支）/ 包容（条件命中的分支）/ 排他（首个命中分支） */
export const GATEWAY_MODES = ["parallel", "inclusive", "exclusive"] as const;
export type GatewayMode = (typeof GATEWAY_MODES)[number];

/** 网关方向：分流 / 汇合 */
export const GATEWAY_DIRECTIONS = ["split", "join"] as const;
export type GatewayDirection = (typeof GATEWAY_DIRECTIONS)[number];

/** 超时决议 */
export const TIMEOUT_ACTIONS = ["none", "approve", "reject"] as const;
export type TimeoutAction = (typeof TIMEOUT_ACTIONS)[number];

/** 超时升级动作：提醒上级 / 转交上级 / 加签上级 / 自动通过 / 自动驳回 */
export const ESCALATION_ACTIONS = [
	"notify",
	"transfer",
	"add_sign",
	"auto_approve",
	"auto_reject",
] as const;
export type EscalationAction = (typeof ESCALATION_ACTIONS)[number];

/** 时限计算口径：自然小时 / 工作日小时（需配置工作日历） */
export const CALENDAR_MODES = ["natural", "workday"] as const;
export type CalendarMode = (typeof CALENDAR_MODES)[number];

/** 解析不出审批人时的策略：跳过该节点 / 报错阻塞 */
export const EMPTY_APPROVER_POLICIES = ["skip", "error"] as const;
export type EmptyApproverPolicy = (typeof EMPTY_APPROVER_POLICIES)[number];

/** 审批人恰好是发起人时的处理：自动通过 / 保留为任务 / 跳过 */
export const SELF_POLICIES = ["auto", "keep", "skip"] as const;
export type SelfPolicy = (typeof SELF_POLICIES)[number];

/** 撤回策略：严格（本轮无任何处理）/ 放宽（未终结即可撤回） */
export const WITHDRAW_POLICIES = ["strict", "any"] as const;
export type WithdrawPolicy = (typeof WITHDRAW_POLICIES)[number];

/** 审批动作（写入审批记录，不可改删） */
export const APPROVAL_ACTIONS = [
	"submit",
	"resubmit",
	"approve",
	"reject",
	"return",
	"return_to",
	"transfer",
	"revoke_transfer",
	"add_sign",
	"cc",
	"auto_approve",
	"auto_reject",
	"escalate",
	"withdraw",
	"cancel",
	"suspend",
	"resume",
	"skip",
	"condition_error",
] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];

/** 任务状态 */
export const TASK_STATUSES = [
	"pending",
	"done",
	"skipped",
	"canceled",
] as const;
export type ApprovalTaskStatus = (typeof TASK_STATUSES)[number];

/** 节点运行状态 */
export const NODE_RUN_STATUSES = ["pending", "done", "skipped"] as const;
export type ApprovalNodeRunStatus = (typeof NODE_RUN_STATUSES)[number];

/** 实例状态：运行中 / 已挂起 / 已结束（结束原因见 result） */
export const INSTANCE_STATUSES = ["running", "suspended", "finished"] as const;
export type ApprovalInstanceStatus = (typeof INSTANCE_STATUSES)[number];

/** 实例结束原因 */
export const INSTANCE_RESULTS = [
	"approved",
	"rejected",
	"returned",
	"withdrawn",
	"canceled",
] as const;
export type ApprovalInstanceResult = (typeof INSTANCE_RESULTS)[number];

/** 节点进度（只读流程图着色用） */
export const PROGRESS_NODE_STATES = [
	"done",
	"current",
	"pending",
	"skipped",
	"rejected",
] as const;
export type ProgressNodeState = (typeof PROGRESS_NODE_STATES)[number];

/** 规模上限：超过说明流程已不适合用列表/画布维护 */
export const FLOW_LIMITS = {
	maxNodes: 240,
	maxEdges: 480,
	maxApprovers: 50,
	maxWritableFields: 100,
	maxDueHours: 24 * 90,
	maxEscalationLevels: 5,
	maxReturnTargets: 10,
} as const;

/** 节点类型中文名：视图层与 AI 提示共用 */
export const FLOW_NODE_LABELS: Record<FlowNodeKind, string> = {
	start: "开始",
	approve: "审批",
	cc: "抄送",
	auto: "自动通过",
	gateway: "网关",
	delay: "延时",
	end: "结束",
};

/** 审批人规则中文名 */
export const APPROVER_RULE_LABELS: Record<ApproverRuleType, string> = {
	user: "指定用户",
	role: "指定角色",
	dept_leader: "部门负责人",
	submitter_leader: "发起人上级",
	field: "字段负责人",
	submitter: "提交人本人",
	external: "外部审批人",
};

/** 多人模式中文名 */
export const APPROVAL_MODE_LABELS: Record<ApprovalMode, string> = {
	single: "单人审批",
	or: "或签",
	all: "会签",
};

/** 超时决议中文名 */
export const TIMEOUT_ACTION_LABELS: Record<TimeoutAction, string> = {
	none: "不处理",
	approve: "超时自动通过",
	reject: "超时自动驳回",
};

/** 网关模式中文名 */
export const GATEWAY_MODE_LABELS: Record<GatewayMode, string> = {
	parallel: "并行",
	inclusive: "包容",
	exclusive: "排他",
};

/** 网关方向中文名 */
export const GATEWAY_DIRECTION_LABELS: Record<GatewayDirection, string> = {
	split: "分流",
	join: "汇合",
};

/** 会签驳回策略中文名 */
export const REJECT_STRATEGY_LABELS: Record<RejectStrategy, string> = {
	any: "任一驳回即终止",
	continue: "驳回后继续收集意见",
	majority: "多数通过",
};

/** 超时升级动作中文名 */
export const ESCALATION_ACTION_LABELS: Record<EscalationAction, string> = {
	notify: "提醒上级",
	transfer: "转交上级",
	add_sign: "加签上级",
	auto_approve: "自动通过",
	auto_reject: "自动驳回",
};

/** 时限口径中文名 */
export const CALENDAR_MODE_LABELS: Record<CalendarMode, string> = {
	natural: "自然小时",
	workday: "工作日小时",
};

/** 动作中文名 */
export const APPROVAL_ACTION_LABELS: Record<ApprovalAction, string> = {
	submit: "提交",
	resubmit: "重新提交",
	approve: "同意",
	reject: "驳回",
	return: "退回发起人",
	return_to: "回退到节点",
	transfer: "转交",
	revoke_transfer: "撤回转交",
	add_sign: "加签",
	cc: "抄送",
	auto_approve: "超时自动通过",
	auto_reject: "超时自动驳回",
	escalate: "超时升级",
	withdraw: "撤回",
	cancel: "终止",
	suspend: "挂起",
	resume: "恢复",
	skip: "条件跳过",
	condition_error: "条件求值异常",
};

/**
 * 已下线动作的中文名
 *
 * `approval_record.action` 是 varchar，历史行仍可能带着已移除的动作；
 * 查表时先查现行表，再查这里，避免时间线直接显示出英文枚举。
 */
export const LEGACY_ACTION_LABELS: Record<string, string> = {
	refresh: "刷新快照",
};

/** 实例结束原因中文名 */
export const INSTANCE_RESULT_LABELS: Record<ApprovalInstanceResult, string> = {
	approved: "已通过",
	rejected: "已驳回",
	returned: "已退回",
	withdrawn: "已撤回",
	canceled: "已终止",
};
