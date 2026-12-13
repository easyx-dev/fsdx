/**
 * 门户记录详情：只读渲染 + 打印 + 草稿续填
 *
 * 数据已在服务端按可见性与字段权限裁剪；渲染器只消费结果，
 * 引用标签优先用提交时冻结的快照，保证历史显示不随源数据变化。
 */
import { ArrowLeftOutlined, PrinterOutlined } from "@ant-design/icons";
import { ApprovalStatusTag } from "@fsdx/approval/antd";
import { FormSchemaRenderer } from "@fsdx/form-engine/antd";
import type { FieldAccess, FormSchema } from "@fsdx/form-engine/schema";
import { message } from "@fsdx/ui-spa/antd-static";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Button, Card, Grid, Space, Tag, Typography } from "antd";
import { useState } from "react";
import { PortalPage } from "#/client/components/portal";
import { getApprovalSummariesForSubjectSFn } from "#/client/sfns/approval.functions";
import {
	getPortalInstanceSFn,
	renderPortalPrintSFn,
} from "#/client/sfns/form-engine-portal.functions";
import { openPrintWindow } from "#/utils/print-window";
import { sfnUnwrap } from "#/utils/sfn-error";
import { ApprovalProgressTimeline } from "../-mods/ApprovalProgressTimeline";
import { instanceStatusMeta } from "../-mods/instance-status";
export const Route = createFileRoute("/portal/_portal/instances/$id/")({
	// loader 内错误交由路由 errorComponent 兜底
	loader: async ({ params }) => {
		const [detail, approvals] = await Promise.all([
			getPortalInstanceSFn({ data: { id: params.id } }),
			getApprovalSummariesForSubjectSFn({
				data: { subjectType: "form_instance", subjectId: params.id },
			}),
		]);
		// 兼容单条消费方：approval 取最新一条，approvals 为全部
		return { ...detail, approval: approvals.at(-1) ?? null, approvals };
	},
	component: PortalInstanceDetailPage,
});

function PortalInstanceDetailPage() {
	const {
		instance,
		fieldAccess,
		definitionName,
		refLabels,
		approval,
		approvals,
	} = Route.useLoaderData();
	const navigate = useNavigate();
	const screens = Grid.useBreakpoint();
	const wide = Boolean(screens.xl);
	const [printing, setPrinting] = useState(false);

	const schema = instance.schemaSnapshot as FormSchema;
	const titleKey = schema.titleFieldKey;
	const titleValue = titleKey ? instance.data[titleKey] : undefined;
	const title =
		typeof titleValue === "string" && titleValue.trim()
			? titleValue.trim()
			: `记录 ${instance.id.slice(0, 8)}`;
	const isDraft = instance.status === "draft";
	const statusMeta = instanceStatusMeta(instance.status);
	const submittedLabel = instance.submittedAt
		? new Date(instance.submittedAt).toLocaleString("zh-CN", {
				hour12: false,
			})
		: new Date(instance.createdAt).toLocaleString("zh-CN", {
				hour12: false,
			});

	const handlePrint = async () => {
		setPrinting(true);
		const [result, err] = await sfnUnwrap(
			renderPortalPrintSFn({ data: { instanceId: instance.id } }),
			{ error: "生成打印内容失败" },
		);
		setPrinting(false);
		if (err || !result) return;
		if (!openPrintWindow(result.html)) {
			message.error("浏览器拦截了新窗口，请允许弹窗后重试");
		}
	};

	return (
		<PortalPage>
			<div
				style={{
					maxWidth: 1280,
					margin: "0 auto",
					display: "flex",
					flexDirection: "column",
					gap: 20,
				}}
			>
				<div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
					<Button
						type="text"
						icon={<ArrowLeftOutlined />}
						aria-label="返回我的数据"
						title="返回我的数据"
						onClick={() => void navigate({ to: "/portal/instances" })}
					/>
					<div style={{ flex: 1, minWidth: 0 }}>
						<Space size={8} wrap align="center">
							<Typography.Title level={4} style={{ margin: 0 }}>
								{title}
							</Typography.Title>
							<Tag color={statusMeta.color}>{statusMeta.label}</Tag>
						</Space>
						<Typography.Text
							type="secondary"
							style={{ display: "block", marginTop: 2 }}
						>
							{definitionName} · 提交于 {submittedLabel}
						</Typography.Text>
					</div>
				</div>

				<div
					style={{
						display: "grid",
						gridTemplateColumns: wide ? "minmax(0, 1fr) 340px" : "1fr",
						gap: 24,
						alignItems: "start",
					}}
				>
					<Card title="单据内容" styles={{ body: { padding: 24 } }}>
						<FormSchemaRenderer
							schema={schema}
							values={instance.data}
							readOnly
							context={{
								refLabels,
								fieldAccess: fieldAccess as Record<string, FieldAccess>,
							}}
						/>
					</Card>

					<aside
						style={{
							position: wide ? "sticky" : undefined,
							top: wide ? 88 : undefined,
							display: "flex",
							flexDirection: "column",
							gap: 16,
						}}
					>
						<Card size="small" title="操作">
							<Space orientation="vertical" size={10} style={{ width: "100%" }}>
								{isDraft ? (
									<Link
										to="/portal/form-engine/$id"
										params={{ id: instance.definitionId }}
										search={{ instance: instance.id }}
									>
										<Button type="primary" block>
											继续填写
										</Button>
									</Link>
								) : null}
								{instance.status === "returned" ? (
									<Link
										to="/portal/instances/$id/edit"
										params={{ id: instance.id }}
									>
										<Button type="primary" block>
											修改并重新提交
										</Button>
									</Link>
								) : null}
								<Button
									block
									icon={<PrinterOutlined />}
									loading={printing}
									onClick={() => void handlePrint()}
								>
									打印单据
								</Button>
								<Button
									type="text"
									block
									onClick={() => void navigate({ to: "/portal/instances" })}
								>
									返回我的数据
								</Button>
							</Space>
						</Card>

						<Card
							size="small"
							title={
								approvals.length > 1
									? `审批进度（${approvals.length} 条流程）`
									: "审批进度"
							}
							extra={
								approval ? (
									<Link
										to="/portal/approvals/$instanceId"
										params={{ instanceId: approval.instanceId }}
										search={
											approval.myTaskIds[0]
												? { task: approval.myTaskIds[0] }
												: {}
										}
									>
										<Button type="link" size="small">
											查看审批详情
										</Button>
									</Link>
								) : null
							}
							styles={{
								body: { maxHeight: 480, overflowY: "auto", paddingRight: 4 },
							}}
						>
							{approvals.length > 0 ? (
								<Space direction="vertical" size={20} className="w-full">
									{approvals.map((item, index) => (
										<div
											// 同一主体可并发多条流程，按实例区分
											key={item.instanceId}
											style={{
												display: "flex",
												flexDirection: "column",
												gap: 12,
											}}
										>
											<Space size={8} wrap>
												{approvals.length > 1 ? (
													<Tag>流程 {index + 1}</Tag>
												) : null}
												<ApprovalStatusTag
													status={item.status}
													result={
														item.result as
															| "approved"
															| "rejected"
															| "returned"
															| "withdrawn"
															| "canceled"
															| null
													}
												/>
												<Tag>第 {item.round} 轮</Tag>
												{item.myTaskIds.length > 0 ? (
													<Tag color="processing">待你处理</Tag>
												) : null}
												<Link
													to="/portal/approvals/$instanceId"
													params={{ instanceId: item.instanceId }}
													search={
														item.myTaskIds[0] ? { task: item.myTaskIds[0] } : {}
													}
												>
													<Typography.Link style={{ fontSize: 12 }}>
														审批详情
													</Typography.Link>
												</Link>
											</Space>
											<ApprovalProgressTimeline
												flow={item.flow}
												progress={item.progress}
												nodeAssignees={item.nodeAssignees}
											/>
											<Typography.Text
												type="secondary"
												style={{ fontSize: 12 }}
											>
												{item.status === "running"
													? "审批人处理完成后，单据状态会自动更新。"
													: "审批已结束，可在审批详情中查看完整记录与字段变更。"}
											</Typography.Text>
										</div>
									))}
								</Space>
							) : (
								<Typography.Text type="secondary" style={{ fontSize: 12 }}>
									{instance.status === "submitted"
										? "该记录未进入审批流程：当前表单没有绑定已发布的审批流程，提交后直接完成。"
										: "该记录没有关联的审批单。"}
								</Typography.Text>
							)}
						</Card>
					</aside>
				</div>
			</div>
		</PortalPage>
	);
}
