/**
 * 审批节点的属性分区：审批人、模式、可写字段、时限与升级链、回退目标
 *
 * 从 NodeInspector 拆出，避免单个面板函数超过可维护体积；解析预览状态仍由上层持有。
 */

import {
	Button,
	Divider,
	InputNumber,
	Select,
	Space,
	Switch,
	Typography,
} from "antd";
import {
	APPROVAL_MODES,
	type ApproveNode,
	CALENDAR_MODE_LABELS,
	CALENDAR_MODES,
	ESCALATION_ACTION_LABELS,
	ESCALATION_ACTIONS,
	FLOW_LIMITS,
	type FlowEscalationLevel,
	type FlowFieldDescriptor,
	type FlowNode,
	REJECT_STRATEGIES,
	REJECT_STRATEGY_LABELS,
	SELF_POLICIES,
	TIMEOUT_ACTIONS,
} from "../schema";
import { ApproverEditor } from "./ApproverEditor";
import type { ApprovalDirectory } from "./types";

/** 新增一级升级的默认时长步长（小时） */
const ESCALATION_HOUR_STEP = 8;

export interface ApproveInspectorProps {
	node: ApproveNode;
	fields: readonly FlowFieldDescriptor[];
	directory: ApprovalDirectory;
	readOnly?: boolean;
	/** 可回退的上游节点（由宿主按图结构算出） */
	upstreamNodes: ReadonlyArray<{ id: string; name: string }>;
	/** 审批人解析预览结果（由上层持有） */
	preview: string | null;
	/** 点「解析预览」的回调（由上层调用 onPreviewApprovers 并持有结果） */
	onRequestPreview?: () => void;
	patch: (next: Partial<FlowNode>) => void;
	updateEscalation: (index: number, next: Partial<FlowEscalationLevel>) => void;
	removeEscalation: (index: number) => void;
}

export function ApproveInspector({
	node,
	fields,
	directory,
	readOnly,
	upstreamNodes,
	preview,
	onRequestPreview,
	patch,
	updateEscalation,
	removeEscalation,
}: ApproveInspectorProps) {
	return (
		<>
			<Divider size="small">审批人</Divider>
			<ApproverEditor
				rules={node.approver}
				fields={fields}
				directory={directory}
				disabled={readOnly}
				onChange={(approver) => patch({ approver } as Partial<ApproveNode>)}
			/>
			<Space size={6}>
				<Button
					size="small"
					disabled={!onRequestPreview}
					onClick={onRequestPreview}
				>
					解析预览
				</Button>
				{preview ? (
					<Typography.Text type="secondary" className="text-[12px]">
						{preview}
					</Typography.Text>
				) : null}
			</Space>

			<Divider size="small">审批模式</Divider>
			<Select
				style={{ width: "100%" }}
				value={node.mode}
				disabled={readOnly}
				options={APPROVAL_MODES.map((mode) => ({
					value: mode,
					label:
						mode === "single"
							? "单人审批"
							: mode === "or"
								? "或签（任一通过）"
								: "会签（全员通过）",
				}))}
				onChange={(mode) => patch({ mode } as Partial<ApproveNode>)}
			/>

			<Divider size="small">可写字段</Divider>
			<Select
				mode="multiple"
				style={{ width: "100%" }}
				value={[...(node.writableFields ?? [])]}
				disabled={readOnly}
				placeholder="默认只读；选择后审批人可修改"
				options={fields.map((field) => ({
					value: field.key,
					label: field.label,
				}))}
				onChange={(writableFields: string[]) =>
					patch({ writableFields } as Partial<ApproveNode>)
				}
			/>

			<Divider size="small">时限与超时</Divider>
			<Space size={8} className="w-full">
				<InputNumber
					min={1}
					max={FLOW_LIMITS.maxDueHours}
					value={node.dueHours}
					disabled={readOnly}
					addonAfter="小时"
					placeholder="时限"
					onChange={(dueHours) =>
						patch({
							dueHours: dueHours ?? undefined,
						} as Partial<ApproveNode>)
					}
				/>
				<Select
					value={node.timeoutAction ?? "none"}
					disabled={readOnly}
					style={{ minWidth: 150 }}
					options={TIMEOUT_ACTIONS.map((action) => ({
						value: action,
						label:
							action === "none"
								? "到期仅催办"
								: action === "approve"
									? "到期自动通过"
									: "到期自动驳回",
					}))}
					onChange={(timeoutAction) =>
						patch({ timeoutAction } as Partial<ApproveNode>)
					}
				/>
			</Space>

			{node.mode === "all" ? (
				<>
					<Divider size="small">会签驳回策略</Divider>
					<Select
						style={{ width: "100%" }}
						value={node.rejectStrategy ?? "any"}
						disabled={readOnly}
						options={REJECT_STRATEGIES.map((strategy) => ({
							value: strategy,
							label: REJECT_STRATEGY_LABELS[strategy],
						}))}
						onChange={(rejectStrategy) =>
							patch({ rejectStrategy } as Partial<ApproveNode>)
						}
					/>
				</>
			) : null}

			<Divider size="small">时限口径</Divider>
			<Select
				style={{ width: "100%" }}
				value={node.calendar ?? "natural"}
				disabled={readOnly}
				options={CALENDAR_MODES.map((mode) => ({
					value: mode,
					label: CALENDAR_MODE_LABELS[mode],
				}))}
				onChange={(calendar) => patch({ calendar } as Partial<ApproveNode>)}
			/>

			<Divider size="small">超时升级链</Divider>
			<Space orientation="vertical" size={8} className="w-full">
				{(node.escalation ?? []).map((level, index) => (
					<div
						// 升级层级只按顺序存在，无稳定 id，按序号作键
						key={`level-${index}`}
						className="flex flex-col gap-2 rounded border p-2"
					>
						<Space size={8} className="w-full">
							<InputNumber
								min={1}
								max={FLOW_LIMITS.maxDueHours}
								value={level.afterHours}
								disabled={readOnly}
								addonAfter="小时"
								onChange={(afterHours) =>
									updateEscalation(index, {
										afterHours: afterHours ?? level.afterHours,
									})
								}
							/>
							<Select
								value={level.action}
								disabled={readOnly}
								style={{ minWidth: 130 }}
								options={ESCALATION_ACTIONS.map((action) => ({
									value: action,
									label: ESCALATION_ACTION_LABELS[action],
								}))}
								onChange={(action) => updateEscalation(index, { action })}
							/>
							<Button
								size="small"
								danger
								disabled={readOnly}
								onClick={() => removeEscalation(index)}
							>
								删除
							</Button>
						</Space>
						{level.action === "auto_approve" ||
						level.action === "auto_reject" ? null : (
							<ApproverEditor
								label="升级接收人"
								rules={level.target ?? []}
								fields={fields}
								directory={directory}
								disabled={readOnly}
								onChange={(target) => updateEscalation(index, { target })}
							/>
						)}
					</div>
				))}
				<Button
					size="small"
					disabled={
						readOnly ||
						(node.escalation?.length ?? 0) >= FLOW_LIMITS.maxEscalationLevels
					}
					onClick={() =>
						patch({
							escalation: [
								...(node.escalation ?? []),
								{
									afterHours:
										(node.escalation?.length ?? 0) * ESCALATION_HOUR_STEP +
										ESCALATION_HOUR_STEP,
									action: "notify",
								},
							],
						} as Partial<ApproveNode>)
					}
				>
					增加一级
				</Button>
			</Space>

			<Divider size="small">允许回退到的节点</Divider>
			<Select
				mode="multiple"
				style={{ width: "100%" }}
				value={[...(node.returnTargets ?? [])]}
				disabled={readOnly}
				placeholder="不选表示只能退回发起人"
				options={upstreamNodes.map((item) => ({
					value: item.id,
					label: item.name,
				}))}
				onChange={(returnTargets: string[]) =>
					patch({ returnTargets } as Partial<ApproveNode>)
				}
			/>

			<Divider size="small">其它</Divider>
			<Space size={8}>
				<Typography.Text className="text-[12px]">同意必填意见</Typography.Text>
				<Switch
					size="small"
					checked={Boolean(node.commentRequired)}
					disabled={readOnly}
					onChange={(commentRequired) =>
						patch({ commentRequired } as Partial<ApproveNode>)
					}
				/>
			</Space>
			<div>
				<Typography.Text type="secondary" className="text-[12px]">
					审批人即发起人时
				</Typography.Text>
				<Select
					style={{ width: "100%" }}
					value={node.selfPolicy ?? "auto"}
					disabled={readOnly}
					options={SELF_POLICIES.map((policy) => ({
						value: policy,
						label:
							policy === "auto"
								? "自动通过"
								: policy === "keep"
									? "保留为任务"
									: "跳过节点",
					}))}
					onChange={(selfPolicy) =>
						patch({ selfPolicy } as Partial<ApproveNode>)
					}
				/>
			</div>
		</>
	);
}
