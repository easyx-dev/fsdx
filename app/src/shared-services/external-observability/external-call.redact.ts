/**
 * 外部调用载荷脱敏与截断（纯函数，无 IO）
 *
 * 记录层会把请求头 / 请求体 / URL 落库供排障，凭据与个人标识必须在写入前打码。
 * 键名判定按「词」匹配而非子串：`maxTokens` 这类业务字段不能被 `token` 误伤。
 */
import {
	EXTERNAL_REPLAY_PAYLOAD_LIMIT,
	EXTERNAL_SNAPSHOT_LIMIT,
	EXTERNAL_TRUNCATE_LIMIT,
} from "#/constants/external-call";

/** 打码占位符 */
export const REDACTED_MASK = "***";

/** 敏感词集合：命中任一即整值打码 */
const SENSITIVE_WORDS = new Set([
	"authorization",
	"auth",
	"cookie",
	"cookies",
	"token",
	"tokens",
	"secret",
	"password",
	"passwd",
	"credential",
	"credentials",
	"signature",
	"sign",
	"key",
	"apikey",
	"privatekey",
	"sessionid",
]);

/** 键名是否敏感：camelCase / kebab-case / snake_case 统一拆词后逐词判定 */
export function isSensitiveKey(key: string): boolean {
	const words = key
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter(Boolean);
	return words.some((word) => {
		const singular = word.replace(/s$/, "");
		return (
			SENSITIVE_WORDS.has(word) ||
			SENSITIVE_WORDS.has(singular) ||
			word.endsWith("password") ||
			word.endsWith("secret")
		);
	});
}

/** 字符串内容脱敏：Bearer 令牌与 `key=value` 形态的凭据 */
function redactString(value: string): string {
	return value
		.replace(/(Bearer\s+)[\w.\-+/=]+/gi, `$1${REDACTED_MASK}`)
		.replace(
			/\b(token|secret|password|api[_-]?key|sign)=\S+/gi,
			(_match, name: string) => `${name}=${REDACTED_MASK}`,
		);
}

/**
 * 递归脱敏任意载荷
 * 深度上限 8（深度嵌套的业务快照不值得为排障付代价），循环引用以 `[Circular]` 终止
 */
export function redactValue(
	value: unknown,
	depth = 0,
	seen = new WeakSet(),
): unknown {
	if (value === null || value === undefined) return value;
	if (typeof value === "string") return redactString(value);
	if (typeof value !== "object") return value;
	if (depth >= 8) return "[MaxDepth]";
	if (seen.has(value as object)) return "[Circular]";
	seen.add(value as object);

	if (Array.isArray(value)) {
		return value.map((item) => redactValue(item, depth + 1, seen));
	}
	const result: Record<string, unknown> = {};
	for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
		result[key] = isSensitiveKey(key)
			? REDACTED_MASK
			: redactValue(item, depth + 1, seen);
	}
	return result;
}

/** 请求头脱敏：键名命中敏感词即整值打码 */
export function redactHeaders(
	headers: Record<string, string> | undefined,
): Record<string, string> | undefined {
	if (!headers) return undefined;
	const result: Record<string, string> = {};
	for (const [key, value] of Object.entries(headers)) {
		result[key] = isSensitiveKey(key) ? REDACTED_MASK : redactString(value);
	}
	return result;
}

/** URL 脱敏：query 中的凭据类参数与 userinfo 打码，其余原样保留 */
export function redactUrl(url: string): string {
	try {
		const parsed = new URL(url);
		if (parsed.username || parsed.password) {
			parsed.username = REDACTED_MASK;
			parsed.password = REDACTED_MASK;
		}
		for (const key of Array.from(parsed.searchParams.keys())) {
			if (isSensitiveKey(key)) parsed.searchParams.set(key, REDACTED_MASK);
		}
		return parsed.toString();
	} catch {
		// 非法 URL（相对路径等）：退化为正则以保住可读性
		return redactString(url);
	}
}

/** 截断文本（保留尾部省略标记），空值返回 null */
export function truncateText(
	text: string | null | undefined,
	limit = EXTERNAL_TRUNCATE_LIMIT,
): string | null {
	if (text === null || text === undefined) return null;
	if (text.length <= limit) return text;
	return `${text.slice(0, limit)}…(truncated)`;
}

/** 序列化后的字节数（估算，用于体积列与配额判断） */
export function payloadSize(value: unknown): number {
	if (value === null || value === undefined) return 0;
	if (typeof value === "string") return Buffer.byteLength(value, "utf8");
	try {
		return Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");
	} catch {
		return 0;
	}
}

/** 容量收敛结果 */
export interface CappedPayload {
	/** 落库内容：未超限为原对象，超限替换为截断预览 */
	value: unknown;
	/** 原始体积（字节） */
	rawSize: number;
	/** 是否发生截断 */
	truncated: boolean;
}

/**
 * 按字节上限收敛载荷
 * 超限时丢弃结构、只保留可读预览——排障要看「大概是什么」，不需要完整大对象
 */
export function capPayload(
	value: unknown,
	limit = EXTERNAL_SNAPSHOT_LIMIT,
): CappedPayload {
	const rawSize = payloadSize(value);
	if (rawSize <= limit) return { value, rawSize, truncated: false };
	let preview: string;
	try {
		preview = JSON.stringify(value) ?? "";
	} catch {
		preview = String(value);
	}
	return {
		value: { truncated: true, rawSize, preview: `${preview.slice(0, limit)}…` },
		rawSize,
		truncated: true,
	};
}

/** 按上限收敛重放载荷（业务快照，容量上限略大） */
export function capReplayPayload(value: unknown): CappedPayload {
	return capPayload(value, EXTERNAL_REPLAY_PAYLOAD_LIMIT);
}
