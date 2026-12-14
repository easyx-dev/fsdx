/**
 * 短信适配器：一条渠道 = 一个服务商账号，服务商模板是该账号下的子条目
 *
 * 一个账号多套模板/多签名都在这条渠道内表达；按业务线分账号则建多条渠道，
 * 由策略的渠道阶梯决定用哪条。
 */
import Dysmsapi20170525, { SendSmsRequest } from "@alicloud/dysmsapi20170525";
import * as $OpenApi from "@alicloud/openapi-client";
import type { SmsChannelConfig, SmsTemplateEntry } from "#/types/push";
import { getSmsProvider, toNamedParams } from "./sms.providers";
import { type AdapterInput, type AdapterResult, classifyError } from "./types";

/** 阿里云客户端缓存（key = AccessKey 指纹） */
const clientCache = new Map<string, Dysmsapi20170525>();

/** 取阿里云客户端 */
function getAliyunClient(
	accessKeyId: string,
	accessKeySecret: string,
): Dysmsapi20170525 {
	const key = `${accessKeyId}|${accessKeySecret}`;
	const cached = clientCache.get(key);
	if (cached) return cached;
	const client = new Dysmsapi20170525(
		new $OpenApi.Config({
			accessKeyId,
			accessKeySecret,
			endpoint: "dysmsapi.aliyuncs.com",
		}),
	);
	clientCache.set(key, client);
	return client;
}

/** 按 code 取模板条目 */
function resolveTemplate(
	config: SmsChannelConfig,
	templateCode: string | undefined,
): SmsTemplateEntry | undefined {
	if (!templateCode) return config.templates[0];
	return config.templates.find((t) => t.code === templateCode);
}

/** 一次短信投递所需的全部渠道参数 */
interface SmsDispatchPlan {
	template: SmsTemplateEntry;
	signName: string;
	accessKeyId: string;
	accessKeySecret: string;
	phoneNumber: string;
}

/** 校验渠道配置并解析投递计划；不通过时直接返回可上抛的失败结果 */
function resolveSmsPlan(input: AdapterInput): AdapterResult | SmsDispatchPlan {
	if (input.recipient.kind !== "sms") {
		return {
			ok: false,
			errorKind: "config",
			error: "短信渠道收到非短信接收人",
		};
	}

	const config = input.channel.config as SmsChannelConfig;
	const secret = input.channel.secret;
	const accessKeyId = secret?.accessKeyId;
	const accessKeySecret = secret?.accessKeySecret;
	if (!accessKeyId || !accessKeySecret) {
		return {
			ok: false,
			errorKind: "config",
			error: "短信渠道未配置 AccessKey",
		};
	}

	const template = resolveTemplate(config, input.templateCode);
	if (!template) {
		return {
			ok: false,
			errorKind: "config",
			error: `短信渠道内没有模板 ${input.templateCode ?? "(默认)"}`,
		};
	}
	const signName = template.signName ?? config.signName;
	if (!signName) {
		return { ok: false, errorKind: "config", error: "短信渠道未配置签名" };
	}

	const provider = getSmsProvider("aliyun");
	if (!provider) {
		return { ok: false, errorKind: "config", error: "短信服务商未注册" };
	}

	return {
		template,
		signName,
		accessKeyId,
		accessKeySecret,
		phoneNumber: input.recipient.address,
	};
}

/** 调阿里云发送；业务错误不可重试，网络类错误交 classifyError 归因 */
async function dispatchAliyunSms(
	accessKeyId: string,
	accessKeySecret: string,
	request: SendSmsRequest,
): Promise<AdapterResult> {
	try {
		const client = getAliyunClient(accessKeyId, accessKeySecret);
		const response = await client.sendSms(request);
		if (response.body?.code !== "OK") {
			const message = response.body?.message || "短信发送失败";
			// 阿里云把「签名/模板不合法、欠费」都算业务错误，重试无意义
			return {
				ok: false,
				errorKind: /isv|signature|template|validate/i.test(message)
					? "config"
					: "auth",
				error: `阿里云短信: ${message}`,
				responseBody: response.body?.requestId,
			};
		}
		return { ok: true, responseBody: response.body?.requestId };
	} catch (err) {
		return classifyError(err);
	}
}

/** 发送一条短信 */
export async function sendSms(input: AdapterInput): Promise<AdapterResult> {
	const plan = resolveSmsPlan(input);
	if ("ok" in plan) return plan;

	const params = toNamedParams(plan.template, input.variables);
	const request = new SendSmsRequest({
		phoneNumbers: plan.phoneNumber,
		signName: plan.signName,
		templateCode: plan.template.templateId,
		templateParam: JSON.stringify(params),
	});

	return dispatchAliyunSms(plan.accessKeyId, plan.accessKeySecret, request);
}
