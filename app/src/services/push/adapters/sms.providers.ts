/**
 * 短信服务商注册表：声明每个服务商的参数形态，驱动管理端表单与适配器分发
 *
 * 新增服务商的步骤固定为两步：加一个 provider 适配器实现 + 在此注册元数据；
 * 渠道表单、校验与 dispatch 都从这张表取信息，不再散落 if/else。
 */

/** 服务商标识 */
export type SmsProviderId = "aliyun";

/** 服务商元数据 */
export interface SmsProviderMeta {
	id: SmsProviderId;
	label: string;
	/** 模板参数的传参形态：命名 JSON（阿里云）或位置数组（腾讯云） */
	paramShape: "named" | "positional";
	/** 凭据字段（渠道表单按此渲染，凭据存 push_channel.secret） */
	credentialFields: { key: "accessKeyId" | "accessKeySecret"; label: string }[];
	/** 是否需要手机号国家码 */
	needsCountryCode: boolean;
}

/** 已注册服务商 */
export const SMS_PROVIDERS: SmsProviderMeta[] = [
	{
		id: "aliyun",
		label: "阿里云短信",
		paramShape: "named",
		credentialFields: [
			{ key: "accessKeyId", label: "AccessKey ID" },
			{ key: "accessKeySecret", label: "AccessKey Secret" },
		],
		needsCountryCode: false,
	},
];

/** 取服务商元数据 */
export function getSmsProvider(id: string): SmsProviderMeta | undefined {
	return SMS_PROVIDERS.find((p) => p.id === id);
}

/**
 * 把模板变量按模板声明的顺序摊平成参数数组
 * 缺失的变量补空串——服务商侧模板是定长的，少传会导致整条发送失败
 */
export function toSmsParams(
	template: { variableKeys: string[] },
	variables: Record<string, string> | undefined,
): string[] {
	return template.variableKeys.map((key) => variables?.[key] ?? "");
}

/** 命名形态：位置数组 + 变量名拼成具名 JSON（阿里云要求具名） */
export function toNamedParams(
	template: { variableKeys: string[] },
	variables: Record<string, string> | undefined,
): Record<string, string> {
	const params = toSmsParams(template, variables);
	return Object.fromEntries(
		template.variableKeys.map((key, i) => [key, params[i]]),
	);
}
