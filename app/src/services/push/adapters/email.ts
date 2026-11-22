/**
 * 邮件适配器：nodemailer + SMTP，凭据与主机来自渠道配置
 *
 * transporter 按渠道指纹缓存复用（每次投递重建连接会显著拖慢批量发送）；
 * 渠道配置变更时指纹变化即重建，无需显式失效。
 */
import { createTransport, type Transporter } from "nodemailer";
import type { EmailChannelConfig } from "#/types/push";
import { type AdapterInput, type AdapterResult, classifyError } from "./types";

/** 已创建的 transporter（key = 渠道指纹） */
const transportCache = new Map<string, Transporter>();

/** 渠道配置指纹：任一凭据或主机变化都视为不同通道 */
function fingerprint(input: AdapterInput): string {
	const config = input.channel.config as EmailChannelConfig;
	return [
		config.host,
		config.port,
		config.secure,
		config.user,
		input.channel.secret?.password ?? "",
		config.from,
	].join("|");
}

/** 取（或创建）transporter */
function getTransporter(input: AdapterInput): Transporter {
	const key = fingerprint(input);
	const cached = transportCache.get(key);
	if (cached) return cached;

	const config = input.channel.config as EmailChannelConfig;
	const transporter = createTransport({
		host: config.host,
		port: config.port,
		secure: config.secure,
		auth: config.user
			? { user: config.user, pass: input.channel.secret?.password ?? "" }
			: undefined,
	});
	transportCache.set(key, transporter);
	return transporter;
}

/** 纯文本正文转 HTML：保留换行，避免长段落挤成一行 */
function textToHtml(text: string): string {
	return text
		.split(/\n{2,}/)
		.map((block) => `<p>${block.replace(/\n/g, "<br/>")}</p>`)
		.join("");
}

/**
 * 发送一封邮件
 *
 * `format` 为 `html` 时正文按 HTML 发送，其余按纯文本转义成段落——邮件客户端不解析
 * CSS 变量也不保证 markdown 渲染，纯文本是最稳的降级。
 */
export async function sendEmail(input: AdapterInput): Promise<AdapterResult> {
	if (input.recipient.kind !== "email") {
		return {
			ok: false,
			errorKind: "config",
			error: "邮件渠道收到非邮件接收人",
		};
	}

	const config = input.channel.config as EmailChannelConfig;
	if (!config.host || !config.from) {
		return {
			ok: false,
			errorKind: "config",
			error: "邮件渠道未配置 SMTP 主机或发件人",
		};
	}

	try {
		const transporter = getTransporter(input);
		const info = await transporter.sendMail({
			from: config.from,
			replyTo: config.replyTo,
			to: input.recipient.address,
			subject: input.title ?? "",
			html: input.format === "html" ? input.content : textToHtml(input.content),
		});
		return { ok: true, responseBody: info.messageId };
	} catch (err) {
		const classified = classifyError(err);
		// SMTP 认证失败与网络错误的重试策略不同：认证错重试只会再错一次
		if (/invalid login|authentication|535|534/i.test(classified.error ?? "")) {
			return { ...classified, errorKind: "auth" };
		}
		return classified;
	}
}
