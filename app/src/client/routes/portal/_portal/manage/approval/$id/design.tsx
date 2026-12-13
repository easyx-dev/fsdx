/**
 * 审批流程编排页（独立全屏）：可视化画布 + 节点配置 + AI 生成
 *
 * 本页是 standlone 页面（PortalProvider 不套门户 header），由 ApprovalDesigner 自带顶栏。
 */

import { ArrowLeftOutlined, SettingOutlined } from "@ant-design/icons";
import type { AiChatMessage, AiChatSessionSummary } from "@fsdx/ai-chat/types";
import type { ApprovalDirectory } from "@fsdx/approval/designer";
import type { ApprovalFlowConfig } from "@fsdx/approval/schema";
import { message } from "@fsdx/ui-spa/antd-static";
import {
	ClientOnly,
	createFileRoute,
	useNavigate,
} from "@tanstack/react-router";
import {
	Button,
	Dropdown,
	Skeleton,
	Space,
	Tag,
	Tooltip,
	Typography,
} from "antd";
import {
	lazy,
	Suspense,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { PortalPage } from "#/client/components/portal";
import {
	deleteApprovalAiConversationSFn,
	getApprovalAiConversationSFn,
	listApprovalAiConversationsSFn,
	saveApprovalAiConversationSFn,
} from "#/client/sfns/approval-ai.functions";
import {
	getApprovalDeptTreeSFn,
	getApprovalFlowSFn,
	getApprovalSubjectFieldsSFn,
	listApprovalBindingsSFn,
	listApprovalRolesSFn,
	previewApproversSFn,
	publishApprovalFlowSFn,
	saveApprovalFlowDraftSFn,
	searchApprovalUsersSFn,
} from "#/client/sfns/approval-manage.functions";
import { sfnUnwrap } from "#/utils/sfn-error";

/** SFn 侧按 zod 输出（可变数组）收口，只读 DSL 需转成普通对象 */
function cloneConfig(config: ApprovalFlowConfig): never {
	return JSON.parse(JSON.stringify(config)) as never;
}

const LazyDesigner = lazy(() =>
	import("@fsdx/approval/designer").then((module) => ({
		default: module.ApprovalDesigner,
	})),
);

/** 顶栏绑定标签的主体类型文案 */
const SUBJECT_TYPE_LABELS: Record<string, string> = {
	"*": "不限主体",
	form_instance: "表单",
	news: "新闻",
	external: "外部系统",
};

/** 自动保存：停顿 1.2s 落库，连续编辑最多 5s 必落一次 */
const AUTO_SAVE_DELAY = 1200;
const AUTO_SAVE_MAX_WAIT = 5000;

type AutoSaveStatus = "idle" | "saving" | "saved";

/**
 * 草稿自动保存：config 变化后防抖落库，拖动/输入等连续变化按最大等待节流；
 * 节点/连线增删改接线这类结构变化立即落库；保存串行执行，避免旧请求覆盖新配置；
 * 落库前从 getLatest 取当前画布最新配置，不依赖调用时闭包里的快照。
 */
function useAutoSaveDraft(
	config: ApprovalFlowConfig,
	getLatest: () => ApprovalFlowConfig,
	persist: (config: ApprovalFlowConfig) => Promise<boolean>,
	enabled: boolean,
	structureKey: string,
): { status: AutoSaveStatus; markSaved: (config: ApprovalFlowConfig) => void } {
	const lastSaved = useRef(JSON.stringify(config));
	const getLatestRef = useRef(getLatest);
	const persistRef = useRef(persist);
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const firstChangeAt = useRef<number | null>(null);
	const lastStructure = useRef(structureKey);
	const inFlight = useRef(false);
	const queued = useRef(false);
	const queuedSilent = useRef(false);
	const [status, setStatus] = useState<AutoSaveStatus>("idle");

	getLatestRef.current = getLatest;
	persistRef.current = persist;

	const clearTimer = useCallback(() => {
		if (timer.current) {
			clearTimeout(timer.current);
			timer.current = null;
		}
	}, []);

	const flush = useCallback(
		async (silent = false): Promise<void> => {
			clearTimer();
			if (inFlight.current) {
				queued.current = true;
				queuedSilent.current = queuedSilent.current || silent;
				return;
			}
			inFlight.current = true;
			try {
				const next = getLatestRef.current();
				const serialized = JSON.stringify(next);
				if (serialized === lastSaved.current) return;
				if (!silent) setStatus("saving");
				const ok = await persistRef.current(next);
				if (!ok) {
					if (!silent) setStatus("idle");
					return;
				}
				lastSaved.current = serialized;
				firstChangeAt.current = null;
				if (!silent) setStatus("saved");
			} finally {
				inFlight.current = false;
				if (queued.current) {
					queued.current = false;
					const silentNext = queuedSilent.current;
					queuedSilent.current = false;
					void flush(silentNext);
				}
			}
		},
		[clearTimer],
	);

	useEffect(() => {
		if (!enabled) return;
		if (JSON.stringify(config) === lastSaved.current) return;
		firstChangeAt.current ??= Date.now();
		clearTimer();
		const elapsed = Date.now() - firstChangeAt.current;
		const wait = Math.max(
			0,
			Math.min(AUTO_SAVE_DELAY, AUTO_SAVE_MAX_WAIT - elapsed),
		);
		timer.current = setTimeout(() => void flush(), wait);
		return clearTimer;
	}, [config, enabled, flush, clearTimer]);

	// 结构变化（节点/连线增删、连线改接）立即落库，不等防抖
	useEffect(() => {
		if (!enabled) return;
		if (structureKey === lastStructure.current) return;
		lastStructure.current = structureKey;
		void flush();
	}, [structureKey, enabled, flush]);

	// 离开页面 / 刷新前补存最后一次改动
	useEffect(() => {
		const handlePageHide = (): void => {
			void flush(true);
		};
		window.addEventListener("pagehide", handlePageHide);
		return () => {
			window.removeEventListener("pagehide", handlePageHide);
			void flush(true);
		};
	}, [flush]);

	const markSaved = useCallback(
		(next: ApprovalFlowConfig) => {
			lastSaved.current = JSON.stringify(next);
			firstChangeAt.current = null;
			clearTimer();
		},
		[clearTimer],
	);

	return { status, markSaved };
}

export const Route = createFileRoute(
	"/portal/_portal/manage/approval/$id/design",
)({
	loader: async ({ params }) => {
		const [flow, bindings] = await Promise.all([
			getApprovalFlowSFn({ data: { id: params.id } }),
			listApprovalBindingsSFn({ data: {} }),
		]);
		const binding = bindings.find((row) => row.flowId === params.id);
		let fields: Array<{ key: string; label: string; type?: string }> = [];
		if (binding?.subjectType && binding.subjectId) {
			const [result] = await sfnUnwrap(
				getApprovalSubjectFieldsSFn({
					data: {
						subjectType: binding.subjectType,
						subjectId: binding.subjectId,
					},
				}),
				{ error: "读取主体字段失败", silent: true },
			);
			fields = result ?? [];
		}
		return { flow, fields, binding };
	},
	component: ApprovalDesignPage,
});

function ApprovalDesignPage() {
	const { flow, fields, binding } = Route.useLoaderData();
	const params = Route.useParams();
	const navigate = useNavigate();
	const [saving, setSaving] = useState(false);
	const [publishing, setPublishing] = useState(false);
	const [title, setTitle] = useState(flow.name);
	const [config, setConfig] = useState<ApprovalFlowConfig>(
		(flow.draft?.config ?? flow.schema) as ApprovalFlowConfig,
	);
	/** 画布最新配置：onChange 时同步写入，自动保存直接读这里，避免渲染闭包滞后 */
	const latestConfigRef = useRef(config);
	const getLatestConfig = useCallback(() => latestConfigRef.current, []);
	const applyDesignerChange = useCallback((next: ApprovalFlowConfig) => {
		latestConfigRef.current = next;
		setConfig(next);
	}, []);
	const bindingLabel = useMemo(() => {
		if (!binding) return null;
		const typeLabel =
			SUBJECT_TYPE_LABELS[binding.subjectType] ?? binding.subjectType;
		return binding.subjectId
			? `${typeLabel} · ${binding.subjectId.slice(0, 8)}`
			: `${typeLabel}（默认）`;
	}, [binding]);

	const directory = useMemo<ApprovalDirectory>(
		() => ({
			searchUsers: async (keyword) => {
				const [result] = await sfnUnwrap(
					searchApprovalUsersSFn({ data: { keyword } }),
					{ error: "搜索用户失败", silent: true },
				);
				return result ?? [];
			},
			listRoles: async () => {
				const [result] = await sfnUnwrap(listApprovalRolesSFn(), {
					error: "读取角色失败",
					silent: true,
				});
				return result ?? [];
			},
			getDeptTree: async () => {
				const [result] = await sfnUnwrap(getApprovalDeptTreeSFn(), {
					error: "读取部门失败",
					silent: true,
				});
				return result ?? [];
			},
		}),
		[],
	);

	const ai = useMemo(() => {
		const key = {
			scene: "approval.design" as const,
			subjectType: "approval-flow" as const,
			subjectId: params.id,
		};
		return {
			canUse: true,
			endpoint: "/api/approval/ai-chat",
			flowId: params.id,
			getLatestSession: async () => {
				const [result] = await sfnUnwrap(
					getApprovalAiConversationSFn({ data: key }),
					{ error: "读取 AI 会话失败", silent: true },
				);
				return result
					? { id: result.id, messages: result.messages as AiChatMessage[] }
					: null;
			},
			listSessions: async () => {
				const [result] = await sfnUnwrap(
					listApprovalAiConversationsSFn({ data: key }),
					{ error: "读取历史会话失败", silent: true },
				);
				return (result ?? []) as AiChatSessionSummary[];
			},
			loadSession: async (sessionId: string) => {
				const [result] = await sfnUnwrap(
					getApprovalAiConversationSFn({
						data: { ...key, conversationId: sessionId },
					}),
					{ error: "读取会话失败", silent: true },
				);
				return (result?.messages ?? []) as AiChatMessage[];
			},
			saveSession: async (
				messages: AiChatMessage[],
				sessionId: string | null,
			) => {
				const [result] = await sfnUnwrap(
					saveApprovalAiConversationSFn({
						data: {
							key,
							conversationId: sessionId,
							messages: messages as never,
						},
					}),
					{ error: "保存 AI 会话失败", silent: true },
				);
				return result ?? { id: sessionId ?? "" };
			},
			deleteSession: async (sessionId: string) => {
				await sfnUnwrap(
					deleteApprovalAiConversationSFn({
						data: { ...key, conversationId: sessionId },
					}),
					{ error: "删除会话失败", silent: true },
				);
			},
		};
	}, [params.id]);

	const persistDraft = async (next: ApprovalFlowConfig): Promise<boolean> => {
		const [, err] = await sfnUnwrap(
			saveApprovalFlowDraftSFn({
				data: { id: params.id, config: cloneConfig(next) },
			}),
			{ error: "自动保存草稿失败", silent: true },
		);
		return !err;
	};

	// 只关注节点/连线拓扑：这类变化立即落库，文本编辑仍走防抖
	const structureKey = useMemo(() => {
		const nodes = config.nodes.map((node) => node.id).join(",");
		const edges = config.edges
			.map((edge) => `${edge.id}:${edge.source}>${edge.target}`)
			.join(",");
		return `${nodes}|${edges}`;
	}, [config]);

	const { status: autoSaveStatus, markSaved } = useAutoSaveDraft(
		config,
		getLatestConfig,
		persistDraft,
		!saving && !publishing,
		structureKey,
	);

	const save = async (
		next: ApprovalFlowConfig,
		options?: { silent?: boolean },
	): Promise<boolean> => {
		setSaving(true);
		const [, err] = await sfnUnwrap(
			saveApprovalFlowDraftSFn({
				data: { id: params.id, config: cloneConfig(next) },
			}),
			{ error: "保存草稿失败", silent: options?.silent },
		);
		setSaving(false);
		if (err) return false;
		latestConfigRef.current = next;
		setConfig(next);
		markSaved(next);
		if (!options?.silent) message.success("草稿已保存");
		return true;
	};

	const publish = async (next: ApprovalFlowConfig): Promise<void> => {
		setPublishing(true);
		const saved = await save(next);
		if (!saved) {
			setPublishing(false);
			return;
		}
		const [, err] = await sfnUnwrap(
			publishApprovalFlowSFn({ data: { id: params.id } }),
			{ error: "发布失败" },
		);
		setPublishing(false);
		if (err) return;
		message.success("已发布");
		await navigate({ to: "/portal/manage/approval" });
	};

	return (
		<PortalPage noPadding style={{ height: "100vh" }}>
			<ClientOnly fallback={<Skeleton active className="p-6" />}>
				<Suspense fallback={<Skeleton active className="p-6" />}>
					<LazyDesigner
						config={config}
						onChange={applyDesignerChange}
						subjectFields={fields}
						directory={directory}
						title={title}
						onRename={async (name) => {
							setTitle(name);
							setConfig((current) => {
								const next = { ...current, title: name };
								latestConfigRef.current = next;
								return next;
							});
						}}
						onSave={async (next) => {
							await save(next);
						}}
						onPublish={publish}
						saving={saving}
						publishing={publishing}
						ai={ai}
						onPreviewApprovers={async (nodeId) => {
							const [result] = await sfnUnwrap(
								previewApproversSFn({
									data: { config: cloneConfig(config), nodeId },
								}),
								{ error: "解析预览失败" },
							);
							return result ?? { userIds: [], names: [], externalIds: [] };
						}}
						headerLeading={
							<Button
								type="text"
								icon={<ArrowLeftOutlined />}
								aria-label="返回审批管理"
								onClick={() => void navigate({ to: "/portal/manage/approval" })}
							/>
						}
						headerSecondary={
							<Space size={8}>
								<Tag
									color={flow.isPublished ? "success" : "default"}
									style={{ marginInlineEnd: 0 }}
								>
									{flow.isPublished
										? `已发布 v${flow.version}`
										: flow.version > 0
											? "已下线"
											: "未发布"}
								</Tag>
								{flow.draft ? (
									<Tooltip
										title={`草稿基于 v${flow.draft.baseVersion || 0}，将发布为 v${flow.draft.version}`}
									>
										<Tag color="orange" style={{ marginInlineEnd: 0 }}>
											草稿 → v{flow.draft.version}
										</Tag>
									</Tooltip>
								) : null}
								<Typography.Text
									type="secondary"
									style={{
										fontSize: 12,
										maxWidth: 90,
										overflow: "hidden",
										textOverflow: "ellipsis",
										whiteSpace: "nowrap",
									}}
									code
								>
									{flow.code}
								</Typography.Text>
								{binding ? (
									<Tooltip
										title={`${binding.subjectType}:${binding.subjectId ?? "*"}`}
									>
										<Tag style={{ marginInlineEnd: 0, maxWidth: 190 }}>
											<span
												style={{
													display: "inline-block",
													maxWidth: 170,
													overflow: "hidden",
													textOverflow: "ellipsis",
													verticalAlign: "bottom",
												}}
											>
												{bindingLabel}
											</span>
										</Tag>
									</Tooltip>
								) : (
									<Tag color="default" style={{ marginInlineEnd: 0 }}>
										未绑定主体
									</Tag>
								)}
							</Space>
						}
						headerStatus={
							autoSaveStatus !== "idle" ? (
								<Typography.Text type="secondary" style={{ fontSize: 12 }}>
									{autoSaveStatus === "saving" ? "自动保存中…" : "已自动保存"}
								</Typography.Text>
							) : null
						}
						headerAfterJsonActions={
							<Dropdown
								menu={{
									items: [
										{
											key: "bindings",
											label: "绑定主体",
											onClick: () =>
												void navigate({
													to: "/portal/manage/approval/bindings",
													search: {
														flowId: params.id,
														subjectType: undefined,
														subjectId: undefined,
													},
												}),
										},
										{
											key: "instances",
											label: "审批实例",
											onClick: () =>
												void navigate({
													to: "/portal/manage/approval/instances",
												}),
										},
										{
											key: "api-clients",
											label: "集成",
											onClick: () =>
												void navigate({
													to: "/portal/integrations",
												}),
										},
									],
								}}
							>
								<Button icon={<SettingOutlined />}>配置</Button>
							</Dropdown>
						}
					/>
				</Suspense>
			</ClientOnly>
		</PortalPage>
	);
}
