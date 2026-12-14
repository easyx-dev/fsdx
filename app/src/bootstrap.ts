/**
 * 服务启动初始化：环境变量加载、错误处理、预置数据、定时任务、优雅关闭
 */

import { listBootstrapSteps } from "#/bootstrap.extensions";
import { runMigrations } from "#/db/migrate";
import { registerDemoReplayHandler } from "#/services/external-call/external-call-demo.server";
import { notifyOps } from "#/services/notify/notify-ops.server";
import { PUSH_DELIVERY } from "#/services/push/push.constants";
import { resendDelivery, setPushHooks } from "#/services/push/push.server";
import {
	checkPushHealth,
	ensurePushPresets,
} from "#/services/push/push-config.server";
import { registerAllTasks } from "#/services/tasks/tasks.server";
import {
	ensurePresetEvents,
	ensurePresetProperties,
	flushTrackEvents,
	loadTrackMetaCache,
} from "#/services/track/track.server";
import { disposeCacheStorage } from "#/shared-services/cache";
import { ensurePresetConfigs } from "#/shared-services/config/config.server";
import {
	ensurePresetDicts,
	ensureSeedDicts,
	loadDictCache,
} from "#/shared-services/dict/dict.server";
import {
	ensureExternalTargetPresets,
	registerReplayHandler,
	setExternalCallHooks,
	shutdownExternalCallWriter,
} from "#/shared-services/external-observability";
import { ensurePresetTranslations } from "#/shared-services/i18n/i18n.seed";
import { logger } from "#/shared-services/logger";
import { flushOperationLogs } from "#/shared-services/operation-log/operation-log.server";
import { setTaskErrorHandler } from "#/shared-services/scheduler";

/** 优雅关闭超时时间（毫秒），防止缓冲刷入挂起导致进程无法退出 */
const GRACEFUL_SHUTDOWN_TIMEOUT = 10_000;

/**
 * 必填环境变量断言：缺失即启动失败
 *
 * `JWT_SECRET` 缺失时签发抛错、校验恒为 null，症状是「所有人登录失败 / 401」而不是明确报错，
 * 排查成本高；在启动期拦截，让漏配在部署阶段就暴露。
 */
function assertRequiredEnv() {
	if (!process.env.JWT_SECRET) {
		throw new Error("环境变量 JWT_SECRET 未配置，无法签发与校验 JWT Token");
	}
}

/**
 * 推送渠道重放器：把观测层的重试转发到既有投递重发
 * 投递记录是幂等单元（重发会把状态复位后立即再投），因此观测层无需重复实现
 */
async function replayPushDelivery(ctx: { key?: string }): Promise<void> {
	if (!ctx.key) return;
	const result = await resendDelivery(ctx.key);
	if (!result.ok) {
		throw new Error(result.error ?? "推送投递重发失败");
	}
}

export async function bootstrap() {
	logger.info("服务启动初始化开始");
	assertRequiredEnv();
	// 程序化数据库迁移（fail-fast：迁移失败即应用启动失败，避免 schema 不一致静默运行，
	// 生产部署由 deploy.sh 通过健康检查捕获迁移结果）
	await runMigrations();

	// 预置数据：字典 / 业务字典 / 系统配置同步等待完成后再对外服务（请求链路依赖它们读配置与字典）
	try {
		await Promise.all([
			ensurePresetDicts(),
			ensureSeedDicts(),
			ensurePresetConfigs(),
			ensurePushPresets(),
			ensureExternalTargetPresets(),
		]);
		// 字典是可落盘命名空间（CACHE_DRIVER=fs）：启动即全量重载，覆盖可能过期的持久化数据
		await loadDictCache();
	} catch (err) {
		logger.error({ err }, "预置字典 / 业务字典播种 / 系统配置初始化失败");
	}
	// 预置翻译与埋点元数据不阻塞启动：失败仅落 error 日志，缓存待首次访问懒加载
	void ensurePresetTranslations().catch((err) => {
		logger.error({ err }, "预置翻译初始化失败");
	});

	// 事件预设 → 缓存加载有依赖链：先写 trackEventMeta/trackPropertyMeta，再加载缓存
	void Promise.all([ensurePresetEvents(), ensurePresetProperties()])
		.then(() => loadTrackMetaCache())
		.catch((err) => {
			logger.error({ err }, "预置元事件/元属性或缓存加载失败");
		});

	// 推送：失败外流运维告警（运维策略自身失败不再递归告警，见 docs/push-system.md）
	setPushHooks({
		onDeliveryDead: (info) => {
			void notifyOps({
				eventKey: PUSH_DELIVERY.CHANNEL_FAILED_EVENT,
				title: "推送渠道投递失败",
				content: `渠道：${info.channelCode}（${info.channelType}）\n场景：${info.scene}\n归因：${info.errorKind ?? "unknown"}\n错误：${info.error ?? "—"}`,
			});
		},
		onSceneExhausted: (info) => {
			void notifyOps({
				eventKey: `${PUSH_DELIVERY.SCENE_EXHAUSTED_EVENT_PREFIX}:${info.scene}`,
				title: "推送场景全部渠道失败",
				content: `场景：${info.scene}\n接收人：${info.recipient}\n该接收人在整条渠道阶梯上都未投递成功`,
			});
		},
	});

	// 外部调用观测：转终态时外流运维告警（档案上可关闭；push / demo 预置档案已关闭，避免与自身告警重复）
	setExternalCallHooks({
		onCallDead: (info) => {
			void notifyOps({
				eventKey: `external-call.dead:${info.system}`,
				title: "外部调用失败已终结",
				content: `系统：${info.system}\n操作：${info.operation}\n归因：${info.errorKind ?? "unknown"}\n尝试：${info.attemptCount} 次\n错误：${info.error ?? "—"}`,
			});
		},
	});

	// 重放器注册：把「观测层的重试」接回业务动作，重试因此可复用各模块的幂等语义
	// push 的重试 = 重新执行一次投递（投递记录本身保证幂等与状态流转）
	registerReplayHandler("push.email", replayPushDelivery);
	registerReplayHandler("push.sms", replayPushDelivery);
	registerReplayHandler("push.dingtalk", replayPushDelivery);
	registerReplayHandler("push.wecom", replayPushDelivery);
	registerReplayHandler("push.feishu", replayPushDelivery);
	registerReplayHandler("push.http", replayPushDelivery);
	registerDemoReplayHandler();

	// 定时任务失败外流运维告警（scheduler 属 shared-services，不能反向引用 services，故在此接线）
	setTaskErrorHandler((info) => {
		void notifyOps({
			eventKey: "task.failed",
			title: "定时任务执行失败",
			content: `任务：${info.taskName}\n耗时：${info.durationMs}ms\n错误：${info.error}`,
		});
	});

	// 关键场景健康检查：没有可用渠道时会在用户点「获取验证码」时静默失败，必须让它显形
	void checkPushHealth().catch((err) => {
		logger.error({ err }, "推送健康检查失败");
	});

	// 宿主扩展步骤：业务模块注册的初始化（预置数据、适配器、钩子接线）在此统一执行
	for (const step of listBootstrapSteps()) {
		await step.setup();
		logger.debug({ step: step.name }, "启动扩展步骤执行完成");
	}

	// 注册定时任务
	registerAllTasks();

	// 注册优雅关闭处理器（含超时保护）
	let shuttingDown = false;
	const gracefulShutdown = async (exitCode: number) => {
		if (shuttingDown) return;
		shuttingDown = true;
		logger.info({ exitCode }, "开始优雅关闭，刷入缓冲...");
		try {
			await Promise.race([
				Promise.all([
					flushTrackEvents(),
					flushOperationLogs(),
					shutdownExternalCallWriter(),
					disposeCacheStorage(),
				]),
				new Promise<void>((_, reject) =>
					setTimeout(
						() => reject(new Error("缓冲刷入超时，强制退出")),
						GRACEFUL_SHUTDOWN_TIMEOUT,
					),
				),
			]);
			process.exit(exitCode);
		} catch (err) {
			logger.error({ err }, "缓冲刷入失败");
			process.exit(1);
		}
	};

	// 进程级异常同样走优雅关闭：直接 process.exit 会丢弃 BatchWriter 缓冲中的埋点与审计
	process.on("uncaughtException", (err, origin) => {
		logger.fatal({ err, origin }, "未捕获的异常，进程即将退出");
		void gracefulShutdown(1);
	});
	process.on("unhandledRejection", (reason) => {
		logger.fatal({ err: reason }, "未处理的 Promise 拒绝，进程即将退出");
		void gracefulShutdown(1);
	});

	// 信号触发的退出视为正常退出（exitCode 0）
	process.on("SIGTERM", () => void gracefulShutdown(0));
	process.on("SIGINT", () => void gracefulShutdown(0));
	process.on("SIGQUIT", () => void gracefulShutdown(0));
}
