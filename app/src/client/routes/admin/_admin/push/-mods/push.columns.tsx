/**
 * 推送管理四个表格的列定义（渠道 / 策略 / 模板 / 投递）
 *
 * 列宽按 admin-design §3.1 的预算模型：每列显式 width + 恰好一列 elastic；
 * 长文本列一律 ellipsis（无省略会顶出列宽、产生横向滚动条）。
 */
import {
	ExperimentOutlined,
	EyeOutlined,
	RedoOutlined,
} from "@ant-design/icons";
import {
	actionsWidth,
	COLUMN_WIDTH,
	StatusTag,
	type StatusTagOption,
	TableOperate,
} from "@fsdx/ui-spa/table";
import { Button, Popconfirm, Tag, Typography } from "antd";
import type {
	PushChannelListItem,
	PushPolicyListItem,
	PushTemplateRecord,
} from "#/services/push/push-config.server";
import type { PushDeliveryRecord } from "#/services/push/push-delivery-query.server";
import type { SortProps } from "#/utils/use-list-query";

/** 渠道类型 → 展示标签 */
const CHANNEL_TYPE_LABELS: Record<string, string> = {
	email: "邮件",
	sms: "短信",
	dingtalk: "钉钉",
	wecom: "企微",
	feishu: "飞书",
	http: "HTTP",
};

/** 投递状态 → StatusTag 选项 */
const DELIVERY_STATUS_OPTIONS: Record<string, StatusTagOption> = {
	pending: { label: "待投递", tone: "neutral" },
	sending: { label: "投递中", tone: "info" },
	success: { label: "成功", tone: "success" },
	failed: { label: "待重试", tone: "warning" },
	dead: { label: "失败", tone: "danger" },
};

/** 成功率展示：无数据时占位 */
function successRateCell(rate: number | null): string {
	return rate === null ? "—" : `${Math.round(rate * 100)}%`;
}

interface ChannelColumnsOptions {
	sortProps: (field: string) => SortProps;
	onEdit: (record: PushChannelListItem) => void;
	onTest: (record: PushChannelListItem) => void;
	onToggleEnabled: (record: PushChannelListItem, enabled: boolean) => void;
	onDelete: (record: PushChannelListItem) => Promise<void>;
	permissions: { channel: boolean; test: boolean };
}

/** 渠道列：名称 / 标识 / 类型 / 目标 / 24h 成功率 / 启停 / 操作 */
export function channelColumns(options: ChannelColumnsOptions) {
	return [
		{
			title: "名称",
			dataIndex: "name",
			key: "name",
			width: COLUMN_WIDTH.shortText,
			ellipsis: true,
			...options.sortProps("name"),
			render: (name: string, record: PushChannelListItem) => (
				<span className="inline-flex items-center gap-2">
					{name}
					{record.isSystem && (
						<Tag className="m-0 text-xs leading-none">预置</Tag>
					)}
				</span>
			),
		},
		{
			title: "标识",
			dataIndex: "code",
			key: "code",
			width: COLUMN_WIDTH.shortText,
			ellipsis: true,
			render: (code: string) => <Typography.Text code>{code}</Typography.Text>,
		},
		{
			title: "类型",
			dataIndex: "type",
			key: "type",
			width: COLUMN_WIDTH.status,
			render: (type: string) => CHANNEL_TYPE_LABELS[type] ?? type,
		},
		{
			// 弹性列：机器人 / HTTP 的目标 URL 长度不可控
			title: "目标",
			dataIndex: "target",
			key: "target",
			width: COLUMN_WIDTH.text,
			elastic: true,
			ellipsis: true,
			render: (target: string | null) => target || "—",
		},
		{
			title: "24h 成功率",
			dataIndex: "successRate",
			key: "successRate",
			width: COLUMN_WIDTH.status,
			render: (value: number | null) => successRateCell(value),
		},
		{
			title: "启用",
			dataIndex: "enabled",
			key: "enabled",
			width: COLUMN_WIDTH.toggle,
			render: (enabled: boolean, record: PushChannelListItem) => {
				const label = enabled ? "已启用" : "已停用";
				// 停用默认邮件渠道会让注册与找回密码失效，必须二次确认：
				// 触发元素此时不能自带 onClick，否则点击即先停用一次、确认再写一次
				if (!enabled && record.code === "default-email") {
					return (
						<Popconfirm
							title="停用后注册验证码与找回密码将无法发送，确定停用？"
							okText="确定停用"
							cancelText="取消"
							onConfirm={() => options.onToggleEnabled(record, false)}
							disabled={!options.permissions.channel}
						>
							<Typography.Link disabled={!options.permissions.channel}>
								{label}
							</Typography.Link>
						</Popconfirm>
					);
				}
				return (
					<Typography.Link
						disabled={!options.permissions.channel}
						onClick={() => options.onToggleEnabled(record, !enabled)}
					>
						{label}
					</Typography.Link>
				);
			},
		},
		{
			title: "操作",
			key: "actions",
			width: actionsWidth("编辑", "测试", "删除"),
			render: (_: unknown, record: PushChannelListItem) => (
				<TableOperate>
					<TableOperate.Edit
						onClick={() => options.onEdit(record)}
						disabled={!options.permissions.channel}
						disabledReason="无「管理推送渠道」权限"
					/>
					<TableOperate.Custom>
						<Button
							type="link"
							size="small"
							icon={<ExperimentOutlined />}
							disabled={!options.permissions.test}
							onClick={() => options.onTest(record)}
						>
							测试
						</Button>
					</TableOperate.Custom>
					<TableOperate.Delete
						onConfirm={() => options.onDelete(record)}
						recordName={`渠道「${record.name}」`}
						disabled={!options.permissions.channel || record.isSystem}
						disabledReason={
							record.isSystem ? "预置渠道不可删除" : "无「管理推送渠道」权限"
						}
					/>
				</TableOperate>
			),
		},
	];
}

interface PolicyColumnsOptions {
	sortProps: (field: string) => SortProps;
	onEdit: (record: PushPolicyListItem) => void;
	onToggleEnabled: (record: PushPolicyListItem, enabled: boolean) => void;
	onDelete: (record: PushPolicyListItem) => Promise<void>;
	permissions: { policy: boolean };
	/** 渠道 id → 展示名（阶梯渲染用） */
	channelNames: Map<string, string>;
}

/** 策略列：名称 / 场景 / 渠道阶梯 / 可用渠道 / 启用 / 操作 */
export function policyColumns(options: PolicyColumnsOptions) {
	return [
		{
			title: "名称",
			dataIndex: "name",
			key: "name",
			width: COLUMN_WIDTH.shortText,
			ellipsis: true,
			...options.sortProps("name"),
			render: (name: string, record: PushPolicyListItem) => (
				<span className="inline-flex items-center gap-2">
					{name}
					{record.isSystem && (
						<Tag className="m-0 text-xs leading-none">预置</Tag>
					)}
				</span>
			),
		},
		{
			title: "场景标识",
			dataIndex: "code",
			key: "code",
			width: COLUMN_WIDTH.shortText,
			ellipsis: true,
			render: (code: string) => <Typography.Text code>{code}</Typography.Text>,
		},
		{
			// 弹性列：阶梯描述可长可短
			title: "渠道阶梯",
			key: "stages",
			width: COLUMN_WIDTH.text,
			elastic: true,
			ellipsis: true,
			render: (_: unknown, record: PushPolicyListItem) =>
				record.stages.length === 0
					? "未配置"
					: record.stages
							.map(
								(stage, index) =>
									`${index + 1}. ${stage.channelIds
										.map((id) => options.channelNames.get(id) ?? "已删除渠道")
										.join(" / ")}`,
							)
							.join(" → "),
		},
		{
			title: "可用渠道",
			key: "available",
			width: COLUMN_WIDTH.status,
			render: (_: unknown, record: PushPolicyListItem) => (
				<StatusTag
					value={
						record.enabledChannels === 0
							? "none"
							: record.enabledChannels === record.totalChannels
								? "all"
								: "part"
					}
					options={{
						all: {
							label: `${record.enabledChannels}/${record.totalChannels}`,
							tone: "success",
						},
						part: {
							label: `${record.enabledChannels}/${record.totalChannels}`,
							tone: "warning",
						},
						none: { label: "无可用渠道", tone: "danger" },
					}}
				/>
			),
		},
		{
			title: "启用",
			dataIndex: "enabled",
			key: "enabled",
			width: COLUMN_WIDTH.toggle,
			render: (enabled: boolean, record: PushPolicyListItem) => (
				<Typography.Link
					disabled={!options.permissions.policy}
					onClick={() => options.onToggleEnabled(record, !enabled)}
				>
					{enabled ? "已启用" : "已停用"}
				</Typography.Link>
			),
		},
		{
			title: "操作",
			key: "actions",
			width: actionsWidth("编辑", "删除"),
			render: (_: unknown, record: PushPolicyListItem) => (
				<TableOperate>
					<TableOperate.Edit
						onClick={() => options.onEdit(record)}
						disabled={!options.permissions.policy}
						disabledReason="无「管理推送策略」权限"
					/>
					<TableOperate.Delete
						onConfirm={() => options.onDelete(record)}
						recordName={`策略「${record.name}」`}
						disabled={!options.permissions.policy || record.isSystem}
						disabledReason={
							record.isSystem ? "预置策略不可删除" : "无「管理推送策略」权限"
						}
					/>
				</TableOperate>
			),
		},
	];
}

interface TemplateColumnsOptions {
	sortProps: (field: string) => SortProps;
	onEdit: (record: PushTemplateRecord) => void;
	onDelete: (record: PushTemplateRecord) => Promise<void>;
	permissions: { template: boolean };
}

/** 模板列：名称 / 标识 / 适用渠道 / 格式 / 标题 / 操作 */
export function templateColumns(options: TemplateColumnsOptions) {
	return [
		{
			title: "名称",
			dataIndex: "name",
			key: "name",
			width: COLUMN_WIDTH.shortText,
			ellipsis: true,
			...options.sortProps("name"),
			render: (name: string, record: PushTemplateRecord) => (
				<span className="inline-flex items-center gap-2">
					{name}
					{record.isSystem && (
						<Tag className="m-0 text-xs leading-none">预置</Tag>
					)}
				</span>
			),
		},
		{
			title: "标识",
			dataIndex: "code",
			key: "code",
			width: COLUMN_WIDTH.shortText,
			ellipsis: true,
			render: (code: string) => <Typography.Text code>{code}</Typography.Text>,
		},
		{
			title: "适用渠道",
			dataIndex: "channelType",
			key: "channelType",
			width: COLUMN_WIDTH.status,
			render: (type: string | null) =>
				type ? (CHANNEL_TYPE_LABELS[type] ?? type) : "通用",
		},
		{
			title: "格式",
			dataIndex: "format",
			key: "format",
			width: COLUMN_WIDTH.status,
		},
		{
			// 弹性列：标题与正文都可能是长文本
			title: "标题 / 正文摘要",
			key: "content",
			width: COLUMN_WIDTH.text,
			elastic: true,
			ellipsis: true,
			render: (_: unknown, record: PushTemplateRecord) =>
				record.title ? `${record.title}｜${record.content}` : record.content,
		},
		{
			title: "操作",
			key: "actions",
			width: actionsWidth("编辑", "删除"),
			render: (_: unknown, record: PushTemplateRecord) => (
				<TableOperate>
					<TableOperate.Edit
						onClick={() => options.onEdit(record)}
						disabled={!options.permissions.template}
						disabledReason="无「管理推送模板」权限"
					/>
					<TableOperate.Delete
						onConfirm={() => options.onDelete(record)}
						recordName={`模板「${record.name}」`}
						disabled={!options.permissions.template || record.isSystem}
						disabledReason={
							record.isSystem ? "预置模板不可删除" : "无「管理推送模板」权限"
						}
					/>
				</TableOperate>
			),
		},
	];
}

interface DeliveryColumnsOptions {
	sortProps: (field: string) => SortProps;
	onDetail: (record: PushDeliveryRecord) => void;
	onResend: (record: PushDeliveryRecord) => Promise<void>;
	permissions: { resend: boolean };
}

/** 投递列：时间 / 场景 / 渠道 / 接收人 / 状态 / 尝试 / 错误 / 操作 */
export function deliveryColumns(options: DeliveryColumnsOptions) {
	return [
		{
			title: "投递时间",
			dataIndex: "createdAt",
			key: "createdAt",
			width: COLUMN_WIDTH.time,
			valueType: "dateTimeMinute" as const,
			...options.sortProps("createdAt"),
		},
		{
			title: "场景",
			dataIndex: "scene",
			key: "scene",
			width: COLUMN_WIDTH.shortText,
			ellipsis: true,
			render: (scene: string) => (
				<Typography.Text code>{scene}</Typography.Text>
			),
		},
		{
			title: "渠道",
			key: "channel",
			width: COLUMN_WIDTH.shortText,
			ellipsis: true,
			render: (_: unknown, record: PushDeliveryRecord) =>
				`${record.channelSnapshot.name}（${CHANNEL_TYPE_LABELS[record.channelSnapshot.type] ?? record.channelSnapshot.type}）`,
		},
		{
			// 管理端展示原始地址：运维要核对「这条到底发给谁了」，遮蔽会让排障回到翻库
			title: "接收人",
			dataIndex: "recipient",
			key: "recipient",
			width: COLUMN_WIDTH.shortText,
			ellipsis: true,
		},
		{
			title: "状态",
			dataIndex: "status",
			key: "status",
			width: COLUMN_WIDTH.status,
			render: (status: string) => (
				<StatusTag value={status} options={DELIVERY_STATUS_OPTIONS} />
			),
		},
		// 尝试次数不进列表：详情抽屉里看得到，且它属行级细节——列宽让给「错误」这条长文本列
		{
			// 弹性列：错误信息长度不可控
			title: "错误",
			dataIndex: "lastError",
			key: "lastError",
			width: COLUMN_WIDTH.text,
			elastic: true,
			ellipsis: true,
			render: (error: string | null, record: PushDeliveryRecord) =>
				error ? `${record.errorKind ?? "unknown"}：${error}` : "—",
		},
		{
			title: "操作",
			key: "actions",
			width: actionsWidth("详情", "重发"),
			render: (_: unknown, record: PushDeliveryRecord) => (
				<TableOperate>
					<TableOperate.Custom>
						<Button
							type="link"
							size="small"
							icon={<EyeOutlined />}
							onClick={() => options.onDetail(record)}
						>
							详情
						</Button>
					</TableOperate.Custom>
					<TableOperate.Custom>
						<Button
							type="link"
							size="small"
							icon={<RedoOutlined />}
							disabled={
								!options.permissions.resend || record.status === "sending"
							}
							onClick={() => void options.onResend(record)}
						>
							重发
						</Button>
					</TableOperate.Custom>
				</TableOperate>
			),
		},
	];
}
