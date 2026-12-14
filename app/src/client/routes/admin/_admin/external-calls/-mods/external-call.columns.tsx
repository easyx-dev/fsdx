/**
 * 外部调用相关列表的列工厂：调用记录 / 调用链 / 外部系统档案
 *
 * 三张表都在这里声明，便于 `column-budget.test.ts` 一次性守门（列宽预算 CI 校验）。
 * 宽度口径见 docs/admin-design.md：默认操作列为唯一弹性列，长文本列 340 起。
 */

import { EyeOutlined, RedoOutlined } from "@ant-design/icons";
import type { ProColumnType } from "@fsdx/ui-spa/table";
import {
	actionsWidth,
	COLUMN_WIDTH,
	StatusTag,
	TableOperate,
} from "@fsdx/ui-spa/table";
import { Button, Typography } from "antd";
import {
	CALL_KIND_LABELS,
	CALL_STATUS_META,
	CAPTURE_META,
	ERROR_KIND_META,
	TRACE_STATUS_META,
} from "#/constants/external-call-meta";
import type {
	ExternalCallRecord,
	ExternalTargetRecord,
	ExternalTraceRecord,
} from "#/services/external-call/external-call.server";
import type { SortProps } from "#/utils/use-list-query";

/** 带 24h 成功率的档案行 */
export type ExternalTargetRow = ExternalTargetRecord & {
	successRate: number | null;
};

/** 调用记录列选项 */
export interface ExternalCallColumnsOptions {
	sortProps: (field: string) => SortProps;
	onDetail: (record: ExternalCallRecord) => void;
	onRetry: (record: ExternalCallRecord) => void;
	permissions: { retry: boolean };
}

/** 不可重试的说明文案：按钮置灰时必须给出原因 */
function retryBlockedReason(record: ExternalCallRecord): string | undefined {
	if (record.status === "running") return "该调用正在执行中";
	if (record.replayMode === "none") return "该调用声明为不可重试";
	if (record.status === "success") return "该调用已成功";
	return undefined;
}

/**
 * 调用记录列：时间 / 状态 / 外部系统 / 操作码 / 尝试 / 耗时 / 错误归因 / 错误信息 / 操作
 * Σ = 165 + 100 + 130 + 160 + 80 + 100 + 110 + 340 + 170 = 1355（预算 1439）
 */
export function externalCallColumns(
	options: ExternalCallColumnsOptions,
): ProColumnType<ExternalCallRecord>[] {
	return [
		{
			title: "调用时间",
			dataIndex: "createdAt",
			key: "createdAt",
			width: COLUMN_WIDTH.time,
			valueType: "dateTimeMinute",
			...options.sortProps("createdAt"),
		},
		{
			title: "状态",
			dataIndex: "status",
			key: "status",
			width: COLUMN_WIDTH.status,
			render: (status: string) => (
				<StatusTag value={status} options={CALL_STATUS_META} />
			),
		},
		{
			title: "外部系统",
			dataIndex: "system",
			key: "system",
			width: 130,
			ellipsis: true,
		},
		{
			// 操作码是代码常量（如 chat.completions），长度可预估
			title: "操作码",
			dataIndex: "operation",
			key: "operation",
			width: 160,
			ellipsis: true,
			render: (operation: string, record: ExternalCallRecord) => (
				<Typography.Text code>
					{operation}
					<sub style={{ marginLeft: 4 }}>
						{CALL_KIND_LABELS[record.kind] ?? record.kind}
					</sub>
				</Typography.Text>
			),
		},
		{
			title: "尝试",
			key: "attempts",
			// 无档位：`3/5` 这类短计数 + 内边距
			width: 80,
			render: (_: unknown, record: ExternalCallRecord) =>
				`${record.attemptCount}/${record.maxAttempts}`,
		},
		{
			title: "耗时",
			dataIndex: "durationMs",
			key: "durationMs",
			width: COLUMN_WIDTH.status,
			render: (duration: number | null) =>
				duration === null ? "—" : `${duration} ms`,
		},
		{
			title: "错误归因",
			dataIndex: "errorKind",
			key: "errorKind",
			width: 110,
			render: (kind: string | null) =>
				kind ? <StatusTag value={kind} options={ERROR_KIND_META} /> : "—",
		},
		{
			// 弹性列：错误信息与 URL 长度不可控
			title: "错误信息",
			dataIndex: "lastError",
			key: "lastError",
			width: COLUMN_WIDTH.text,
			elastic: true,
			ellipsis: true,
			render: (error: string | null, record: ExternalCallRecord) =>
				error ?? (record.httpStatus ? `HTTP ${record.httpStatus}` : "—"),
		},
		{
			title: "操作",
			key: "actions",
			width: actionsWidth("详情", "重试"),
			render: (_: unknown, record: ExternalCallRecord) => {
				const blocked = retryBlockedReason(record);
				return (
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
								// disabled 已阻断点击；onClick 内再判一次，避免状态判断与 disabled 取值漂移后漏拦截
								disabled={!options.permissions.retry || Boolean(blocked)}
								title={
									blocked ??
									(options.permissions.retry
										? "重试该调用"
										: "无『重试外部调用』权限")
								}
								onClick={() => {
									if (blocked || !options.permissions.retry) return;
									options.onRetry(record);
								}}
							>
								重试
							</Button>
						</TableOperate.Custom>
					</TableOperate>
				);
			},
		},
	];
}

/** 调用链列选项 */
export interface ExternalTraceColumnsOptions {
	sortProps: (field: string) => SortProps;
	onDetail: (record: ExternalTraceRecord) => void;
}

/**
 * 调用链列：时间 / 状态 / 来源 / 动作 / 业务引用 / 步骤 / 失败 / 耗时 / 操作
 * Σ = 165 + 100 + 120 + 220 + 250 + 100 + 100 + 100 + 100 = 1255
 */
export function externalTraceColumns(
	options: ExternalTraceColumnsOptions,
): ProColumnType<ExternalTraceRecord>[] {
	return [
		{
			title: "开始时间",
			dataIndex: "createdAt",
			key: "createdAt",
			width: COLUMN_WIDTH.time,
			valueType: "dateTimeMinute",
			...options.sortProps("createdAt"),
		},
		{
			title: "状态",
			dataIndex: "status",
			key: "status",
			width: COLUMN_WIDTH.status,
			render: (status: string) => (
				<StatusTag value={status} options={TRACE_STATUS_META} />
			),
		},
		{
			title: "来源",
			dataIndex: "source",
			key: "source",
			width: 120,
			ellipsis: true,
		},
		{
			title: "动作",
			dataIndex: "name",
			key: "name",
			width: 220,
			ellipsis: true,
			render: (name: string | null) => name ?? "—",
		},
		{
			// 弹性列：业务引用可能是批次 id、实体 id 或外部单号
			title: "业务引用",
			dataIndex: "sourceRef",
			key: "sourceRef",
			width: 250,
			elastic: true,
			ellipsis: true,
			render: (ref: string | null) =>
				ref ? <Typography.Text copyable>{ref}</Typography.Text> : "—",
		},
		{
			title: "步骤",
			dataIndex: "callTotal",
			key: "callTotal",
			width: COLUMN_WIDTH.status,
		},
		{
			title: "失败",
			dataIndex: "callFailed",
			key: "callFailed",
			width: COLUMN_WIDTH.status,
		},
		{
			title: "总耗时",
			dataIndex: "durationMs",
			key: "durationMs",
			width: COLUMN_WIDTH.status,
			render: (duration: number | null) =>
				duration === null ? "—" : `${duration} ms`,
		},
		{
			title: "操作",
			key: "actions",
			width: actionsWidth("查看"),
			render: (_: unknown, record: ExternalTraceRecord) => (
				<TableOperate>
					<TableOperate.Custom>
						<Button
							type="link"
							size="small"
							icon={<EyeOutlined />}
							onClick={() => options.onDetail(record)}
						>
							查看
						</Button>
					</TableOperate.Custom>
				</TableOperate>
			),
		},
	];
}

/** 档案列选项 */
export interface ExternalTargetColumnsOptions {
	onEdit: (record: ExternalTargetRow) => void;
	onDelete: (record: ExternalTargetRow) => Promise<void>;
	permissions: { config: boolean };
}

/**
 * 外部系统档案列：标识 / 名称 / 分类 / 地址 / 采集级别 / 成功率 / 告警 / 启用 / 操作
 * Σ = 140 + 180 + 110 + 260 + 110 + 120 + 100 + 100 + 170 = 1290
 */
export function externalTargetColumns(
	options: ExternalTargetColumnsOptions,
): ProColumnType<ExternalTargetRow>[] {
	return [
		{
			title: "系统标识",
			dataIndex: "code",
			key: "code",
			width: 140,
			ellipsis: true,
			render: (code: string) => <Typography.Text code>{code}</Typography.Text>,
		},
		{
			title: "名称",
			dataIndex: "name",
			key: "name",
			width: COLUMN_WIDTH.shortText,
			ellipsis: true,
		},
		{
			title: "分类",
			dataIndex: "kind",
			key: "kind",
			width: 110,
			render: (kind: string) => <Typography.Text>{kind}</Typography.Text>,
		},
		{
			// 弹性列：地址长度不可控
			title: "地址",
			dataIndex: "baseUrl",
			key: "baseUrl",
			width: 260,
			elastic: true,
			ellipsis: true,
			render: (baseUrl: string | null) => baseUrl ?? "—",
		},
		{
			title: "采集级别",
			dataIndex: "capture",
			key: "capture",
			width: 110,
			render: (capture: string) =>
				CAPTURE_META[capture as keyof typeof CAPTURE_META]?.label ?? capture,
		},
		{
			title: "24h 成功率",
			dataIndex: "successRate",
			key: "successRate",
			width: 120,
			render: (rate: number | null) => (rate === null ? "—" : `${rate}%`),
		},
		{
			title: "失败告警",
			dataIndex: "alertOnFailure",
			key: "alertOnFailure",
			width: COLUMN_WIDTH.toggle,
			render: (alert: boolean) => (alert ? "开启" : "关闭"),
		},
		{
			title: "启用",
			dataIndex: "enabled",
			key: "enabled",
			width: COLUMN_WIDTH.toggle,
			render: (enabled: boolean) =>
				enabled ? (
					<StatusTag
						value="on"
						options={{ on: { label: "启用", tone: "success" } }}
					/>
				) : (
					<StatusTag
						value="off"
						options={{ off: { label: "停用", tone: "neutral" } }}
					/>
				),
		},
		{
			title: "操作",
			key: "actions",
			width: actionsWidth("编辑", "删除"),
			render: (_: unknown, record: ExternalTargetRow) => (
				<TableOperate>
					<TableOperate.Edit
						disabled={!options.permissions.config}
						disabledReason="无『管理外部系统』权限"
						onClick={() => options.onEdit(record)}
					/>
					<TableOperate.Delete
						disabled={!options.permissions.config || record.isSystem}
						disabledReason={
							record.isSystem
								? "预置外部系统不可删除，可将其停用"
								: "无『管理外部系统』权限"
						}
						recordName={record.name}
						onConfirm={() => options.onDelete(record)}
					/>
				</TableOperate>
			),
		},
	];
}
