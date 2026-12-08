/**
 * 推送投递参数计算（纯函数，无 IO）
 *
 * 模板占位符解析已下沉 `#/push/push-template`（视图层表单需复用变量检测）。
 */
import { PUSH_DELIVERY } from "./push.constants";

/**
 * 第 n 次失败后的退避秒数：`min(BASE × 2^(n-1), MAX)`
 *
 * attempts 传已失败的次数（1 表示首次失败），结果为距下次重试的间隔。
 */
export function backoffDelaySeconds(attempts: number): number {
	const exponent = Math.max(attempts, 1) - 1;
	return Math.min(
		PUSH_DELIVERY.RETRY_BASE_SECONDS * 2 ** exponent,
		PUSH_DELIVERY.RETRY_MAX_SECONDS,
	);
}

/** 端点类接收人在投递记录里的占位标识（不含 URL，避免把 token 落进记录） */
export function endpointRecipientLabel(channelCode: string): string {
	return `channel:${channelCode}`;
}
