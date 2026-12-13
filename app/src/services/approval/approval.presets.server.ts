/**
 * 审批推送场景预置
 *
 * 审批是业务模块，推送场景由审批自己登记，通用推送模块只提供播种入口；
 * 邮件渠道默认停用，运维在「推送 → 渠道管理」填写凭据后才会真正外发。
 */

import type { PushPolicyPreset } from "#/services/push/push.constants";
import { SYSTEM_CHANNEL_CODES } from "#/services/push/push.constants";
import { APPROVAL_SCENES } from "./approval.constants";

/** 审批场景的默认渠道阶梯：站内信必达，邮件按渠道阶梯尽力外发 */
export const APPROVAL_PUSH_POLICY_PRESETS: readonly PushPolicyPreset[] = [
	{
		code: APPROVAL_SCENES.TASK_ASSIGNED,
		name: "审批任务指派",
		stages: [{ channelCodes: [SYSTEM_CHANNEL_CODES.email], label: "主通道" }],
		alertOnFailure: false,
		silenceWindowSeconds: 0,
		description: "审批任务到达时通知审批人；站内信必达，邮件按渠道阶梯外发",
	},
	{
		code: APPROVAL_SCENES.CC,
		name: "审批抄送",
		stages: [{ channelCodes: [SYSTEM_CHANNEL_CODES.email], label: "主通道" }],
		alertOnFailure: false,
		silenceWindowSeconds: 0,
		description: "抄送节点到达时通知抄送人",
	},
	{
		code: APPROVAL_SCENES.INSTANCE_RESULT,
		name: "审批结果",
		stages: [{ channelCodes: [SYSTEM_CHANNEL_CODES.email], label: "主通道" }],
		alertOnFailure: false,
		silenceWindowSeconds: 0,
		description: "审批结束时通知发起人结果",
	},
	{
		code: APPROVAL_SCENES.NUDGE,
		name: "审批催办",
		stages: [{ channelCodes: [SYSTEM_CHANNEL_CODES.email], label: "主通道" }],
		alertOnFailure: false,
		silenceWindowSeconds: 0,
		description: "审批任务即将到期时提醒审批人",
	},
];
