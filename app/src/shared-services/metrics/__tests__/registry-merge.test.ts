/**
 * 指标注册表合并测试：模拟「长驻进程热更新后全局注册表缺新指标」
 *
 * 该场景曾在 dev 环境真实发生：旧代码建的全局对象没有新增指标，
 * 埋点处一句 `.inc()` / `.set()` 就抛进业务路径，导致定时任务每两分钟报错一次、
 * 链路汇总写不进去而永久停在 running。
 */
import { describe, expect, it } from "vitest";

/** 旧版注册表：只有一个早期指标（形态与真实指标一致，具备 inc / render） */
const legacyMetric = {
	hits: 0,
	inc(): void {
		this.hits += 1;
	},
	render(): string {
		return '# HELP http_requests_total"\nhttp_requests_total 0';
	},
};

// 必须在导入被测模块之前就位：注册表在模块加载期即被读取
(
	globalThis as typeof globalThis & Record<string, unknown>
).__APP_METRICS_REGISTRY__ = { httpRequestsTotal: legacyMetric };

const metrics = await import("#/shared-services/metrics");

describe("指标注册表合并", () => {
	it("保留既有实例（指标连续性）", () => {
		expect(metrics.httpRequestsTotal).toBe(legacyMetric);
	});

	it("补齐新版代码新增的指标，不再出现 undefined", () => {
		const expected = [
			"externalCallsTotal",
			"externalCallDurationSeconds",
			"externalCallAttemptsTotal",
			"externalCallFailuresTotal",
			"externalCallRetryQueueDepth",
			"externalTracesTotal",
			"externalCallWriteFailuresTotal",
			"pushDeliveryTotal",
			"notifyOpsTotal",
		];
		for (const name of expected) {
			expect(metrics[name as keyof typeof metrics], name).toBeDefined();
		}
	});

	it("补齐后的指标可正常埋点并渲染", () => {
		expect(() => {
			metrics.externalCallsTotal.inc({
				system: "s",
				operation: "o",
				outcome: "success",
			});
			metrics.externalCallRetryQueueDepth.set(3);
			metrics.externalTracesTotal.inc({ source: "demo", status: "success" });
		}).not.toThrow();
		expect(metrics.renderMetrics()).toContain("external_calls_total");
	});
});
