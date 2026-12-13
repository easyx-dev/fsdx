/**
 * 开放 API 路由工厂：统一挂观测链路 + 令牌鉴权、body 校验与失败信封
 *
 * 命名空间即契约：defineUserApiRoute 只接受用户令牌（/api/user/**），
 * defineAppApiRoute 只接受应用令牌（/api/app/**）。业务体只负责取 data 与 subject。
 */

import type { z } from "zod";
import {
	type ApiSubjectContext,
	apiTokenRouteGuard,
} from "#/middleware/api-token";
import {
	openApiEndpoint,
	openApiObservability,
	recordOpenApiRequest,
} from "#/middleware/open-api-observability";
import type { ApiSubject } from "#/services/api-client/api-client.tokens.server";
import {
	apiFail,
	apiFailFromError,
	apiOk,
} from "#/services/api-client/api-response.server";

/** 业务处理入参 */
export interface OpenApiHandlerInput<TData> {
	data: TData;
	subject: ApiSubject;
	request: Request;
}

/** 业务处理函数 */
export type OpenApiHandler<TData> = (
	input: OpenApiHandlerInput<TData>,
) => Promise<unknown>;

/** 路由工厂入参 */
export interface OpenApiRouteOptions<TData> {
	schema: z.ZodType<TData>;
	handler: OpenApiHandler<TData>;
}

/** 首条校验问题的文案，便于调用方直接定位字段 */
function firstIssueMessage(error: z.ZodError): string {
	const issue = error.issues[0];
	if (!issue) return "请求参数不合法";
	const path = issue.path.join(".");
	return path ? `${path}: ${issue.message}` : issue.message;
}

/**
 * 读取 JSON body
 * 空体按空对象处理（无入参端点可 POST 不带 body）；非法 JSON 交给 schema 判非法参数
 */
async function readJsonBody(request: Request): Promise<unknown> {
	try {
		const text = await request.text();
		if (text.trim().length === 0) return {};
		return JSON.parse(text) as unknown;
	} catch {
		return undefined;
	}
}

/** 按令牌类型生成 POST 路由配置 */
function defineOpenApiRoute<TData>(
	allow: "user" | "application",
	options: OpenApiRouteOptions<TData>,
) {
	return {
		middleware: [openApiObservability, apiTokenRouteGuard({ allow })],
		handlers: {
			POST: async (ctx: {
				request: Request;
				context: unknown;
			}): Promise<Response> => {
				const { request } = ctx;
				// 中间件注入 apiSubject；框架上下文类型不含它，按注入契约收口
				const { apiSubject } = ctx.context as ApiSubjectContext;
				const endpoint = openApiEndpoint();
				const startedAt = Date.now();
				// 指标按最终响应状态判定成败（业务 4xx 不算成功）
				const finish = (response: Response): Response => {
					recordOpenApiRequest({
						endpoint,
						clientType: apiSubject.clientType,
						ok: response.status < 400,
						durationMs: Date.now() - startedAt,
					});
					return response;
				};

				const parsed = options.schema.safeParse(await readJsonBody(request));
				if (!parsed.success) {
					return finish(
						apiFail("INVALID_PARAMS", {
							message: firstIssueMessage(parsed.error),
						}),
					);
				}
				try {
					return finish(
						apiOk(
							await options.handler({
								data: parsed.data,
								subject: apiSubject,
								request,
							}),
						),
					);
				} catch (err) {
					return finish(apiFailFromError(err));
				}
			},
		},
	};
}

/** 用户令牌路由（/api/user/**） */
export function defineUserApiRoute<TData>(options: OpenApiRouteOptions<TData>) {
	return defineOpenApiRoute("user", options);
}

/** 应用令牌路由（/api/app/**） */
export function defineAppApiRoute<TData>(options: OpenApiRouteOptions<TData>) {
	return defineOpenApiRoute("application", options);
}
