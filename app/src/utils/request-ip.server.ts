/**
 * 请求来源 IP 提取（仅服务端）
 *
 * 信任前提：应用端口不对外暴露，且反代显式覆写 `X-Real-IP`（`$remote_addr`）。
 * `X-Forwarded-For` 只在缺 `X-Real-IP` 时兜底，且取**最后一段**——`$proxy_add_x_forwarded_for`
 * 把反代看到的 `$remote_addr` 追加在末尾，首段是客户端原始值（最不可信）。
 * 两者都取不到时按小时节流告警：IP 维度限流已降级这件事必须可观测，不能静默放行。
 */
import { getRequestHeader } from "@tanstack/react-start/server";
import { logger } from "#/shared-services/logger";

/** 降级告警的最小间隔：避免每个请求刷日志 */
const DEGRADE_WARN_INTERVAL_MS = 60 * 60 * 1000;

let lastDegradeWarnAt = 0;

/** 取 `X-Forwarded-For` 最后一段（最接近服务端的一跳） */
function lastForwardedFor(): string | undefined {
	const raw = getRequestHeader("x-forwarded-for");
	if (!raw) return undefined;
	const hops = raw
		.split(",")
		.map((hop) => hop.trim())
		.filter(Boolean);
	return hops.at(-1);
}

/** 取客户端 IP；无法判定时返回 undefined（调用方按「无从计数」处理） */
export function getClientIp(): string | undefined {
	const ip = getRequestHeader("x-real-ip")?.trim() || lastForwardedFor();
	if (ip) return ip;

	const now = Date.now();
	if (now - lastDegradeWarnAt >= DEGRADE_WARN_INTERVAL_MS) {
		lastDegradeWarnAt = now;
		logger.warn(
			"无法获取客户端 IP（缺少 X-Real-IP / X-Forwarded-For），验证码的 IP 维度限流已降级",
		);
	}
	return undefined;
}

/** 重置降级告警节流（测试用） */
export function resetClientIpWarnThrottle(): void {
	lastDegradeWarnAt = 0;
}
