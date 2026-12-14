/**
 * 外部调用可观测入参校验（单一来源）：服务层与 Server Function 共用，类型用 z.infer 派生
 */
import { z } from "zod";
import { listSchema } from "#/validators/common.schemas";

/** 调用状态筛选 */
export const externalCallStatusSchema = z.enum([
	"running",
	"success",
	"failed",
	"dead",
	"skipped",
	"canceled",
]);

/** 错误归因筛选 */
export const externalErrorKindSchema = z.enum([
	"auth",
	"rate_limit",
	"http_4xx",
	"http_5xx",
	"timeout",
	"network",
	"parse",
	"config",
	"aborted",
	"unknown",
]);

/** 采集级别 */
export const externalCaptureSchema = z.enum(["none", "meta", "full"]);

/** 外部系统分类 */
export const externalTargetKindSchema = z.enum([
	"http",
	"webhook",
	"ai",
	"push",
	"custom",
]);

/** 调用列表筛选：状态 / 系统 / 来源 / 归因 / 关键词 / 链路 / 时间范围 */
export const externalCallListSchema = listSchema.extend({
	status: externalCallStatusSchema.optional(),
	system: z.string().max(100).optional(),
	source: z.string().max(50).optional(),
	errorKind: externalErrorKindSchema.optional(),
	/** 关键词：匹配 URL / 错误信息 / 操作码 */
	keyword: z.string().max(200).optional(),
	traceId: z.string().max(64).optional(),
	/** ISO 时间字符串，闭区间 */
	startTime: z.string().optional(),
	endTime: z.string().optional(),
});

/** 列表筛选类型 */
export type ExternalCallListParams = z.infer<typeof externalCallListSchema>;

/** 链路列表筛选 */
export const externalTraceListSchema = listSchema.extend({
	source: z.string().max(50).optional(),
	status: z.enum(["running", "success", "partial", "failed"]).optional(),
	keyword: z.string().max(200).optional(),
	startTime: z.string().optional(),
	endTime: z.string().optional(),
});

/** 链路列表筛选类型 */
export type ExternalTraceListParams = z.infer<typeof externalTraceListSchema>;

/** 单条调用重试 */
export const externalCallRetrySchema = z.object({
	id: z.string().min(1, "缺少调用 id"),
	/** 强制重试（允许对已成功或已终态的调用再次发起） */
	force: z.boolean().optional(),
});

/** 链路重试全部失败步骤 */
export const externalTraceRetrySchema = z.object({
	traceId: z.string().min(1, "缺少链路 id"),
});

/** 外部系统档案保存（新建与编辑共用） */
export const externalTargetUpsertSchema = z.object({
	id: z.string().optional(),
	code: z
		.string()
		.min(1, "请填写系统标识")
		.max(100)
		.regex(
			/^[a-z0-9][a-z0-9._-]*$/,
			"系统标识只能包含小写字母、数字、点、下划线与短横线",
		),
	name: z.string().min(1, "请填写名称").max(100),
	kind: externalTargetKindSchema,
	baseUrl: z.string().max(500).optional(),
	timeoutMs: z.number().int().min(100).max(300_000),
	maxAttempts: z.number().int().min(1).max(10),
	capture: externalCaptureSchema,
	alertOnFailure: z.boolean(),
	silenceWindowSeconds: z.number().int().min(0).max(86_400),
	injectTraceparent: z.boolean(),
	injectIdempotencyKey: z.boolean(),
	enabled: z.boolean(),
	/** 可重试归因，空数组表示沿用全局默认 */
	retryableKinds: z.array(externalErrorKindSchema),
	baseSeconds: z.number().int().min(1).max(3600),
	maxSeconds: z.number().int().min(1).max(86_400),
	description: z.string().max(1000).optional(),
});

/** 档案保存入参类型 */
export type ExternalTargetUpsertInput = z.infer<
	typeof externalTargetUpsertSchema
>;

/** 分析查询：时间范围 + 粒度 + 维度 */
export const externalCallAnalyticsSchema = z.object({
	/** 起止时间（ISO），跨度由服务层钳制 */
	startTime: z.string(),
	endTime: z.string(),
	granularity: z.enum(["hour", "day", "week"]).default("day"),
	/** 下钻维度 */
	groupBy: z
		.enum(["system", "operation", "errorKind", "source"])
		.default("system"),
	/** 只看某个外部系统 */
	system: z.string().max(100).optional(),
});

/** 分析查询入参类型 */
export type ExternalCallAnalyticsParams = z.infer<
	typeof externalCallAnalyticsSchema
>;

/** Demo 调试台：单次调用 */
export const demoCallSchema = z.object({
	/** 预设结果形态 */
	outcome: z.enum([
		"success",
		"http_4xx",
		"http_5xx",
		"rate_limit",
		"timeout",
		"network",
		"slow",
		"large",
	]),
	capture: externalCaptureSchema.optional(),
});

/** Demo 调试台：多步链路 */
export const demoChainSchema = z.object({
	/** 让第几步失败（1 起，0 表示全成功） */
	failAt: z.number().int().min(0).max(3).default(0),
	/** 失败后中断链路还是继续（continue 会留下 skipped 步骤） */
	failMode: z.enum(["abort", "continue"]).default("abort"),
});

/** Demo 调试台：流式观测 */
export const demoStreamSchema = z.object({
	mode: z.enum(["success", "fail", "abandon"]),
});
