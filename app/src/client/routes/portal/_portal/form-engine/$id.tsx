/**
 * 门户填写页：新建填写或续填本人草稿
 *
 * 字段权限由服务端按角色下发给渲染器（只读/隐藏生效），提交与草稿都走门户 SFn，
 * 服务端会再次校验归属与可写字段——前端状态不是权限边界。
 */
import { ArrowLeftOutlined } from "@ant-design/icons";
import { FormSchemaRenderer } from "@fsdx/form-engine/antd";
import type {
	FieldAccess,
	FormSchema,
	JsonValue,
} from "@fsdx/form-engine/schema";
import { message } from "@fsdx/ui-spa/antd-static";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Button, Card, Grid, Space, Tag, Typography } from "antd";
import { useState } from "react";
import { PortalPage } from "#/client/components/portal";
import { getPortalFormRuntime } from "#/client/runtime/form-engine-runtime";
import { getApprovalBindingSummarySFn } from "#/client/sfns/approval.functions";
import {
	getPortalDraftSFn,
	getPortalFormSFn,
	savePortalDraftSFn,
	submitPortalFormSFn,
} from "#/client/sfns/form-engine-portal.functions";
import { sfnUnwrap } from "#/utils/sfn-error";
import {
	type ApprovalBindingView,
	ApprovalFlowPanel,
} from "./-mods/ApprovalFlowPanel";

export const Route = createFileRoute("/portal/_portal/form-engine/$id")({
	validateSearch: (search: Record<string, unknown>): { instance?: string } => ({
		instance: typeof search.instance === "string" ? search.instance : undefined,
	}),
	loaderDeps: ({ search }) => ({ instance: search.instance }),
	// loader 内错误交由路由 errorComponent 兜底
	loader: async ({ params, deps }) => {
		const approval = await getApprovalBindingSummarySFn({
			data: { subjectId: params.id },
		});
		const init = await getPortalFormSFn({ data: { id: params.id } });
		if (!deps.instance) return { ...init, draft: null, approval };
		const draft = await getPortalDraftSFn({
			data: { instanceId: deps.instance },
		});
		return { ...init, draft, approval };
	},
	component: PortalFormFillPage,
});

function PortalFormFillPage() {
	const { definition, blankData, fieldAccess, draft, approval } =
		Route.useLoaderData();
	const screens = Grid.useBreakpoint();
	const wide = Boolean(screens.xl);
	const binding = approval as ApprovalBindingView | null;
	const navigate = useNavigate();
	const [values, setValues] = useState<Record<string, JsonValue>>(
		(draft?.instance.data ?? blankData) as Record<string, JsonValue>,
	);
	const [saving, setSaving] = useState<"draft" | "submit" | null>(null);

	const persist = async (status: "draft" | "submitted") => {
		setSaving(status === "draft" ? "draft" : "submit");
		const payload = {
			definitionId: definition.id,
			id: draft?.instance.id,
			data: values,
			status,
		} as const;
		const [result, err] = await sfnUnwrap(
			status === "draft"
				? savePortalDraftSFn({ data: payload })
				: submitPortalFormSFn({ data: payload }),
			{ error: status === "draft" ? "保存草稿失败" : "提交失败" },
		);
		setSaving(null);
		if (err || !result) return;
		message.success(status === "draft" ? "草稿已保存" : "已提交");
		// 提交后直接进入记录详情，审批中的单据可立即看到审批状态与进度入口
		if (status === "submitted") {
			await navigate({
				to: "/portal/instances/$id",
				params: { id: result.id },
			});
			return;
		}
		await navigate({ to: "/portal/instances" });
	};

	const submitLabel =
		binding?.kind === "flow" && binding.isPublished ? "提交审批" : "提交";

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
						aria-label="返回表单中心"
						title="返回表单中心"
						onClick={() => void navigate({ to: "/portal" })}
					/>
					<div style={{ flex: 1, minWidth: 0 }}>
						<Space size={8} wrap align="center">
							<Typography.Title level={4} style={{ margin: 0 }}>
								{definition.name}
							</Typography.Title>
							{draft ? <Tag color="processing">草稿</Tag> : null}
						</Space>
						<Typography.Text
							type="secondary"
							style={{ display: "block", marginTop: 2 }}
						>
							{definition.description || "填写完成后提交；未完成可先存草稿"}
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
					<Card title="填写内容" styles={{ body: { padding: 24 } }}>
						<FormSchemaRenderer
							schema={definition.schema as FormSchema}
							values={values}
							onChange={(next) => setValues(next as Record<string, JsonValue>)}
							context={{
								runtime: getPortalFormRuntime(),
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
								<Button
									type="primary"
									block
									size="large"
									loading={saving === "submit"}
									disabled={saving !== null}
									onClick={() => void persist("submitted")}
								>
									{submitLabel}
								</Button>
								<Button
									block
									loading={saving === "draft"}
									disabled={saving !== null}
									onClick={() => void persist("draft")}
								>
									存草稿
								</Button>
								<Button
									type="text"
									block
									onClick={() => void navigate({ to: "/portal" })}
								>
									返回表单中心
								</Button>
							</Space>
							<Typography.Text
								type="secondary"
								style={{ display: "block", fontSize: 12, marginTop: 12 }}
							>
								提交后不可直接修改，需等待审批结果；未完成可先存草稿继续编辑。
							</Typography.Text>
						</Card>

						<ApprovalFlowPanel binding={binding} />
					</aside>
				</div>
			</div>
		</PortalPage>
	);
}
