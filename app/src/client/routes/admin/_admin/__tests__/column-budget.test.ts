/**
 * 列宽预算守门：可导入的列工厂必须满足
 * 「每列定宽（弹性列除外）+ 恰好一列弹性 + 合计不超该表预算」
 *
 * 新增列表页时把列工厂登记到 CASES，规则即随 CI 覆盖；页面内联的列定义
 * 由 ProTable 的开发期告警兜底（见 table-budget）。
 */
import { applyColumnBudget } from "@fsdx/ui-spa/table";
import { describe, expect, it } from "vitest";
import {
	splitPanelBudget,
	TABLE_BUDGET,
} from "#/client/components/admin/table-budget";
import { adminRoleColumns } from "#/client/routes/admin/_admin/admin-roles/-mods/adminRoleColumns";
import { deptMemberColumns } from "#/client/routes/admin/_admin/client-depts/-mods/deptMemberColumns";
import { orgColumns } from "#/client/routes/admin/_admin/client-orgs/-mods/orgColumns";
import { clientRoleColumns } from "#/client/routes/admin/_admin/client-roles/-mods/clientRoleColumns";
import { configColumns } from "#/client/routes/admin/_admin/config/-mods/configColumns";
import { dictItemColumns } from "#/client/routes/admin/_admin/dicts/-mods/dictColumns";
import {
	externalCallColumns,
	externalTargetColumns,
	externalTraceColumns,
} from "#/client/routes/admin/_admin/external-calls/-mods/external-call.columns";
import { fileExplorerColumns } from "#/client/routes/admin/_admin/file-explorer/-mods/fileExplorerColumns";
import { createFilesColumns } from "#/client/routes/admin/_admin/files/-mods/filesColumns";
import { messageInboxColumns } from "#/client/routes/admin/_admin/messages/-mods/messageInboxColumns";
import { messageManageColumns } from "#/client/routes/admin/_admin/messages/-mods/messageManageColumns";
import { newsColumns } from "#/client/routes/admin/_admin/news/-mods/newsColumns";
import {
	channelColumns,
	deliveryColumns,
	policyColumns,
	templateColumns,
} from "#/client/routes/admin/_admin/push/-mods/push.columns";
import { adminUserColumns } from "#/client/routes/admin/_admin/users/admins/-mods/adminUserColumns";
import { clientUserColumns } from "#/client/routes/admin/_admin/users/clients/-mods/clientUserColumns";

/**
 * 列工厂选项桩：任意层级属性都返回新的可调用桩
 * 工厂只读取选项拼装列定义、不执行回调，故桩只需「可无痛读任意属性」即可
 */
function stubOptions<T>(): T {
	const stub = () => undefined;
	return new Proxy(stub, {
		get: () => stubOptions(),
		apply: () => undefined,
	}) as T;
}

/**
 * 待守门的列工厂
 *
 * `budget` 为该表在参考视口下的可用宽度；显式允许横向滚动的表（如客户端用户全列摊平）
 * 传 `budget: null` 关闭上限校验，并把实算宽登记在 `registeredWidth`——改列宽必须同步改这里。
 */
const CASES: {
	name: string;
	budget: number | null;
	/** 例外表的登记实算宽（与 `budget: null` 配套） */
	registeredWidth?: number;
	create: () => unknown;
}[] = [
	{
		name: "管理员管理",
		// 补齐创建 / 更新时间列后合计 1455，略超全宽预算 1439（差 16），
		// 与「客户端用户」同一处置：显式允许横向滚动（见 AGENTS「列宽预算」例外）
		budget: null,
		registeredWidth: 1455,
		create: () => adminUserColumns(stubOptions()),
	},
	{
		name: "客户端用户",
		// 全列摊平（邮箱 / 组织 / 角色 / 邮箱验证上列）后必然超出双栏右栏实宽，
		// 按「宁可窄屏滚动，也不牺牲大屏信息完整度」显式允许横向滚动（见 AGENTS「列宽预算」例外）
		budget: null,
		registeredWidth: 1915,
		create: () => clientUserColumns(stubOptions()),
	},
	{
		name: "管理端角色",
		budget: TABLE_BUDGET.full,
		create: () => adminRoleColumns(stubOptions()),
	},
	{
		name: "客户端角色",
		budget: TABLE_BUDGET.full,
		create: () => clientRoleColumns(stubOptions()),
	},
	{
		name: "消息管理",
		budget: TABLE_BUDGET.full,
		create: () => messageManageColumns(stubOptions()),
	},
	{
		name: "消息收件箱",
		budget: TABLE_BUDGET.full,
		create: () => messageInboxColumns(stubOptions(), stubOptions()),
	},
	{
		name: "新闻管理",
		budget: TABLE_BUDGET.full,
		create: () => newsColumns(stubOptions()),
	},
	{
		name: "文件管理",
		budget: TABLE_BUDGET.full,
		create: () => createFilesColumns(stubOptions(), stubOptions()),
	},
	{
		name: "资源管理器",
		budget: TABLE_BUDGET.full,
		create: () => fileExplorerColumns(stubOptions()),
	},
	{
		name: "推送渠道",
		budget: TABLE_BUDGET.full,
		create: () => channelColumns(stubOptions()),
	},
	{
		name: "推送策略",
		budget: TABLE_BUDGET.full,
		create: () => policyColumns(stubOptions()),
	},
	{
		name: "推送模板",
		budget: TABLE_BUDGET.full,
		create: () => templateColumns(stubOptions()),
	},
	{
		name: "投递记录",
		budget: TABLE_BUDGET.full,
		create: () => deliveryColumns(stubOptions()),
	},
	{
		name: "外部调用",
		budget: TABLE_BUDGET.full,
		create: () => externalCallColumns(stubOptions()),
	},
	{
		name: "调用链",
		budget: TABLE_BUDGET.full,
		create: () => externalTraceColumns(stubOptions()),
	},
	{
		name: "外部系统",
		budget: TABLE_BUDGET.full,
		create: () => externalTargetColumns(stubOptions()),
	},
	{
		name: "系统配置",
		// 双栏右栏：全宽 − 左栏 180 − 栏间距
		budget: splitPanelBudget(180),
		create: () => configColumns(stubOptions()),
	},
	{
		name: "客户端组织",
		budget: TABLE_BUDGET.full,
		create: () => orgColumns(stubOptions()),
	},
	{
		name: "部门成员",
		// 双栏右栏：全宽 − 左栏 200 − 栏间距
		budget: splitPanelBudget(200),
		create: () => deptMemberColumns(stubOptions()),
	},
	{
		name: "字典条目",
		// 双栏右栏：全宽 − 左栏 200 − 栏间距
		budget: splitPanelBudget(200),
		create: () => dictItemColumns(stubOptions()),
	},
];

describe("管理端列表页列宽预算", () => {
	it.each(CASES)(
		"$name：每列定宽、弹性列唯一、宽度符合预算或登记实算宽",
		({ budget, registeredWidth, create }) => {
			const { columns, scrollX, warnings } = applyColumnBudget(
				create() as never,
				{ budget },
			);

			expect(warnings).toEqual([]);
			expect(scrollX).toBeGreaterThan(0);
			expect(columns.length).toBeGreaterThan(0);
			if (registeredWidth === undefined) {
				expect(scrollX).toBeLessThanOrEqual(budget as number);
				return;
			}
			// 例外表（显式允许横向滚动）不设上限，但实算宽必须与登记值一致
			expect(scrollX).toBe(registeredWidth);
		},
	);
});
