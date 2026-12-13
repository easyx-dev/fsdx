/**
 * 渲染器上下文：把宿主注入的能力（引用源运行时、字典选项、上传适配器、媒体能力、
 * 字段级权限、预解析引用标签）统一收口，避免逐层透传 props。
 *
 * 使用 React context 而非模块级单例：同一页面可能同时渲染「管理端编辑」与
 * 「只读详情预览」两套不同配置的表单，全局态会导致相互污染。
 */

import type { RichEditorMedia } from "@fsdx/ui-spa/editor";
import type { FetchFiles, UploadFileFn } from "@fsdx/ui-spa/upload";
import { createContext, useContext } from "react";
import type { FieldAccess } from "../schema";
import type { FormOption } from "../schema/form.types";
import type { FormEngineRuntime, RefSearchParams } from "../schema/reference";

/** 上传适配器：表单引擎只声明所需能力，具体实现（SFn/接口）由宿主注入 */
export interface FormFileAdapter {
	uploadFile: UploadFileFn;
	fetchFiles: FetchFiles;
	readUrl: (id: string) => string;
}

/** 渲染器上下文值 */
export interface FormRendererContextValue {
	/** 引用源运行时；缺失时引用字段降级为只读文本 */
	runtime?: FormEngineRuntime;
	/** 字典选项：dictKey → 选项（由宿主一次性取回，避免逐字段请求） */
	dictOptions?: Readonly<Record<string, readonly FormOption[]>>;
	/** 预解析的 refId → 标签（实例快照或批量解析结果） */
	refLabels?: Readonly<Record<string, string>>;
	/** 字段级权限；缺省视为全部可写 */
	fieldAccess?: Readonly<Record<string, FieldAccess>>;
	/** 上传适配器 */
	fileAdapter?: FormFileAdapter;
	/** 富文本媒体能力 */
	media?: RichEditorMedia;
	/** 引用搜索的额外入口（不走 runtime 时的覆盖实现） */
	searchReferences?: (
		source: string,
		params: RefSearchParams,
	) => Promise<unknown>;
	/** 整体禁用（如只读详情） */
	disabled?: boolean;
}

export const FormRendererContext = createContext<FormRendererContextValue>({});

export function useFormRendererContext(): FormRendererContextValue {
	return useContext(FormRendererContext);
}

/** 取某字段的生效访问级别：缺省 writable */
export function resolveFieldAccess(
	context: FormRendererContextValue,
	fieldKey: string,
): FieldAccess {
	return context.fieldAccess?.[fieldKey] ?? "write";
}
