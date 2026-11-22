/**
 * 推送内容渲染与投递参数计算（纯函数，无 IO）
 *
 * 模板用 `{{var}}` 占位符；缺变量不抛错而是替换为空串并回报缺失键——通知内容缺一段
 * 比整条发不出去更可接受，缺失键由调用方记 warn 以便补齐模板。
 */
import { PUSH_DELIVERY } from "./push.constants";

/** 占位符匹配：{{ key }}，key 允许字母数字下划线 */
const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

/** 渲染结果：替换后的文本 + 模板里声明但未提供值的键 */
export interface RenderResult {
	title?: string;
	content: string;
	/** 模板中出现、但变量里没有的键（去重） */
	missing: string[];
}

/** 提取文本中的占位符键（去重，保持出现顺序） */
export function extractVariables(text: string): string[] {
	const found = new Set<string>();
	for (const match of text.matchAll(PLACEHOLDER)) {
		found.add(match[1]);
	}
	return [...found];
}

/**
 * 渲染模板标题与正文
 *
 * `template` 只需给出需要渲染的字段：只有正文的模板（邮件正文、机器人消息）传 content 即可。
 */
export function renderTemplate(
	template: { title?: string | null; content: string },
	variables: Record<string, string> = {},
): RenderResult {
	const missing = new Set<string>();
	const fill = (text: string): string =>
		text.replace(PLACEHOLDER, (_all, key: string) => {
			const value = variables[key];
			if (value === undefined || value === "") {
				missing.add(key);
				return "";
			}
			return value;
		});

	const title = template.title ? fill(template.title) : undefined;
	const content = fill(template.content);

	return {
		title: title || undefined,
		content,
		missing: [...missing],
	};
}

/** 模板声明的变量里未被正文使用到的键（管理端表单校验用） */
export function findUnusedVariables(
	declared: string[],
	template: { title?: string | null; content: string },
): string[] {
	const used = new Set([
		...extractVariables(template.content),
		...(template.title ? extractVariables(template.title) : []),
	]);
	return declared.filter((key) => !used.has(key));
}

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
