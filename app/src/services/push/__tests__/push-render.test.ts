/**
 * 推送投递参数计算测试
 */

import { describe, expect, it } from "vitest";
import { PUSH_DELIVERY } from "#/services/push/push.constants";
import {
	backoffDelaySeconds,
	endpointRecipientLabel,
} from "#/services/push/push-render";

describe("backoffDelaySeconds", () => {
	it("首次失败后为基数 60 秒", () => {
		expect(backoffDelaySeconds(1)).toBe(PUSH_DELIVERY.RETRY_BASE_SECONDS);
	});

	it("逐次翻倍", () => {
		expect(backoffDelaySeconds(2)).toBe(120);
		expect(backoffDelaySeconds(3)).toBe(240);
		expect(backoffDelaySeconds(4)).toBe(480);
	});

	it("不超过上限", () => {
		expect(backoffDelaySeconds(10)).toBe(PUSH_DELIVERY.RETRY_MAX_SECONDS);
		expect(backoffDelaySeconds(0)).toBe(PUSH_DELIVERY.RETRY_BASE_SECONDS);
	});
});

describe("endpointRecipientLabel", () => {
	it("端点接收人不落 URL，只记渠道标识", () => {
		expect(endpointRecipientLabel("default-wecom")).toBe(
			"channel:default-wecom",
		);
	});
});
