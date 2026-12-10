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

/** 单封发送超时：与 HTTP 渠道默认口径一致，避免 SMTP 卡住整个投递批次 */
const EMAIL_SEND_TIMEOUT_MS = 10_000;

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
			signal: AbortSignal.timeout(EMAIL_SEND_TIMEOUT_MS),
		});
		// 优先记 SMTP 服务端返回的消息 ID（服务商侧据此排查），无则回退本地生成值
		return { ok: true, responseBody: info.serverMessageId ?? info.messageId };
	} catch (err) {
		const classified = classifyError(err);
		// nodemailer 10.2 起为 SMTP 错误标记 permanent（对应 RFC 5321 的 5yz 永久失败）：
		// 凭据错与「收件人不存在 / 被策略拒收」重试都只会再错一次，一律判终态
		if (isPermanent(err)) {
			return {
				...classified,
				errorKind: isAuthFailure(classified.error) ? "auth" : "config",
			};
		}
		// 认证失败与网络错误的重试策略不同：认证错重试只会再错一次（旧版本无 permanent 标记，正则兜底）
		if (isAuthFailure(classified.error)) {
			return { ...classified, errorKind: "auth" };
		}
		return classified;
	}
}

/** SMTP 永久失败标记（nodemailer 10.2+） */
function isPermanent(err: unknown): boolean {
	return (err as { permanent?: boolean }).permanent === true;
}

/** 认证失败判定：优先信赖 SMTP 应答码，缺失时回退关键词 */
function isAuthFailure(message: string | undefined): boolean {
	return /invalid login|authentication|535|534/i.test(message ?? "");
}
