/**
 * 管理端侧边栏导航配置
 * 纯数据文件：icon 存组件引用（非 JSX 实例），渲染处负责实例化
 */

import {
	ApartmentOutlined,
	ApiOutlined,
	AppstoreOutlined,
	AuditOutlined,
	BarChartOutlined,
	BookOutlined,
	CloudUploadOutlined,
	DashboardOutlined,
	ExclamationCircleOutlined,
	ExperimentOutlined,
	FileSearchOutlined,
	FileTextOutlined,
	FolderOpenOutlined,
	GlobalOutlined,
	HistoryOutlined,
	IdcardOutlined,
	LineChartOutlined,
	MessageOutlined,
	MonitorOutlined,
	PartitionOutlined,
	ReadOutlined,
	RobotOutlined,
	SendOutlined,
	SettingOutlined,
	StockOutlined,
	TableOutlined,
	TeamOutlined,
	TranslationOutlined,
} from "@ant-design/icons";
import type { ComponentType } from "react";

/** 导航菜单项 */
interface NavItem {
	key: string;
	label: string;
	icon: ComponentType;
}

/** 导航分组 */
interface NavGroup {
	label: string;
	items: NavItem[];
	/** 首次访问时是否默认折叠（未写入折叠偏好前生效） */
	defaultCollapsed?: boolean;
}

export const NAV_GROUPS: NavGroup[] = [
	{
		label: "概览",
		items: [{ key: "/admin", label: "仪表盘", icon: DashboardOutlined }],
	},
	{
		label: "业务示例",
		items: [{ key: "/admin/news", label: "新闻管理", icon: ReadOutlined }],
	},
	{
		label: "用户与权限",
		items: [
			{ key: "/admin/users/admins", label: "管理员", icon: IdcardOutlined },
			{ key: "/admin/users/clients", label: "客户端用户", icon: TeamOutlined },
			{
				key: "/admin/client-orgs",
				label: "客户端组织",
				icon: ApartmentOutlined,
			},
			{
				key: "/admin/client-depts",
				label: "客户端部门",
				icon: PartitionOutlined,
			},
			{
				key: "/admin/admin-roles",
				label: "管理端角色",
				icon: AppstoreOutlined,
			},
			{
				key: "/admin/client-roles",
				label: "客户端角色",
				icon: AuditOutlined,
			},
		],
	},
	{
		label: "文件管理",
		items: [
			{ key: "/admin/files", label: "文件管理", icon: FolderOpenOutlined },
			{
				key: "/admin/file-explorer",
				label: "资源管理器",
				icon: FileSearchOutlined,
			},
		],
	},
	{
		label: "系统管理",
		items: [
			{ key: "/admin/config", label: "系统配置", icon: SettingOutlined },
			{
				key: "/admin/ai-providers",
				label: "AI 厂商管理",
				icon: RobotOutlined,
			},
			{ key: "/admin/dicts", label: "字典管理", icon: BookOutlined },
			{
				key: "/admin/messages/manage",
				label: "消息管理",
				icon: MessageOutlined,
			},
			{
				key: "/admin/system/monitor",
				label: "系统监控",
				icon: MonitorOutlined,
			},
			{
				key: "/admin/integrations",
				label: "应用令牌",
				icon: ApiOutlined,
			},
		],
	},
	{
		label: "国际化",
		items: [
			{ key: "/admin/translations/ui", label: "UI 翻译", icon: GlobalOutlined },
			{
				key: "/admin/translations/content",
				label: "实体翻译",
				icon: TranslationOutlined,
			},
		],
	},
	{
		label: "推送管理",
		items: [
			{ key: "/admin/push/channels", label: "推送渠道", icon: ApiOutlined },
			{
				key: "/admin/push/policies",
				label: "推送策略",
				icon: PartitionOutlined,
			},
			{
				key: "/admin/push/templates",
				label: "推送模板",
				icon: FileTextOutlined,
			},
			{
				key: "/admin/push/deliveries",
				label: "投递记录",
				icon: SendOutlined,
			},
		],
	},
	{
		// 出站集成与观测独立成组：与「推送管理」同属对外能力，但面向第三方集成而非通知
		label: "外部调用",
		items: [
			{ key: "/admin/external-calls", label: "调用记录", icon: ApiOutlined },
			{
				key: "/admin/external-calls/traces",
				label: "调用链",
				icon: ApartmentOutlined,
			},
			{
				key: "/admin/external-calls/analytics",
				label: "调用分析",
				icon: LineChartOutlined,
			},
			{
				key: "/admin/external-calls/targets",
				label: "外部系统",
				icon: SettingOutlined,
			},
		],
	},
	{
		label: "日志审计",
		items: [
			{
				key: "/admin/operation-logs",
				label: "操作日志",
				icon: HistoryOutlined,
			},
			{
				key: "/admin/operation-logs/analytics",
				label: "操作日志分析",
				icon: LineChartOutlined,
			},
			{ key: "/admin/logs", label: "运行日志", icon: FileTextOutlined },
			{
				key: "/admin/logs/analytics",
				label: "运行日志分析",
				icon: LineChartOutlined,
			},
		],
	},
	{
		label: "埋点分析",
		items: [
			{ key: "/admin/track/query", label: "事件查询", icon: BarChartOutlined },
			{
				key: "/admin/track/analytics",
				label: "事件分析",
				icon: LineChartOutlined,
			},
			{ key: "/admin/track/event-meta", label: "元事件", icon: TableOutlined },
			{
				key: "/admin/track/property-meta",
				label: "元属性",
				icon: StockOutlined,
			},
		],
	},
	{
		label: "测试页",
		defaultCollapsed: true,
		items: [
			{
				key: "/admin/demo/editor",
				label: "编辑器演示",
				icon: ExperimentOutlined,
			},
			{ key: "/admin/demo/ai", label: "AI 测试", icon: RobotOutlined },
			{
				key: "/admin/demo/ai-chat",
				label: "AI 对话调试台",
				icon: RobotOutlined,
			},
			{
				key: "/admin/demo/ai-rich-editor",
				label: "AI 富编辑器演示",
				icon: ExperimentOutlined,
			},
			{
				key: "/admin/demo/pro-table",
				label: "ProTable 演示",
				icon: TableOutlined,
			},
			{
				key: "/admin/demo/upload",
				label: "上传组件演示",
				icon: CloudUploadOutlined,
			},
			{
				key: "/admin/demo/error-handling",
				label: "SFn 错误处理示例",
				icon: ExclamationCircleOutlined,
			},
			{
				key: "/admin/demo/external-call",
				label: "外部调用观测调试台",
				icon: ExperimentOutlined,
			},
		],
	},
];
