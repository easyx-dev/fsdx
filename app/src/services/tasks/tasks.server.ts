/**
 * 定时任务注册：在服务启动时调用
 */

import {
	EXTERNAL_RETENTION_DAYS,
	EXTERNAL_RETRY_BATCH_LIMIT,
} from "#/constants/external-call";
import { cleanExpiredCaptchaCodes } from "#/services/captcha/captcha.server";
import { cleanExpiredFiles } from "#/services/file/file.server";
import { cleanExpiredLogs } from "#/services/logs/logs-cleanup.server";
import { PUSH_DELIVERY } from "#/services/push/push.constants";
import { retryDueDeliveries } from "#/services/push/push.server";
import { cleanupDeliveries } from "#/services/push/push-dispatch.server";
import {
	cleanupSystemMetrics,
	sampleSystemMetric,
} from "#/services/system-metric/system-metric.server";
import {
	cleanupExternalCalls,
	retryDueExternalCalls,
} from "#/shared-services/external-observability";
import { logger } from "#/shared-services/logger";
import { registerTask } from "#/shared-services/scheduler";

/** 系统监控采样保留天数 */
const SYSTEM_METRIC_RETENTION_DAYS = 7;

/** 业务任务组：基座只负责统一注册，任务内容由宿主模块自行定义 */
const taskGroups: Array<{ name: string; register: () => void }> = [];

/** 注册一组业务任务（在同名任务组重复注册时忽略） */
export function registerTaskGroup(name: string, register: () => void): void {
	if (taskGroups.some((group) => group.name === name)) return;
	taskGroups.push({ name, register });
}

export function registerAllTasks(): void {
	// 业务任务组先注册底层清理类任务之外的能力，顺序不影响 cron 语义
	for (const group of taskGroups) {
		try {
			group.register();
		} catch (err) {
			logger.error({ err, group: group.name }, "业务定时任务注册失败");
		}
	}

	// 每分钟采集一次系统运行指标（启动即采一条，保证监控页有初始数据）
	registerTask({
		name: "系统监控指标采样",
		cronExpression: "* * * * *",
		runOnInit: true,
		handler: async () => {
			await sampleSystemMetric();
		},
	});

	// 每小时清理过期临时文件
	registerTask({
		name: "清理过期临时文件",
		cronExpression: "0 * * * *",
		handler: async () => {
			const count = await cleanExpiredFiles();
			if (count > 0) {
				logger.info({ count }, "已清理过期临时文件");
			}
		},
	});

	// 每小时清理过期验证码：图片验证码是公开接口且每次调用都落库，不清理则表只增不减
	registerTask({
		name: "清理过期验证码",
		cronExpression: "15 * * * *",
		handler: async () => {
			const count = await cleanExpiredCaptchaCodes();
			if (count > 0) {
				logger.info({ count }, "已清理过期验证码");
			}
		},
	});

	// 每天凌晨 3 点清理 30 天前的日志文件
	registerTask({
		name: "清理过期日志文件",
		cronExpression: "0 3 * * *",
		handler: async () => {
			const count = await cleanExpiredLogs();
			if (count > 0) {
				logger.info({ count }, "已清理过期日志文件");
			}
		},
	});

	// 每天凌晨 4 点清理超过保留期的系统监控数据
	registerTask({
		name: "清理过期系统监控数据",
		cronExpression: "0 4 * * *",
		handler: async () => {
			const count = cleanupSystemMetrics(SYSTEM_METRIC_RETENTION_DAYS);
			if (count > 0) {
				logger.info({ count }, "已清理过期系统监控数据");
			}
		},
	});

	// 每 2 分钟重试到期的推送投递（指数退避后的下一条到期待重试记录）
	registerTask({
		name: "重试到期推送投递",
		cronExpression: "*/2 * * * *",
		handler: async () => {
			const result = await retryDueDeliveries(PUSH_DELIVERY.RETRY_BATCH_LIMIT);
			if (result.processed > 0) {
				logger.debug(result, "推送投递重试完成");
			}
		},
	});

	// 每 2 分钟重试到期的外部调用（先回收执行中断的租约，再按退避队列重放）
	registerTask({
		name: "重试到期外部调用",
		cronExpression: "*/2 * * * *",
		handler: async () => {
			const result = await retryDueExternalCalls(EXTERNAL_RETRY_BATCH_LIMIT);
			if (result.processed > 0) {
				logger.debug(result, "外部调用重试完成");
			}
		},
	});

	// 每天凌晨 4:45 清理保留期外的调用记录与链路（尝试记录随调用级联删除）
	registerTask({
		name: "清理过期外部调用记录",
		cronExpression: "45 4 * * *",
		handler: async () => {
			const result = await cleanupExternalCalls();
			if (result.calls > 0 || result.traces > 0) {
				logger.info(
					{ ...result, retentionDays: EXTERNAL_RETENTION_DAYS },
					"已清理过期外部调用记录",
				);
			}
		},
	});

	// 每天凌晨 4:30 清理保留期外的终态推送投递记录
	registerTask({
		name: "清理过期推送投递记录",
		cronExpression: "30 4 * * *",
		handler: async () => {
			const count = await cleanupDeliveries();
			if (count > 0) {
				logger.info({ count }, "已清理过期推送投递记录");
			}
		},
	});
}
