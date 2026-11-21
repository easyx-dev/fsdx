/**
 * 埋点上报入口测试：Click / Interact 的事件名与属性组装
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockTrack } = vi.hoisted(() => ({ mockTrack: vi.fn() }));
vi.mock("#/services/track/track", () => ({ track: mockTrack }));

import { trackClick, trackInteract } from "#/services/track/track.taxonomy";

beforeEach(() => {
	vi.clearAllMocks();
});

describe("trackClick", () => {
	it("上报 Click 并带上目标与来源", () => {
		trackClick({ target: "nav_link", source: "header" });

		expect(mockTrack).toHaveBeenCalledWith("Click", {
			target: "nav_link",
			source: "header",
		});
	});

	it("有 label 时带上细分标识", () => {
		trackClick({ target: "nav_link", source: "mobile_menu", label: "新闻" });

		expect(mockTrack).toHaveBeenCalledWith("Click", {
			target: "nav_link",
			source: "mobile_menu",
			label: "新闻",
		});
	});

	it("label 为空串或 null 时不写该属性（不留空值占位）", () => {
		trackClick({ target: "nav_link", source: "header", label: "" });
		expect(mockTrack).toHaveBeenCalledWith("Click", {
			target: "nav_link",
			source: "header",
		});

		vi.clearAllMocks();
		trackClick({ target: "nav_link", source: "header", label: null });
		expect(mockTrack).toHaveBeenCalledWith("Click", {
			target: "nav_link",
			source: "header",
		});
	});
});

describe("trackInteract", () => {
	it("上报 Interact 并带上结果", () => {
		trackInteract({
			target: "message_center",
			source: "header",
			result: "success",
		});

		expect(mockTrack).toHaveBeenCalledWith("Interact", {
			target: "message_center",
			source: "header",
			result: "success",
		});
	});

	it("失败结果同样上报（互动成败都要能统计）", () => {
		trackInteract({
			target: "message_read",
			source: "page",
			result: "failed",
		});

		expect(mockTrack).toHaveBeenCalledWith("Interact", {
			target: "message_read",
			source: "page",
			result: "failed",
		});
	});
});
