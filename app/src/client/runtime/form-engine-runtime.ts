/**
 * 浏览器侧表单运行时：引用源搜索与标签解析经 Server Function 完成
 *
 * 门户是当前唯一的表单界面，因此只保留一套客户端运行时（引用接口走 clientAuthGuard）；
 * 管理端不再承载表单页面，引用源的管理端实现仍留在服务端供设计校验与 AI 契约使用。
 * 本模块不含浏览器专有 API，可被路由模块静态引用；只能在客户端渲染路径中调用。
 */

import {
	createFormEngineRuntime,
	DEFAULT_FUNCTION_REGISTRY,
	type FormEngineRuntime,
	type RefOption,
	type RefSearchParams,
} from "@fsdx/form-engine/schema";
import {
	getPortalReferenceLabelsSFn,
	searchPortalReferenceOptionsSFn,
} from "#/client/sfns/form-engine-portal.functions";

/** 引用源的客户端适配器：搜索与回显都走门户 SFn */
function createSource(key: string, label: string, multiple = false) {
	return {
		key,
		label,
		multiple,
		search: async (params: RefSearchParams): Promise<RefOption[]> =>
			searchPortalReferenceOptionsSFn({
				data: {
					source: key,
					keyword: params.keyword,
					page: params.page,
					pageSize: params.pageSize,
					formCode: params.formCode,
				},
			}),
		resolveLabels: async (
			refIds: readonly string[],
			ctx?: { formCode?: string },
		): Promise<RefOption[]> =>
			getPortalReferenceLabelsSFn({
				data: {
					source: key,
					refIds: [...refIds],
					formCode: ctx?.formCode,
				},
			}),
	};
}

/** 引用源无状态，构建一次即可 */
let cached: FormEngineRuntime | null = null;

/** 门户运行时（填写页 / 详情 / 筛选） */
export function getPortalFormRuntime(): FormEngineRuntime {
	cached ??= createFormEngineRuntime({
		references: [
			createSource("user", "用户", true),
			createSource("dept", "部门"),
			createSource("org", "组织"),
			createSource("form", "表单记录"),
		],
		functions: DEFAULT_FUNCTION_REGISTRY,
	});
	return cached;
}
