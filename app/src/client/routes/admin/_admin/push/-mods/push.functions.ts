/**
 * 推送管理共享 Server Function：渠道 / 策略 / 模板 / 投递记录
 *
 * 四个视图共用同一份包装器（同域、权限粒度一致），审计用 logCrud 一行式装配。
 */
import { createServerFn } from "@tanstack/react-start";
import { adminPermGuard } from "#/middleware/admin-auth";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import {
	pushChannelCreateSchema,
	pushChannelUpdateSchema,
	pushIdSchema,
	pushListSchema,
	pushPolicyCreateSchema,
	pushPolicyUpdateSchema,
	pushResendSchema,
	pushTemplateCreateSchema,
	pushTemplateUpdateSchema,
	pushTestSendSchema,
} from "#/services/push/push.schemas";
import { resendDelivery, sendTest } from "#/services/push/push.server";
import {
	createChannel,
	createPolicy,
	createTemplate,
	deleteChannel,
	deletePolicy,
	deleteTemplate,
	getChannelById,
	getChannelList,
	getPolicyById,
	getPolicyList,
	getTemplateList,
	listAllChannels,
	updateChannel,
	updatePolicy,
	updateTemplate,
} from "#/services/push/push-config.server";
import {
	getChannelSuccessRates,
	getDeliveryList,
	getDeliveryStats,
} from "#/services/push/push-delivery-query.server";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";

/** 渠道列表（附 24h 成功率与被策略引用次数） */
export const getChannelListSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_VIEW)])
	.validator(pushListSchema)
	.handler(async ({ data }) => {
		const [result, rates] = await Promise.all([
			getChannelList(data),
			getChannelSuccessRates(),
		]);
		return {
			...result,
			records: result.records.map((row) => ({
				...row,
				successRate: rates.get(row.id) ?? null,
			})),
		};
	});

/** 全部渠道（下拉数据源：策略编辑时选渠道、测试发送时选渠道） */
export const getChannelOptionsSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_VIEW)])
	.handler(async () => {
		const channels = await listAllChannels();
		return channels.map((c) => ({
			id: c.id,
			code: c.code,
			name: c.name,
			type: c.type,
			enabled: c.enabled,
		}));
	});

/** 新建渠道 */
export const createChannelSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_CHANNEL)])
	.validator(pushChannelCreateSchema)
	.handler(async ({ data, context }) => {
		const record = await createChannel(data);
		logCrud(
			context.user,
			"push",
			"create",
			{ id: record?.id, name: data.name },
			{
				targetType: "push_channel",
			},
		);
		return record;
	});

/** 更新渠道 */
export const updateChannelSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_CHANNEL)])
	.validator(pushChannelUpdateSchema)
	.handler(async ({ data, context }) => {
		const { id, ...rest } = data;
		const record = await updateChannel(id, rest);
		logCrud(
			context.user,
			"push",
			"update",
			{ id, name: rest.name ?? id },
			{
				targetType: "push_channel",
			},
		);
		return record;
	});

/** 删除渠道 */
export const deleteChannelSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_CHANNEL)])
	.validator(pushIdSchema)
	.handler(async ({ data, context }) => {
		const record = await getChannelById(data.id);
		await deleteChannel(data.id);
		logCrud(
			context.user,
			"push",
			"delete",
			{ id: data.id, name: record?.name ?? data.id },
			{ targetType: "push_channel" },
		);
		return { success: true };
	});

/** 测试发送（结果直接回给前端展示） */
export const testSendSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_CHANNEL)])
	.validator(pushTestSendSchema)
	.handler(async ({ data, context }) => {
		const result = await sendTest(data);
		logCrud(
			context.user,
			"push",
			"test_send",
			{ id: data.channelId, name: data.title ?? "测试内容" },
			{ targetType: "push_channel", detail: { ok: result.ok } },
		);
		return result;
	});

/** 策略列表 */
export const getPolicyListSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_VIEW)])
	.validator(pushListSchema)
	.handler(async ({ data }) => getPolicyList(data));

/** 新建策略 */
export const createPolicySFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_POLICY)])
	.validator(pushPolicyCreateSchema)
	.handler(async ({ data, context }) => {
		const record = await createPolicy(data);
		logCrud(
			context.user,
			"push",
			"create",
			{ id: record?.id, name: data.name },
			{
				targetType: "push_policy",
			},
		);
		return record;
	});

/** 更新策略 */
export const updatePolicySFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_POLICY)])
	.validator(pushPolicyUpdateSchema)
	.handler(async ({ data, context }) => {
		const { id, ...rest } = data;
		const record = await updatePolicy(id, rest);
		logCrud(
			context.user,
			"push",
			"update",
			{ id, name: rest.name ?? id },
			{
				targetType: "push_policy",
			},
		);
		return record;
	});

/** 删除策略 */
export const deletePolicySFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_POLICY)])
	.validator(pushIdSchema)
	.handler(async ({ data, context }) => {
		const record = await getPolicyById(data.id);
		await deletePolicy(data.id);
		logCrud(
			context.user,
			"push",
			"delete",
			{ id: data.id, name: record?.name ?? data.id },
			{ targetType: "push_policy" },
		);
		return { success: true };
	});

/** 模板列表 */
export const getTemplateListSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_VIEW)])
	.validator(pushListSchema)
	.handler(async ({ data }) => getTemplateList(data));

/** 新建模板 */
export const createTemplateSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_TEMPLATE)])
	.validator(pushTemplateCreateSchema)
	.handler(async ({ data, context }) => {
		const record = await createTemplate(data);
		logCrud(
			context.user,
			"push",
			"create",
			{ id: record?.id, name: data.name },
			{
				targetType: "push_template",
			},
		);
		return record;
	});

/** 更新模板 */
export const updateTemplateSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_TEMPLATE)])
	.validator(pushTemplateUpdateSchema)
	.handler(async ({ data, context }) => {
		const { id, ...rest } = data;
		const record = await updateTemplate(id, rest);
		logCrud(
			context.user,
			"push",
			"update",
			{ id, name: rest.name ?? id },
			{
				targetType: "push_template",
			},
		);
		return record;
	});

/** 删除模板 */
export const deleteTemplateSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_TEMPLATE)])
	.validator(pushIdSchema)
	.handler(async ({ data, context }) => {
		await deleteTemplate(data.id);
		logCrud(
			context.user,
			"push",
			"delete",
			{ id: data.id },
			{
				targetType: "push_template",
			},
		);
		return { success: true };
	});

/** 投递记录列表 */
export const getDeliveryListSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_VIEW)])
	.validator(pushListSchema)
	.handler(async ({ data }) => getDeliveryList(data));

/** 投递统计（页面顶部卡片） */
export const getDeliveryStatsSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_VIEW)])
	.handler(async () => getDeliveryStats());

/** 重发一条投递 */
export const resendDeliverySFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_DELIVERY)])
	.validator(pushResendSchema)
	.handler(async ({ data, context }) => {
		const result = await resendDelivery(data.id);
		logCrud(
			context.user,
			"push",
			"resend",
			{ id: data.id },
			{
				targetType: "push_delivery",
				detail: { ok: result.ok },
			},
		);
		return result;
	});

/** 场景下拉（投递记录筛选）：策略 code + 名称 */
export const getSceneOptionsSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.PUSH_VIEW)])
	.handler(async () => {
		const result = await getPolicyList({ page: 1, pageSize: 100 });
		return result.records.map((p) => ({ code: p.code, name: p.name }));
	});
