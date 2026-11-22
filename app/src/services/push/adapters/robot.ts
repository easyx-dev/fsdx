/**
 * 群机器人适配器：钉钉 / 企微 / 飞书本质都是「POST 一个自带 token 的 URL」，
 * 只是报文格式与加签方式不同，按渠道类型生成 payload。
 * 零外部依赖：HTTP 用内置 fetch，加签用内置 crypto。
 */
import { createHmac } from "node:crypto";
import type { PushChannelType } from "#/types/push";
import {
	type AdapterInput,
	type AdapterResult,
	classifyError,
	errorKindFromStatus,
	truncateResponseBody,
} from "./types";

/** 机器人渠道类型 */
type RobotType = "dingtalk" | "wecom" | "feishu";

/** 加签公式：HMAC-SHA256(secret, `${timestamp}\n${secret}`) → base64 → urlencode（三家一致，仅时间戳单位不同） */
export function robotSign(secret: string, timestamp: number): string {
	const sign = createHmac("sha256", secret)
		.update(`${timestamp}\n${secret}`)
		.digest("base64");
	return encodeURIComponent(sign);
}

/** 追加加签参数（钉钉为毫秒、飞书/企微为秒） */
export function buildSignedUrl(
	url: string,
	type: RobotType,
	secret: string | undefined,
	nowMs: number,
): string {
	if (!secret) return url;
	const timestamp = type === "dingtalk" ? nowMs : Math.floor(nowMs / 1000);
	const sep = url.includes("?") ? "&" : "?";
	return `${url}${sep}timestamp=${timestamp}&sign=${robotSign(secret, timestamp)}`;
}

/** 按渠道生成报文；飞书不支持 markdown 文本块，统一降级为 text */
export function buildRobotPayload(
	type: RobotType,
	markdown: boolean,
	title: string | undefined,
	content: string,
): unknown {
	const merged = title ? `${title}\n${content}` : content;
	if (type === "wecom") {
		return markdown
			? { msgtype: "markdown", markdown: { content: merged } }
			: { msgtype: "text", text: { content: merged } };
	}
	if (type === "dingtalk") {
		return markdown
			? {
					msgtype: "markdown",
					markdown: { title: title ?? "", text: merged },
				}
			: { msgtype: "text", text: { content: merged } };
	}
	return { msg_type: "text", content: { text: merged } };
}

/** 发送一条群机器人消息 */
export async function sendRobot(input: AdapterInput): Promise<AdapterResult> {
	const type = input.channel.type as RobotType;
	const url = input.channel.target;
	if (!url) {
		return {
			ok: false,
			errorKind: "config",
			error: "机器人渠道未配置目标 URL",
		};
	}

	const markdown =
		input.format === "markdown" &&
		(input.channel.config as { messageType?: string }).messageType !== "text";
	const payload = buildRobotPayload(type, markdown, input.title, input.content);
	const signedUrl = buildSignedUrl(
		url,
		type,
		input.channel.secret?.token,
		Date.now(),
	);

	try {
		const response = await fetch(signedUrl, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(payload),
			signal: AbortSignal.timeout(10_000),
		});
		const body = truncateResponseBody(
			await response.text().catch(() => undefined),
		);
		if (!response.ok) {
			return {
				ok: false,
				errorKind: errorKindFromStatus(response.status),
				httpStatus: response.status,
				error: `机器人接口返回 ${response.status}`,
				responseBody: body,
			};
		}
		// 三家机器人在 200 响应体里用 errcode / code 表示业务失败
		const bizError = parseBizError(body);
		if (bizError) {
			return {
				ok: false,
				errorKind: "config",
				httpStatus: response.status,
				error: bizError,
				responseBody: body,
			};
		}
		return { ok: true, httpStatus: response.status, responseBody: body };
	} catch (err) {
		return classifyError(err);
	}
}

/** 解析机器人响应体里的业务错误码（钉钉 errcode / 企微 errcode / 飞书 code） */
function parseBizError(body: string | undefined): string | undefined {
	if (!body) return undefined;
	try {
		const parsed = JSON.parse(body) as {
			errcode?: number;
			code?: number;
			errmsg?: string;
			msg?: string;
		};
		const code = parsed.errcode ?? parsed.code;
		if (code === undefined || code === 0) return undefined;
		return `${parsed.errmsg ?? parsed.msg ?? "机器人返回业务错误"}（${code}）`;
	} catch {
		return undefined;
	}
}

/** 机器人渠道的类型集合（供 dispatch 判定端点类渠道） */
export const ROBOT_TYPES: PushChannelType[] = ["dingtalk", "wecom", "feishu"];
