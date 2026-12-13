/**
 * 客户端权限码常量定义
 * 格式 {模块}:{操作}，分组由 code 前缀自动推导
 *
 * 客户端用户默认只使用业务功能（填写/我的数据/待办/报表，登录即可）；
 * 表单设计与配置属管理能力，需管理员在「客户端角色」中显式授权。
 */
import { matchPermission } from "@fsdx/lib/match-permission";

/**
 * 创建权限码常量
 * 返回值即权限的完整定义对象，直接作为 clientPermGuard / hasClientPermission 的入参
 */
function definePermission<C extends string, N extends string, D extends string>(
	code: C,
	name: N,
	desc: D,
) {
	const group = code.split(":")[0];
	return { code, name, desc, group } as const;
}

export const CLIENT_PERMISSIONS = {
	FORM_ENGINE_MANAGE: definePermission(
		"form-engine:manage",
		"表单管理",
		"允许新建/编辑/删除表单定义、进入设计器、版本回退与打印模板配置",
	),
	FORM_ENGINE_AI: definePermission(
		"form-engine:ai",
		"AI 创作表单",
		"允许使用 AI 生成与增量修改表单定义（候选需人工确认后才落库）",
	),
	FORM_ENGINE_PERMISSION: definePermission(
		"form-engine:permission",
		"配置表单权限",
		"允许配置字段级权限与数据权限（行级）",
	),
	FORM_ENGINE_AUTOMATION: definePermission(
		"form-engine:automation",
		"配置表单自动化",
		"允许配置触发器与动作（通知 / webhook / 更新记录 / 指派）",
	),
	FORM_ENGINE_IMPORT: definePermission(
		"form-engine:import",
		"导入表单数据",
		"允许通过 CSV / XLSX 批量导入历史数据",
	),
	FORM_ENGINE_DATA: definePermission(
		"form-engine:data",
		"表单数据管理",
		"允许查看、代填、导出、统计与打印表单数据（仍受数据范围约束）",
	),
	APPROVAL_MANAGE: definePermission(
		"approval:manage",
		"审批流程管理",
		"允许新建/编辑/发布审批流程模板、配置主体绑定与解析预览",
	),
	APPROVAL_AI: definePermission(
		"approval:ai",
		"AI 生成审批流程",
		"允许用 AI 生成与增量修改审批流程（候选需人工确认后才落库）",
	),
	APPROVAL_ADMIN: definePermission(
		"approval:admin",
		"审批实例管理",
		"允许查看全部审批实例、转交/加签与强制终止在途单据",
	),
};

/** 权限码对象字面量派生类型；空集合时为 never */
type ClientPermissionDefs =
	(typeof CLIENT_PERMISSIONS)[keyof typeof CLIENT_PERMISSIONS];

/**
 * 客户端权限完整定义对象类型
 * 空集合（当前状态）下退化为 definePermission 的通用返回类型，避免 never 导致守卫无法调用；
 * 填入权限码后自动收窄为字面量联合，clientPermGuard / hasClientPermission 恢复字面量校验
 */
export type ClientPermissionDef = [ClientPermissionDefs] extends [never]
	? ReturnType<typeof definePermission>
	: ClientPermissionDefs;

/** 权限码字符串类型 */
export type ClientPermissionCode = ClientPermissionDef["code"];

/** 权限定义列表：空集合时 Object.values 推出 unknown[]，统一按权限定义对象收口 */
const clientPermissionDefs = Object.values(
	CLIENT_PERMISSIONS,
) as ClientPermissionDef[];

/** 所有客户端权限码的元数据映射 */
export const CLIENT_PERMISSION_META: Record<string, ClientPermissionDef> =
	Object.fromEntries(clientPermissionDefs.map((d) => [d.code, d]));

/** 按分组归类的客户端权限列表 */
export const CLIENT_PERMISSIONS_BY_GROUP: Record<
	string,
	ClientPermissionDef[]
> = clientPermissionDefs.reduce<Record<string, ClientPermissionDef[]>>(
	(acc, d) => {
		const list = acc[d.group] ?? [];
		list.push(d);
		acc[d.group] = list;
		return acc;
	},
	{},
);

/**
 * 检查客户端角色是否拥有指定权限
 */
export function hasClientPermission(
	rolePermissions: string[],
	required: ClientPermissionDef,
): boolean {
	return matchPermission(rolePermissions, required.code);
}
