/**
 * 人员类函数：从函数上下文读取当前用户/部门/组织与汇报关系
 *
 * 只返回不透明 refId（与引用字段模型一致），显示标签由渲染层经引用源适配器解析。
 * 缺上下文时返回 null 而非报错——同一张表单可能被无登录态的预览/导入场景渲染。
 */

import type { FunctionDef } from "../registry";
import { toText } from "../value";
import { fixed, ranged } from "./shared";

export const PERSON_FUNCTIONS: readonly FunctionDef[] = [
	fixed(
		"CURRENT_USER",
		"person",
		0,
		(_args, ctx) => ctx.person?.userId ?? null,
	),
	fixed(
		"CURRENT_DEPT",
		"person",
		0,
		(_args, ctx) => ctx.person?.deptId ?? null,
	),
	fixed("CURRENT_ORG", "person", 0, (_args, ctx) => ctx.person?.orgId ?? null),
	fixed("MY_LEADER", "person", 0, (_args, ctx) => ctx.person?.leaderId ?? null),
	// DEPT_LEADER(deptId?)：缺省取当前用户主部门的负责人
	ranged("DEPT_LEADER", "person", 0, 1, (args, ctx) => {
		const leaders = ctx.person?.departmentLeaders;
		if (!leaders) return null;
		const deptId = args.length > 0 ? toText(args[0]) : ctx.person?.deptId;
		if (!deptId) return null;
		return leaders[deptId] ?? null;
	}),
];
