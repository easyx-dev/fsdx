/** @vitest-environment jsdom */
/**
 * 用户标识单元格测试：有资料显示用户名、无资料回退短 id、无 id 显示占位、悬停展示资料
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import dayjs from "dayjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 复制能力依赖浏览器 API，jsdom 下直接替身掉
vi.mock("@fsdx/lib/clipboard", () => ({
	copyToClipboard: vi.fn().mockResolvedValue(true),
}));

// 字典控件依赖 store 的 SFn 加载入口，本用例只关心状态标签文本
vi.mock("#/client/sfns/dict.functions", () => ({
	getAllDictOptionsSFn: vi.fn(),
}));

class ResizeObserverStub {
	observe() {}
	unobserve() {}
	disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as never;

import { useAdminDictStore } from "#/client/components/admin/stores/admin-dict-store";
import { UserRefCell } from "#/client/components/admin/UserRefCell";
import type { ClientUserBrief } from "#/services/client-user/client-user.server";

const brief: ClientUserBrief = {
	id: "11111111-2222-3333-4444-555555555555",
	username: "alice",
	email: "alice@test.com",
	status: "active",
	isDeleted: false,
	createdAt: new Date("2026-01-01T00:00:00Z"),
	lastLoginAt: new Date("2026-02-01T00:00:00Z"),
};

beforeEach(() => {
	useAdminDictStore.setState({
		dicts: { user_status: [{ label: "正常", value: "active" }] },
	});
});

afterEach(cleanup);

describe("UserRefCell", () => {
	it("有资料时显示用户名", () => {
		render(<UserRefCell userId={brief.id} user={brief} />);
		expect(screen.getByText("alice")).toBeTruthy();
	});

	it("无资料时回退短 id（保留可辨识前缀）", () => {
		render(<UserRefCell userId={brief.id} />);
		expect(screen.getByText("11111111…")).toBeTruthy();
	});

	it("无 id 时显示占位文案", () => {
		render(<UserRefCell userId={null} emptyText="匿名" />);
		expect(screen.getByText("匿名")).toBeTruthy();
	});

	it("悬停展示资料：邮箱、状态标签、注册时间与完整 id", async () => {
		render(<UserRefCell userId={brief.id} user={brief} />);

		fireEvent.mouseEnter(screen.getByText("alice"));

		expect(await screen.findByText("alice@test.com")).toBeTruthy();
		expect(screen.getByText("正常")).toBeTruthy();
		// 时间按本地时区格式化，用同一口径生成期望值而非硬编码
		expect(
			screen.getByText(dayjs(brief.createdAt).format("YYYY-MM-DD HH:mm")),
		).toBeTruthy();
		expect(screen.getByText(brief.id)).toBeTruthy();
	});

	it("无资料时悬停展示完整 id 供核对", async () => {
		render(<UserRefCell userId={brief.id} />);

		fireEvent.mouseEnter(screen.getByText("11111111…"));

		expect(await screen.findByText(brief.id)).toBeTruthy();
	});

	it("已注销用户标注注销且无最近登录时显示占位", async () => {
		const deleted: ClientUserBrief = {
			...brief,
			isDeleted: true,
			lastLoginAt: null,
			email: null,
		};
		render(<UserRefCell userId={deleted.id} user={deleted} />);

		fireEvent.mouseEnter(screen.getByText("alice"));

		expect(await screen.findByText("（已注销）")).toBeTruthy();
		expect(screen.getAllByText("—").length).toBeGreaterThan(0);
	});
});
