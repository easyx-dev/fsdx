/**
 * 适配器统一入口：按渠道类型分发
 *
 * 新增渠道类型只需在此加一个分支 + 一个适配器文件；dispatch 层不感知具体协议。
 */
import type { PushChannelType } from "#/types/push";
import { sendEmail } from "./email";
import { sendHttp } from "./http";
import { sendRobot } from "./robot";
import { sendSms } from "./sms";
import type { AdapterInput, AdapterResult } from "./types";

/** 按渠道类型分发一次投递 */
export function dispatchToAdapter(input: AdapterInput): Promise<AdapterResult> {
	const type: PushChannelType = input.channel.type;
	switch (type) {
		case "email":
			return sendEmail(input);
		case "sms":
			return sendSms(input);
		case "dingtalk":
		case "wecom":
		case "feishu":
			return sendRobot(input);
		case "http":
			return sendHttp(input);
		default: {
			// 类型由 schema 约束，走到这里说明新增了类型却忘了加分支
			return Promise.resolve({
				ok: false,
				errorKind: "config",
				error: `不支持的渠道类型：${String(type)}`,
			});
		}
	}
}

export type { AdapterChannel, AdapterInput, AdapterResult } from "./types";
