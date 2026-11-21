/** @vitest-environment jsdom */
/**
 * 字典表单控件的选项来源测试
 *
 * 回归保护：`useAdminDictStore` 的 selector 里若现造兜底数组（`s.dicts[slug] ?? []`），
 * 字典 slug 不存在时每次读到新引用，React 的 `useSyncExternalStore` 快照比对会判定快照持续变化
 * → 无限重渲染，整条路由被错误边界反复兜住、页面无法操作。此处断言字典缺失时仍能正常渲染。
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// store 的加载入口依赖服务端 SFn 模块（内引 db / logger），测试只关心 selector，整体替身掉
vi.mock("#/shared-services/dict/dict.functions", () => ({
	getAllDictOptionsSFn: vi.fn(),
}));

// antd Select 的下拉层依赖 ResizeObserver，jsdom 无实现
class ResizeObserverStub {
	observe() {}
	unobserve() {}
	disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as never;

import { useAdminDictStore } from "#/components/admin/stores/admin-dict-store";
import { DictSelect } from "../DictSelect";
import { DictTag } from "../DictTag";

beforeEach(() => {
	useAdminDictStore.setState({ dicts: {}, loaded: false, loading: false });
});

afterEach(cleanup);

describe("DictTag", () => {
	it("字典 slug 不存在时渲染原始值，不触发无限重渲染", () => {
		render(<DictTag dictSlug="not_exists" value="active" />);
		expect(screen.getByText("active")).toBeTruthy();
	});

	it("字典存在时按 value 匹配展示标签", () => {
		useAdminDictStore.setState({
			dicts: { user_status: [{ label: "正常", value: "active" }] },
		});
		render(<DictTag dictSlug="user_status" value="active" />);
		expect(screen.getByText("正常")).toBeTruthy();
	});
});

describe("DictSelect", () => {
	it("字典 slug 不存在时正常渲染空列表", () => {
		render(<DictSelect dictSlug="not_exists" placeholder="全部状态" />);
		expect(screen.getByText("全部状态")).toBeTruthy();
	});

	it("字典存在时渲染选项", () => {
		useAdminDictStore.setState({
			dicts: { user_status: [{ label: "正常", value: "active" }] },
		});
		render(<DictSelect dictSlug="user_status" open placeholder="全部状态" />);
		expect(screen.getAllByText("正常").length).toBeGreaterThan(0);
	});
});
