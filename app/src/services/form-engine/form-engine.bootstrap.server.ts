/**
 * 表单引擎的宿主接线：把本模块的启动步骤与定时任务组登记到基座扩展点
 *
 * 基座的 `bootstrap.ts` 不认识表单引擎，只按顺序执行已登记的步骤与任务组；
 * 因此这里集中承担三件事——预置数据播种、认证域钩子接线、定时任务分组。
 */
import { registerBootstrapStep } from "#/bootstrap.extensions";
import { setClientDeptHooks } from "#/services/client-dept/client-dept.server";
import { setClientRoleHooks } from "#/services/client-role/client-role.server";
import { setClientUserHooks } from "#/services/client-user/client-user.server";
import { registerTaskGroup } from "#/services/tasks/tasks.server";
import { logger } from "#/shared-services/logger";
import { registerTask } from "#/shared-services/scheduler";
import { ensureFormPresets } from "./form-engine.presets.server";
import {
	fillPendingAiFields,
	nudgeDueTodos,
	refreshReportSnapshots,
	runScheduledFormAutomations,
} from "./form-engine.tasks.server";
import {
	clearFormDataScopeCache,
	removeDeptFromDataScopes,
	removeRolePermissions,
} from "./form-permission.server";

/**
 * 数据权限缓存失效：钩子是同步签名，异步清理 fire-and-forget（失败只记 warn）
 *
 * 失效的含义是「下次读取重算」，失败不影响本次写入。
 */
function invalidateFormScope(): void {
	void clearFormDataScopeCache().catch((err) => {
		logger.warn({ err }, "表单数据权限缓存失效失败");
	});
}

/**
 * 认证域 → 表单数据权限接线
 *
 * 认证域本身不依赖表单引擎（钩子由基座提供、默认空实现），接线只在业务侧完成，
 * 避免基座反向依赖业务模块。
 */
function wireClientAuthHooks(): void {
	setClientRoleHooks({
		onRoleDataScopeChanged: invalidateFormScope,
		onRoleDeleted: removeRolePermissions,
	});
	setClientDeptHooks({
		onDeptTreeChanged: invalidateFormScope,
		onDeptRemoved: removeDeptFromDataScopes,
	});
	setClientUserHooks({ onUserAccessChanged: invalidateFormScope });
}

/** 登记表单引擎的定时任务（待办催办 / AI 填充 / 报表快照 / 定时自动化） */
function registerFormEngineTasks(): void {
	registerTaskGroup("表单引擎", () => {
		// 每小时 30 分催办到期未完成的待办
		registerTask({
			name: "待办到期催办",
			cronExpression: "30 * * * *",
			handler: async () => {
				await nudgeDueTodos();
			},
		});

		// 每 2 分钟填充 AI 字段（提交时打标记，异步生成不阻塞提交）
		registerTask({
			name: "AI 字段填充",
			cronExpression: "*/2 * * * *",
			handler: async () => {
				await fillPendingAiFields();
			},
		});

		// 每日 03:10 物化报表快照（仪表盘默认读快照）
		registerTask({
			name: "报表快照物化",
			cronExpression: "10 3 * * *",
			handler: async () => {
				await refreshReportSnapshots();
			},
		});

		// 每小时 45 分执行定时触发的自动化
		registerTask({
			name: "定时自动化",
			cronExpression: "45 * * * *",
			handler: async () => {
				await runScheduledFormAutomations();
			},
		});
	});
}

/** 登记表单引擎的启动步骤与任务组（幂等，重复调用无副作用） */
export function registerFormEngineBootstrap(): void {
	wireClientAuthHooks();
	registerFormEngineTasks();
	registerBootstrapStep({
		name: "表单引擎预置数据",
		setup: async () => {
			await ensureFormPresets();
		},
	});
}
