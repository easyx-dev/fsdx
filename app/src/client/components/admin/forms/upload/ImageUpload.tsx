/**
 * 图片上传组件（app 业务壳，照片墙）
 * 基础组件在 @fsdx/ui-spa/upload，此处注入项目统一的上传与文件库查询实现
 * value / onChange 兼容 antd Form.Item 直接注入
 */
import { ImageUpload as ImageUploadBase } from "@fsdx/ui-spa/upload";
import { useMemo } from "react";
import { useAdminConfigStore } from "#/client/components/admin/stores";
import { fetchFiles, readUrl, uploadFile } from "./file-adapter";
import { withImageCompression } from "./image-compress";

interface ImageUploadProps {
	/** 文件 ID（单文件）或文件 ID 数组（多文件），兼容 Form.Item 注入 */
	value?: string | string[];
	/** 值变更回调，兼容 Form.Item 注入 */
	onChange?: (value: string | string[]) => void;
	/** 最大上传数量，默认 1 */
	maxCount?: number;
	/** 是否禁用 */
	disabled?: boolean;
	/** 接受的文件类型，默认 "image/*" */
	accept?: string;
	/** 上传为永久文件，默认 true；设为 false 则为临时文件（7 天后过期） */
	permanent?: boolean;
	/** 上传前压缩并转 WebP，默认关闭（开启后落库内容为转码结果，原始字节不留存） */
	compress?: boolean;
}

/** 图片上传（业务壳）：注入项目统一的上传/查询实现，其余属性透传基础组件 */
export function ImageUpload({ compress = false, ...props }: ImageUploadProps) {
	// 系统配置里的引擎 wasm 地址；未配置时引擎回退到包内打包资源
	const wasmUrl = useAdminConfigStore(
		(state) => state.config.image_engine_wasm_url,
	);
	const upload = useMemo(
		() => withImageCompression(uploadFile, compress, { wasmUrl }),
		[compress, wasmUrl],
	);

	return (
		<ImageUploadBase
			{...props}
			uploadFile={upload}
			fetchFiles={fetchFiles}
			readUrl={readUrl}
		/>
	);
}
