/**
 * 门户设计器页：独立窗口（无门户公共顶栏），单条 header 由设计器自带
 *
 * 生命周期：保存草稿（结构校验，不影响线上）→ 发布（完整校验并固化为版本）；
 * 「版本切换」把发布版本载入为草稿，确认后再发布。
 */
import { ArrowLeftOutlined, SettingOutlined } from "@ant-design/icons";
import type { FormAiChatMessage } from "@fsdx/form-engine/ai";
import { FormDesigner } from "@fsdx/form-engine/designer";
import type { FormSchema } from "@fsdx/form-engine/schema";
import { message } from "@fsdx/ui-spa/antd-static";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Button, Dropdown, Space, Tag, Typography } from "antd";
import { useState } from "react";
import { PortalPage } from "#/client/components/portal";
import { getPortalFormRuntime } from "#/client/runtime/form-engine-runtime";
import {
	deleteAiConversationSFn,
	getAiConversationSFn,
	listAiConversationsSFn,
	saveAiConversationSFn,
} from "#/client/sfns/ai-conversation.functions";
import {
	getManageFormSFn,
	publishManageFormSFn,
	saveManageFormDraftSFn,
	updateManageFormSFn,
} from "#/client/sfns/form-engine-manage.functions";
import { sfnUnwrap } from "#/utils/sfn-error";
import { VersionSwitchModal } from "../-mods/VersionSwitchModal";

export const Route = createFileRoute(
	"/portal/_portal/manage/form-engine/$id/design",
)({
	// loader 内错误交由路由 errorComponent 兜底
	loader: async ({ params }) => getManageFormSFn({ data: { id: params.id } }),
	component: ManageDesignPage,
});

type ManagePage =
	| "data"
	| "permissions"
	| "print-templates"
	| "automations"
	| "approvals"
	| "import"
	| "analytics";

const MANAGE_MENU: Array<{ key: ManagePage | "versions"; label: string }> = [
	{ key: "data", label: "数据管理" },
	{ key: "permissions", label: "字段与数据权限" },
	{ key: "print-templates", label: "打印模板" },
	{ key: "automations", label: "自动化" },
	{ key: "approvals", label: "审批流程" },
	{ key: "import", label: "导入数据" },
	{ key: "analytics", label: "统计分析" },
	{ key: "versions", label: "版本切换" },
];

/** 设计页维护的生命周期摘要 */
interface Lifecycle {
	version: number;
	isPublished: boolean;
	draftVersion: number | null;
	draftBaseVersion: number | null;
}

function lifecycleOf(definition: {
	version: number;
	isPublished: boolean;
	draft: { version: number; baseVersion: number } | null;
}): Lifecycle {
	return {
		version: definition.version,
		isPublished: definition.isPublished,
		draftVersion: definition.draft?.version ?? null,
		draftBaseVersion: definition.draft?.baseVersion ?? null,
	};
}

function ManageDesignPage() {
	const { definition, availableFormCodes } = Route.useLoaderData();
	const navigate = useNavigate();
	const id = definition.id;
	const [name, setName] = useState(definition.name);
	const [schema, setSchema] = useState<FormSchema>(
		(definition.draft?.schema ?? definition.schema) as FormSchema,
	);
	const [lifecycle, setLifecycle] = useState<Lifecycle>(
		lifecycleOf(definition),
	);
	const [saving, setSaving] = useState(false);
	const [publishing, setPublishing] = useState(false);
	const [versionOpen, setVersionOpen] = useState(false);
	const [canvasKey, setCanvasKey] = useState(0);
	/** 自上次发布以来应用过的 AI 指令（保存草稿时随草稿落库） */
	const [pendingAiPrompt, setPendingAiPrompt] = useState("");

	const aiPrompt = pendingAiPrompt ? pendingAiPrompt.slice(-4000) : undefined;

	const saveDraft = async (next: FormSchema) => {
		setSaving(true);
		const [record, err] = await sfnUnwrap(
			saveManageFormDraftSFn({ data: { id, schema: next, aiPrompt } }),
			{ error: "保存草稿失败" },
		);
		setSaving(false);
		if (err || !record) return;
		setSchema(next);
		setLifecycle(lifecycleOf(record));
		message.success("草稿已保存");
	};

	const publish = async (next: FormSchema) => {
		setPublishing(true);
		const [record, err] = await sfnUnwrap(
			publishManageFormSFn({ data: { id, schema: next, aiPrompt } }),
			{ error: "发布失败" },
		);
		setPublishing(false);
		if (err || !record) return;
		setSchema(next);
		setLifecycle(lifecycleOf(record));
		setPendingAiPrompt("");
		message.success(`已发布 v${record.version}`);
	};

	const rename = async (next: string) => {
		const trimmed = next.trim();
		if (!trimmed || trimmed === name) return;
		const [, err] = await sfnUnwrap(
			updateManageFormSFn({ data: { id, name: trimmed } }),
			{ error: "更新名称失败" },
		);
		if (err) return;
		setName(trimmed);
		message.success("表单名称已更新");
	};

	/** 版本切换后重新拉取定义，并 remount 画布加载新草稿 */
	const reloadDefinition = async () => {
		const [detail, err] = await sfnUnwrap(getManageFormSFn({ data: { id } }), {
			error: "重新加载表单失败",
		});
		if (err || !detail) return;
		setName(detail.definition.name);
		setSchema(
			(detail.definition.draft?.schema ??
				detail.definition.schema) as FormSchema,
		);
		setLifecycle(lifecycleOf(detail.definition));
		setCanvasKey((value) => value + 1);
	};

	/** 通用 AI 会话：同一表单可保留多份历史会话 */
	const conversationKey = {
		scene: "form-engine.design" as const,
		subjectType: "form-definition" as const,
		subjectId: id,
	};

	const getLatestSession = async () => {
		const [snapshot] = await sfnUnwrap(
			getAiConversationSFn({ data: conversationKey }),
			{ error: "加载对话失败" },
		);
		return snapshot ?? null;
	};

	const listSessions = async () => {
		const [sessions] = await sfnUnwrap(
			listAiConversationsSFn({ data: conversationKey }),
			{ error: "加载会话列表失败" },
		);
		return sessions ?? [];
	};

	const loadSession = async (sessionId: string) => {
		const [snapshot] = await sfnUnwrap(
			getAiConversationSFn({
				data: { ...conversationKey, conversationId: sessionId },
			}),
			{ error: "加载对话失败" },
		);
		return snapshot?.messages ?? [];
	};

	const saveSession = async (
		messages: FormAiChatMessage[],
		sessionId: string | null,
	) => {
		const [saved] = await sfnUnwrap(
			saveAiConversationSFn({
				data: { key: conversationKey, conversationId: sessionId, messages },
			}),
			{ error: "保存对话失败" },
		);
		return saved ?? { id: "" };
	};

	const deleteSession = async (sessionId: string) => {
		await sfnUnwrap(
			deleteAiConversationSFn({
				data: { ...conversationKey, conversationId: sessionId },
			}),
			{ error: "删除会话失败" },
		);
	};

	/** 同级配置页跳转（当前窗口内）；版本切换打开弹窗 */
	const handleMenuClick = (key: ManagePage | "versions") => {
		if (key === "versions") {
			setVersionOpen(true);
			return;
		}
		const params = { id };
		switch (key) {
			case "data":
				void navigate({ to: "/portal/manage/form-engine/$id/data", params });
				return;
			case "permissions":
				void navigate({
					to: "/portal/manage/form-engine/$id/permissions",
					params,
				});
				return;
			case "print-templates":
				void navigate({
					to: "/portal/manage/form-engine/$id/print-templates",
					params,
				});
				return;
			case "automations":
				void navigate({
					to: "/portal/manage/form-engine/$id/automations",
					params,
				});
				return;
			case "approvals":
				void navigate({
					to: "/portal/manage/approval/bindings",
					search: {
						flowId: undefined,
						subjectType: "form_instance",
						subjectId: id,
					},
				});
				return;
			case "import":
				void navigate({ to: "/portal/manage/form-engine/$id/import", params });
				return;
			case "analytics":
				void navigate({
					to: "/portal/manage/form-engine/$id/analytics",
					params,
				});
		}
	};

	const statusTag = !lifecycle.isPublished ? (
		lifecycle.version > 0 ? (
			<Tag style={{ marginInlineEnd: 0 }}>已下线</Tag>
		) : (
			<Tag style={{ marginInlineEnd: 0 }}>未发布</Tag>
		)
	) : (
		<Tag color="green" style={{ marginInlineEnd: 0 }}>
			已发布
		</Tag>
	);

	return (
		<PortalPage noPadding style={{ height: "100vh" }}>
			<FormDesigner
				key={canvasKey}
				schema={schema}
				formCode={definition.code}
				availableFormCodes={availableFormCodes}
				onSave={(next) => void saveDraft(next)}
				onPublish={(next) => void publish(next)}
				saving={saving}
				publishing={publishing}
				saveLabel="保存草稿"
				ai={{
					canUse: true,
					endpoint: "/api/form-engine/ai-chat",
					formId: id,
					getLatestSession,
					listSessions,
					loadSession,
					saveSession,
					deleteSession,
					onApplied: (instruction) =>
						setPendingAiPrompt((previous) =>
							previous ? `${previous}\n---\n${instruction}` : instruction,
						),
				}}
				title={name}
				onRename={rename}
				previewContext={{ runtime: getPortalFormRuntime() }}
				headerLeading={
					<Button
						type="text"
						icon={<ArrowLeftOutlined />}
						aria-label="返回表单管理"
						onClick={() => void navigate({ to: "/portal/manage/form-engine" })}
					/>
				}
				headerSecondary={
					<Space size={8} wrap>
						{statusTag}
						{lifecycle.version > 0 && (
							<Tag style={{ marginInlineEnd: 0 }}>v{lifecycle.version}</Tag>
						)}
						{lifecycle.draftVersion !== null && (
							<Tag color="orange" style={{ marginInlineEnd: 0 }}>
								草稿
								{lifecycle.draftBaseVersion
									? `（基于 v${lifecycle.draftBaseVersion}）`
									: ""}
								· 将发布为 v{lifecycle.draftVersion}
							</Tag>
						)}
						<Typography.Text type="secondary" style={{ fontSize: 12 }} code>
							{definition.code}
						</Typography.Text>
					</Space>
				}
				headerActions={
					<Dropdown
						menu={{
							items: MANAGE_MENU,
							onClick: ({ key }) =>
								handleMenuClick(key as ManagePage | "versions"),
						}}
					>
						<Button icon={<SettingOutlined />}>配置</Button>
					</Dropdown>
				}
			/>
			<VersionSwitchModal
				open={versionOpen}
				definitionId={id}
				definitionName={name}
				currentVersion={lifecycle.version}
				onClose={() => setVersionOpen(false)}
				onSwitched={() => void reloadDefinition()}
			/>
		</PortalPage>
	);
}
