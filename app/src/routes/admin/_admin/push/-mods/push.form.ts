/**
 * 渠道表单值与服务层入参互转
 *
 * 表单把不同类型的字段摊平到同一个 Form 上（切换类型时只渲染相关字段），
 * 这里负责把它们折回判别联合的 config 与 secret。
 *
 * 凭据**双向回显**：编辑时把库里保存的原文填回表单，管理员清空即代表清除
 * （不回显会让「凭据填错了」变成只能删了重建渠道）。
 */
import type { CreateChannelInput } from "#/services/push/push-config.server";
import type { PushChannelConfig, PushChannelSecret } from "#/types/push";

/** 表单值（各类型字段并集） */
export interface ChannelFormValues {
	type: string;
	name: string;
	enabled?: boolean;
	description?: string;
	host?: string;
	port?: number;
	secure?: boolean;
	user?: string;
	/** 发件人（与 SMTP 账号是两件事，可不同） */
	from?: string;
	replyTo?: string;
	password?: string;
	signName?: string;
	accessKeyId?: string;
	accessKeySecret?: string;
	templateId?: string;
	target?: string;
	token?: string;
	messageType?: "text" | "markdown";
	method?: "GET" | "POST" | "PUT";
	authType?: "none" | "bearer" | "basic" | "hmac";
	successPath?: string;
	bodyTemplate?: string;
	/** 自定义请求头（JSON 文本，提交前解析） */
	headersJson?: string;
	timeoutMs?: number;
}

/**
 * 渠道入参（新建 / 更新共用形态）
 *
 * 直接派生自服务层 schema（code 由调用方单独传）：表单到服务层的字段契约与校验规则同源，
 * 表单写错字段名或类型在编译期即报错。
 */
export type ChannelPayload = Omit<CreateChannelInput, "code">;

/** 解析自定义请求头（JSON 文本）；非法输入直接抛错，由表单校验提示 */
function parseHeaders(
	text: string | undefined,
): Record<string, string> | undefined {
	const trimmed = text?.trim();
	if (!trimmed) return undefined;
	try {
		const parsed = JSON.parse(trimmed) as Record<string, unknown>;
		return Object.fromEntries(
			Object.entries(parsed).map(([key, value]) => [key, String(value)]),
		);
	} catch {
		throw new Error("自定义请求头必须是合法的 JSON 对象");
	}
}

/** 表单值 → 渠道入参 */
export function toChannelPayload(values: ChannelFormValues): ChannelPayload {
	const base = {
		name: values.name,
		type: values.type as ChannelPayload["type"],
		enabled: values.enabled ?? true,
		description: values.description,
	};

	switch (values.type) {
		case "email": {
			const password = values.password?.trim();
			return {
				...base,
				config: {
					type: "email",
					host: values.host ?? "",
					port: values.port ?? 587,
					secure: values.secure ?? false,
					user: values.user ?? "",
					from: values.from?.trim() ?? "",
					replyTo: values.replyTo?.trim() || undefined,
				},
				secret: { password: password ?? "" },
			};
		}
		case "sms": {
			return {
				...base,
				config: {
					type: "sms",
					signName: values.signName ?? "",
					templates: values.templateId
						? [
								{
									code: "verify-code",
									templateId: values.templateId,
									variableKeys: ["code"],
									signName: values.signName,
									description: "验证码短信模板",
								},
							]
						: [],
				},
				secret: {
					accessKeyId: values.accessKeyId?.trim() ?? "",
					accessKeySecret: values.accessKeySecret?.trim() ?? "",
				},
			};
		}
		case "dingtalk":
		case "wecom":
		case "feishu": {
			return {
				...base,
				target: values.target,
				config: {
					type: values.type as "dingtalk" | "wecom" | "feishu",
					messageType: values.messageType ?? "text",
				},
				secret: { token: values.token?.trim() ?? "" },
			};
		}
		default: {
			return {
				...base,
				target: values.target,
				config: {
					type: "http",
					method: values.method ?? "POST",
					headers: parseHeaders(values.headersJson),
					auth: {
						type: values.authType ?? "none",
						token: values.token?.trim() || undefined,
					},
					successPath: values.successPath?.trim() || undefined,
					bodyTemplate: values.bodyTemplate?.trim() || undefined,
					timeoutMs: values.timeoutMs,
				},
			};
		}
	}
}

/**
 * 渠道 → 表单回填值（含凭据原文）
 *
 * 凭据回填只发生在管理端：数据来自 `adminPermGuard` 保护的 SFn，前台任何路径都取不到。
 * 拉不到回显时「凭据填错了」就只能删渠道重建，代价远大于这点展示成本。
 */
export function toChannelFormValues(record: {
	name: string;
	type: string;
	enabled: boolean;
	description: string | null;
	target: string | null;
	config: PushChannelConfig;
	secret: PushChannelSecret | null;
}): ChannelFormValues {
	const config = record.config;
	const common = {
		type: record.type,
		name: record.name,
		enabled: record.enabled,
		description: record.description ?? undefined,
		target: record.target ?? undefined,
	};

	if (config.type === "email") {
		return {
			...common,
			host: config.host,
			port: config.port,
			secure: config.secure,
			user: config.user,
			from: config.from,
			replyTo: config.replyTo ?? "",
			password: record.secret?.password ?? "",
		};
	}
	if (config.type === "sms") {
		return {
			...common,
			signName: config.signName,
			templateId: config.templates[0]?.templateId,
			accessKeyId: record.secret?.accessKeyId ?? "",
			accessKeySecret: record.secret?.accessKeySecret ?? "",
		};
	}
	if (config.type === "http") {
		return {
			...common,
			method: config.method,
			authType: config.auth.type,
			successPath: config.successPath,
			bodyTemplate: config.bodyTemplate,
			headersJson: config.headers
				? JSON.stringify(config.headers, null, 2)
				: "",
			timeoutMs: config.timeoutMs,
		};
	}
	return {
		...common,
		messageType: config.messageType ?? "text",
		token: record.secret?.token ?? "",
	};
}

/**
 * 渠道 → 更新入参
 *
 * 凭据始终随表单写入：表单已回显原文，清空字段就是明确的「清除」意图，
 * 不做「空值跳过」的隐式保留（那会让清空操作看起来失效）。
 */
export function toChannelUpdatePayload(id: string, payload: ChannelPayload) {
	return { id, ...payload };
}
