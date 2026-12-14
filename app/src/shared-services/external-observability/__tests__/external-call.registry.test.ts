/**
 * 跨 bundle 观测注册表测试：进程内唯一实例、字段补齐、热更新兼容
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

/** globalThis 上的注册表键（与实现约定一致） */
const REGISTRY_KEY = "__APP_EXTERNAL_OBSERVABILITY__";

/** 以全新模块实例加载（模拟另一条 bundle 首次访问注册表） */
async function loadRegistryModule() {
	vi.resetModules();
	return import(
		"#/shared-services/external-observability/external-call.registry"
	);
}

beforeEach(() => {
	// 清掉进程内注册表，避免用例间串状态（其他用例也在共用这一份）
	delete (globalThis as Record<string, unknown>)[REGISTRY_KEY];
	vi.resetModules();
});

describe("getObservabilityRegistry", () => {
	it("返回带重放器表与告警钩子的注册表", async () => {
		const { getObservabilityRegistry } = await loadRegistryModule();

		const registry = getObservabilityRegistry();

		expect(registry.replayHandlers).toBeInstanceOf(Map);
		expect(registry.hooks).toEqual({});
	});

	it("同一模块实例内多次调用返回同一实例", async () => {
		const { getObservabilityRegistry } = await loadRegistryModule();

		expect(getObservabilityRegistry()).toBe(getObservabilityRegistry());
	});

	it("模块重载后仍共享 globalThis 上的注册表内容（模拟另一条 bundle）", async () => {
		const first = (await loadRegistryModule()).getObservabilityRegistry();
		first.replayHandlers.set("demo", async () => {});

		const second = (await loadRegistryModule()).getObservabilityRegistry();

		// 重载时新建外层对象并补缺字段，但重放器表按引用沿用同一份
		expect(second.replayHandlers).toBe(first.replayHandlers);
		expect(second.replayHandlers.has("demo")).toBe(true);
	});

	it("保留已存在的实例并把缺失字段补上（热更新后不出现 undefined）", async () => {
		// 模拟旧版本 bundle 只写了部分字段
		const legacyHandlers = new Map([["legacy", async () => {}]]);
		(globalThis as Record<string, unknown>)[REGISTRY_KEY] = {
			replayHandlers: legacyHandlers,
		};

		const registry = (await loadRegistryModule()).getObservabilityRegistry();

		// 内容沿用已存在的注册表，缺的 hooks 由默认值补上（不能是 undefined）
		expect(registry.replayHandlers).toBe(legacyHandlers);
		expect(registry.replayHandlers.has("legacy")).toBe(true);
		expect(registry.hooks).toEqual({});
	});

	it("注册表写入 globalThis（跨 bundle 一致性的基础）", async () => {
		const { getObservabilityRegistry } = await loadRegistryModule();

		const registry = getObservabilityRegistry();

		expect((globalThis as Record<string, unknown>)[REGISTRY_KEY]).toBe(
			registry,
		);
	});
});
