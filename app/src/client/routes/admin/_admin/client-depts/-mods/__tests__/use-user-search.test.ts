/** @vitest-environment jsdom */
/**
 * 用户搜索 hook 测试：下拉打开补首屏、重复打开不重复请求、失败可重试、关键词防抖搜索
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UserSearchOption } from "../use-user-search";
import { useUserSearch } from "../use-user-search";

const searchUsersSFn = vi.hoisted(() => vi.fn());
vi.mock("../client-depts.functions", () => ({ searchUsersSFn }));

// 提示器注册中心与 hook 行为无关，只保留「取数成败」这一条契约
vi.mock("#/utils/sfn-error", () => ({
	sfnUnwrap: async (promise: PromiseLike<unknown>) => {
		try {
			return [await promise, null];
		} catch (error) {
			return [null, error];
		}
	},
}));

const users: UserSearchOption[] = [
	{ id: "u1", username: "alice", email: "alice@example.com", deptNames: [] },
	{ id: "u2", username: "bob", email: "bob@example.com", deptNames: [] },
];

beforeEach(() => {
	vi.clearAllMocks();
	searchUsersSFn.mockResolvedValue(users);
});

describe("useUserSearch", () => {
	it("下拉打开时补一页默认数据（不带关键词）", async () => {
		const { result } = renderHook(() => useUserSearch());

		act(() => result.current.loadInitial());

		await waitFor(() => expect(result.current.options).toHaveLength(2));
		expect(searchUsersSFn).toHaveBeenCalledTimes(1);
		expect(searchUsersSFn.mock.calls[0][0]).toEqual({
			data: { keyword: undefined, page: 1, pageSize: 20 },
		});
	});

	it("重复打开下拉不重复请求", async () => {
		const { result } = renderHook(() => useUserSearch());

		act(() => result.current.loadInitial());
		await waitFor(() => expect(result.current.options).toHaveLength(2));

		act(() => result.current.loadInitial());
		act(() => result.current.loadInitial());

		expect(searchUsersSFn).toHaveBeenCalledTimes(1);
	});

	it("首屏取数失败后再次打开会重试", async () => {
		searchUsersSFn.mockRejectedValueOnce(new Error("boom"));
		const { result } = renderHook(() => useUserSearch());

		act(() => result.current.loadInitial());
		await waitFor(() => expect(result.current.loading).toBe(false));
		expect(result.current.options).toHaveLength(0);

		act(() => result.current.loadInitial());

		await waitFor(() => expect(searchUsersSFn).toHaveBeenCalledTimes(2));
		await waitFor(() => expect(result.current.options).toHaveLength(2));
	});

	it("输入关键词按去空白后的关键词防抖搜索", async () => {
		const { result } = renderHook(() => useUserSearch());

		act(() => result.current.search("  alice  "));

		await waitFor(() => expect(searchUsersSFn).toHaveBeenCalledTimes(1), {
			timeout: 2000,
		});
		expect(searchUsersSFn.mock.calls[0][0]).toEqual({
			data: { keyword: "alice", page: 1, pageSize: 20 },
		});
		await waitFor(() => expect(result.current.options).toHaveLength(2));
	});
});
