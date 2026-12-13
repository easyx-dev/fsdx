/**
 * 审批处理 / 详情页：变更对比、流程图、时间线与操作条
 *
 * 处理能力按任务授权：只有当前用户名下有 pending 任务时才显示操作条。
 */

import {
	ApprovalChangeDiff,
	ApprovalDetailSections,
	ApprovalStatusTag,
	ApprovalTimeline,
	type FieldView,
} from "@fsdx/approval/antd";
import { formatFlowValue } from "@fsdx/approval/schema";
import { message } from "@fsdx/ui-spa/antd-static";
import { ClientOnly, createFileRoute, useRouter } from "@tanstack/react-router";
import {
	Alert,
	Button,
	Card,
	Skeleton,
	Space,
	Tabs,
	Tag,
	Typography,
} from "antd";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { PortalPage } from "#/client/components/portal";
import {
	addSignApprovalTaskSFn,
	decideApprovalTaskSFn,
	getApprovalDetailSFn,
	listApprovalCommentTemplatesSFn,
	revokeTransferApprovalTaskSFn,
	transferApprovalTaskSFn,
	uploadApprovalAttachmentSFn,
} from "#/client/sfns/approval.functions";
import { searchPortalReferenceOptionsSFn } from "#/client/sfns/form-engine-portal.functions";
import { approvalAttachmentLink } from "#/constants/approval";
import { sfnUnwrap } from "#/utils/sfn-error";
import { ApprovalActionPanel } from "./-mods/ApprovalActionPanel";
import { ApprovalFormDescriptions } from "./-mods/ApprovalFormDescriptions";
import { ApprovalTargetModal } from "./-mods/ApprovalTargetModal";

const LazyFlowGraph = lazy(() =>
	import("@fsdx/approval/designer").then((module) => ({
		default: module.ApprovalFlowGraph,
	})),
);

export const Route = createFileRoute("/portal/_portal/approvals/$instanceId")({
	validateSearch: (search: Record<string, unknown>) =>
		typeof search.task === "string" ? { task: search.task } : {},
	loader: async ({ params }) => {
		const [detail, commentTemplates] = await Promise.all([
			getApprovalDetailSFn({ data: { instanceId: params.instanceId } }),
			listApprovalCommentTemplatesSFn({ data: {} }),
		]);
		return { detail, commentTemplates };
	},
	component: ApprovalDetailPage,
});

/** 详情载荷类型直接取自 SFn，避免本地重声明与服务端契约漂移 */
type Detail = Awaited<ReturnType<typeof getApprovalDetailSFn>>;

/** 节点可写字段的最小编辑器：文本 / 数字 / 布尔 */
function ApprovalDetailPage() {
	const loaderData = Route.useLoaderData();
	const detail: Detail = loaderData.detail;
	const commentTemplates = loaderData.commentTemplates ?? [];
	const search = Route.useSearch();
	const router = useRouter();
	const [submitting, setSubmitting] = useState(false);
	const [patch, setPatch] = useState<Record<string, unknown>>({});
	/** 本次处理要附上的文件 id（切换任务时清空） */
	const [attachments, setAttachments] = useState<string[]>([]);
	const [targetOpen, setTargetOpen] = useState<null | "transfer" | "addSign">(
		null,
	);
	const [targetUserId, setTargetUserId] = useState<string | null>(null);
	const [targetOptions, setTargetOptions] = useState<
		Array<{ value: string; label: string }>
	>([]);

	// 当前节点来自进度投影：实例行本身不再存 currentNodeId（进度由令牌集合推导）
	const currentNodeId = detail.progress.currentNodeId ?? null;
	const currentNode = useMemo(
		() => detail.flow.nodes.find((node) => node.id === currentNodeId),
		[detail.flow.nodes, currentNodeId],
	);
	const writableFields = useMemo(
		() =>
			(currentNode?.kind === "approve"
				? (currentNode.writableFields ?? [])
				: []
			)
				.map((key) => detail.fields.find((field) => field.key === key))
				.filter((field): field is FieldView => Boolean(field)),
		[currentNode, detail.fields],
	);
	// 回退目标来自当前节点配置：只有显式声明过的上游节点才可选
	const returnTargets = useMemo(() => {
		if (currentNode?.kind !== "approve") return [];
		return (currentNode.returnTargets ?? [])
			.map((id) => detail.flow.nodes.find((item) => item.id === id))
			.filter((item): item is (typeof detail.flow.nodes)[number] =>
				Boolean(item),
			)
			.map((item) => ({ id: item.id, name: item.name ?? item.id }));
	}, [currentNode, detail.flow.nodes]);

	const taskId = search.task ?? detail.myTaskIds[0];
	const canDecide = Boolean(taskId) && detail.myTaskIds.includes(taskId ?? "");
	const changedKeys = useMemo(
		() => detail.changes.map((change) => change.fieldKey),
		[detail.changes],
	);

	// 切换任务时清空未提交的字段改动与已选附件
	// biome-ignore lint/correctness/useExhaustiveDependencies: 仅依赖 taskId 触发重置
	useEffect(() => {
		setPatch({});
		setAttachments([]);
	}, [taskId]);

	const submitDecision = async (
		action: "approve" | "reject" | "return",
		comment: string,
		targetNodeId?: string,
	): Promise<void> => {
		if (!taskId) return;
		setSubmitting(true);
		const [, err] = await sfnUnwrap(
			decideApprovalTaskSFn({
				data: {
					taskId,
					action,
					comment,
					targetNodeId,
					attachmentIds: attachments.length > 0 ? attachments : undefined,
					fields: Object.keys(patch).length > 0 ? patch : undefined,
				},
			}),
			{ error: "审批操作失败" },
		);
		setSubmitting(false);
		if (err) return;
		message.success("已提交审批结果");
		await router.invalidate();
	};

	const decide = (
		action: "approve" | "reject" | "return",
		comment: string,
	): Promise<void> => submitDecision(action, comment);

	const revokeTransfer = async (taskId: string): Promise<void> => {
		const [, err] = await sfnUnwrap(
			revokeTransferApprovalTaskSFn({ data: { taskId } }),
			{ error: "撤回转交失败" },
		);
		if (err) return;
		message.success("已撤回转交");
		await router.invalidate();
	};

	const MAX_ATTACHMENTS = 20;

	const uploadAttachment = async (file: File): Promise<void> => {
		if (attachments.length >= MAX_ATTACHMENTS) {
			message.warning(`最多上传 ${MAX_ATTACHMENTS} 个附件`);
			return;
		}
		const fd = new FormData();
		fd.append("file", file);
		const [result, err] = await sfnUnwrap(
			uploadApprovalAttachmentSFn({ data: fd }),
			{ error: "附件上传失败" },
		);
		if (err || !result) return;
		setAttachments((prev) => [...prev, result.id]);
		message.success("附件已上传，提交审批时一并附上");
	};

	const openTarget = async (kind: "transfer" | "addSign"): Promise<void> => {
		setTargetOpen(kind);
		const [result] = await sfnUnwrap(
			searchPortalReferenceOptionsSFn({
				data: { source: "user", keyword: undefined, page: 1, pageSize: 20 },
			}),
			{ error: "搜索用户失败", silent: true },
		);
		setTargetOptions(
			(result ?? []).map((option) => ({
				value: option.refId,
				label: option.label,
			})),
		);
	};

	const submitTarget = async (): Promise<void> => {
		if (!targetOpen || !targetUserId || !taskId) return;
		const call =
			targetOpen === "transfer"
				? transferApprovalTaskSFn({ data: { taskId, targetUserId } })
				: addSignApprovalTaskSFn({ data: { taskId, targetUserId } });
		const [, err] = await sfnUnwrap(call, { error: "操作失败" });
		if (err) return;
		message.success(targetOpen === "transfer" ? "已转交" : "已加签");
		setTargetOpen(null);
		setTargetUserId(null);
		await router.invalidate();
	};

	return (
		<PortalPage>
			<Space direction="vertical" size={16} className="w-full">
				<div className="flex items-center justify-between gap-3">
					<Space size={8} wrap>
						<Typography.Title level={4} className="!mb-0">
							{detail.instance.subjectTitle}
						</Typography.Title>
						<ApprovalStatusTag
							status={detail.instance.status}
							result={
								detail.instance.result as
									| "approved"
									| "rejected"
									| "returned"
									| "withdrawn"
									| "canceled"
									| null
							}
						/>
						<Tag>第 {detail.instance.round} 轮</Tag>
					</Space>
					<Space size={8}>
						<Typography.Text type="secondary">
							提交于{" "}
							{new Date(detail.instance.createdAt).toLocaleString("zh-CN")}
						</Typography.Text>
						<Button onClick={() => void router.history.back()}>返回</Button>
					</Space>
				</div>

				{detail.changes.length > 0 ? (
					<Alert
						type="warning"
						showIcon
						message={`审批期间共 ${detail.changes.length} 项字段变更`}
						description="详见「变更对比」标签页。"
					/>
				) : null}

				<Tabs
					items={[
						{
							key: "detail",
							label: "单据详情",
							children: (
								<Card styles={{ body: { padding: 24 } }}>
									{detail.subjectSchema ? (
										<ApprovalFormDescriptions
											schema={detail.subjectSchema}
											values={detail.currentValues}
											refLabels={detail.refLabels}
											hiddenKeys={detail.hiddenKeys}
											changedKeys={changedKeys}
										/>
									) : (
										<ApprovalDetailSections
											fields={detail.fields}
											values={detail.currentValues}
											refLabels={detail.refLabels}
											showEmpty
										/>
									)}
								</Card>
							),
						},
						{
							key: "changes",
							label: "变更对比",
							children: (
								<ApprovalChangeDiff
									changes={detail.changes}
									renderValue={(change, side) => {
										const value =
											side === "before" ? change.before : change.after;
										if (Array.isArray(value)) {
											return value
												.map(
													(item) =>
														detail.refLabels[String(item)] ??
														formatFlowValue(item),
												)
												.join("、");
										}
										return (
											detail.refLabels[String(value)] ?? formatFlowValue(value)
										);
									}}
								/>
							),
						},
						{
							key: "flow",
							label: "流程图",
							children: (
								<ClientOnly fallback={<Skeleton active />}>
									<Suspense fallback={<Skeleton active />}>
										<LazyFlowGraph
											config={detail.flow as never}
											progress={detail.progress}
											height={420}
										/>
									</Suspense>
								</ClientOnly>
							),
						},
						{
							key: "records",
							label: "审批记录",
							children: (
								<ApprovalTimeline
									records={detail.records}
									refLabels={detail.refLabels}
									attachmentHref={approvalAttachmentLink}
								/>
							),
						},
					]}
				/>

				<ApprovalActionPanel
					nodeName={currentNode?.name ?? undefined}
					commentRequired={Boolean(
						currentNode?.kind === "approve"
							? currentNode.commentRequired
							: false,
					)}
					pendingChangeCount={Object.keys(patch).length}
					submitting={submitting}
					canDecide={canDecide}
					returnTargets={returnTargets}
					commentTemplates={commentTemplates}
					attachmentIds={attachments}
					maxAttachments={MAX_ATTACHMENTS}
					writableFields={writableFields}
					values={{ ...detail.currentValues, ...patch }}
					revocableTransfer={detail.myRevocableTransfer}
					onPickAttachment={(file) => void uploadAttachment(file)}
					onRemoveAttachment={(id) =>
						setAttachments((prev) => prev.filter((item) => item !== id))
					}
					onPatchChange={(next) =>
						setPatch((current) => ({ ...current, ...next }))
					}
					onDecide={decide}
					onReturnTo={(targetNodeId, comment) =>
						void submitDecision("return", comment, targetNodeId)
					}
					onTransfer={() => void openTarget("transfer")}
					onAddSign={() => void openTarget("addSign")}
					onRevokeTransfer={() =>
						void revokeTransfer(detail.myRevocableTransfer?.taskId ?? "")
					}
				/>
			</Space>

			<ApprovalTargetModal
				mode={targetOpen}
				userId={targetUserId}
				options={targetOptions}
				onUserIdChange={setTargetUserId}
				onOptionsChange={setTargetOptions}
				onCancel={() => setTargetOpen(null)}
				onSubmit={() => void submitTarget()}
			/>
		</PortalPage>
	);
}
