/**
 * 审批的宿主接线：把审批的启动步骤与定时任务组登记到基座扩展点
 *
 * 审批是业务模块，推送场景、主体适配器都由审批自己登记；基座只按注册顺序执行。
 */
import { registerBootstrapStep } from "#/bootstrap.extensions";
import { retryPendingApprovalStarts } from "#/services/form-engine/form-hooks.server";
import { ensurePushPolicyPresets } from "#/services/push/push-config.server";
import { registerTaskGroup } from "#/services/tasks/tasks.server";
import { registerTask } from "#/shared-services/scheduler";
import { registerApprovalSubjectAdapters } from "./adapters/index.server";
import { APPROVAL_PUSH_POLICY_PRESETS } from "./approval.presets.server";
import { maintainApprovals } from "./approval.tasks.server";

/** 登记审批的定时任务（超时决议 / 催办 / 终态回写补偿 + 提交后审批启动补偿） */
function registerApprovalTasks(): void {
	registerTaskGroup("审批", () => {
		// 每 5 分钟维护审批：超时自动决议、到期催办、终态回写补偿
		registerTask({
			name: "审批超时与催办",
			cronExpression: "*/5 * * * *",
			handler: async () => {
				await maintainApprovals();
				// 提交成功但审批未启动的补偿：配置修好后自动补上
				await retryPendingApprovalStarts();
			},
		});
	});
}

/** 登记审批的启动步骤与任务组（幂等，重复调用无副作用） */
export function registerApprovalBootstrap(): void {
	registerApprovalTasks();
	registerBootstrapStep({
		name: "审批预置与主体适配器",
		// 推送策略依赖渠道已播种（基座预置渠道在扩展步骤之前完成），故在此登记场景阶梯
		setup: async () => {
			await ensurePushPolicyPresets(APPROVAL_PUSH_POLICY_PRESETS);
			registerApprovalSubjectAdapters();
		},
	});
}
