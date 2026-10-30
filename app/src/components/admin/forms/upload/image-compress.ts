/**
 * 上传前图片预处理：客户端压成 WebP
 *
 * 处理全部由 `@easyx/image-toolkit` 的 wasm 引擎在浏览器完成（服务端零图片库），
 * 引擎经动态 import 按需加载、不进主 bundle。压缩属于优化项，任何失败都回退原文件，
 * 绝不让「省流量」变成上传失败的原因。
 */
import {
	IMAGE_LIMITS,
	type ImageFormat,
	type ImageResize,
	isProcessableFormat,
	sniffImage,
} from "@easyx/image-toolkit";
import type { UploadFileFn } from "@fsdx/ui-spa/upload";

/** 不参与转码的格式：GIF 转码会把动图压平，SVG 是矢量图（不应被栅格化） */
const SKIP_FORMATS: readonly ImageFormat[] = ["gif", "svg"];

/** 默认参数：质量与图片编辑器默认一致；小图收益不抵引擎开销，直接放行 */
const DEFAULTS = {
	quality: 82,
	maxDimension: 2560,
	minBytes: 100 * 1024,
} as const;

/** PNG 签名长度，块扫描从其后开始 */
const PNG_SIGNATURE_LENGTH = 8;

/** 块头扫描上限：动图标记块必须排在像素数据之前，正常文件远小于该值 */
const MAX_CHUNK_SCAN = 16;

export interface CompressImageOptions {
	/** 引擎 wasm 地址（宿主注入；未提供时回退包内打包资源） */
	wasmUrl?: string | null;
	/** 输出质量 1-100，默认 82 */
	quality?: number;
	/** 长边像素上限，超出等比缩小，默认 2560 */
	maxDimension?: number;
	/** 小于该体积（字节）不做处理，默认 100KB */
	minBytes?: number;
	/**
	 * 是否剥离元数据（EXIF / ICC），默认 false —— 与图片编辑器默认一致
	 *
	 * 剥离能去掉 GPS 等信息并略微减小体积，但 ICC 一并丢失后宽色域源（如 Display P3 照片）
	 * 会被浏览器按 sRGB 解释，出现可见偏色，故不作为上传默认行为。
	 */
	strip?: boolean;
}

/**
 * 上传前压缩图片并转为 WebP
 *
 * 非图片、GIF / SVG / 动图（动图 WebP、APNG）、小于 `minBytes`、超出引擎输入上限、
 * 以及转码后反而更大的情况一律返回原文件对象（引用不变）。
 */
export async function compressImageForUpload(
	file: File,
	options: CompressImageOptions = {},
): Promise<File> {
	if (!file.type.startsWith("image/")) return file;

	const {
		wasmUrl,
		quality = DEFAULTS.quality,
		maxDimension = DEFAULTS.maxDimension,
		minBytes = DEFAULTS.minBytes,
		strip = false,
	} = options;
	if (file.size < minBytes) return file;

	try {
		const bytes = new Uint8Array(await file.arrayBuffer());
		// 超限输入会吃爆浏览器内存，交原图上传（服务端同样以魔数嗅探为准）
		if (bytes.length > IMAGE_LIMITS.maxInputBytes) return file;

		const meta = sniffImage(bytes);
		if (
			!meta ||
			!isProcessableFormat(meta.format) ||
			SKIP_FORMATS.includes(meta.format)
		) {
			return file;
		}

		// 字节数挡不住「体积小、像素大」的图（扁平大图、长截图），解码成 RGBA 才是内存大头
		if (
			meta.width !== null &&
			meta.height !== null &&
			meta.width * meta.height > IMAGE_LIMITS.maxInputPixels
		) {
			return file;
		}

		// 引擎只产出单帧结果，动图压平后原动画不可恢复，与 GIF 同策
		if (isAnimated(meta.format, bytes)) return file;

		const engine = await import("@easyx/image-toolkit/ui");
		if (wasmUrl) engine.configureImageEngine({ wasmUrl });

		const result = await engine.transformImage(bytes, {
			format: "webp",
			quality,
			resize: buildResize(meta.width, meta.height, maxDimension),
			strip,
		});
		if (result.sizeAfter >= file.size) return file;

		return new File([result.data.slice()], toWebpName(file.name), {
			type: result.mimeType,
			lastModified: file.lastModified,
		});
	} catch (error) {
		console.warn(
			"[image-compress] 图片压缩失败，按原图上传：",
			(error as Error).message,
		);
		return file;
	}
}

/**
 * 给上传回调叠加压缩预处理
 *
 * 开关关闭时原样返回回调，避免每次上传平白多套一层 Promise。
 */
export function withImageCompression(
	upload: UploadFileFn,
	enabled: boolean,
	options?: CompressImageOptions,
): UploadFileFn {
	if (!enabled) return upload;
	return async (file, permanent) =>
		upload(await compressImageForUpload(file, options), permanent);
}

/** 长边超限时等比缩小到上限内；尺寸未知或上限非法时不动尺寸（仍转格式） */
function buildResize(
	width: number | null,
	height: number | null,
	maxDimension: number,
): ImageResize | undefined {
	if (width === null || height === null) return undefined;
	// 上限写成 0 / 负数只会让缩放操作被引擎拒绝，退化为「不动尺寸」比静默失败更好排查
	if (!(maxDimension >= 1)) return undefined;
	if (Math.max(width, height) <= maxDimension) return undefined;

	const box = Math.min(maxDimension, IMAGE_LIMITS.maxDimension);
	return { width: box, height: box, fit: "inside" };
}

/** 动图判定：容器头嗅探看不出帧数，只能查格式专属的动画标记 */
function isAnimated(format: ImageFormat, bytes: Uint8Array): boolean {
	if (format === "webp") return isAnimatedWebp(bytes);
	if (format === "png") return isApng(bytes);
	return false;
}

/** 动图 WebP：VP8X 扩展头的 flags 第 1 位表示含动画帧 */
function isAnimatedWebp(bytes: Uint8Array): boolean {
	if (asciiAt(bytes, 12, 4) !== "VP8X") return false;
	if (bytes.length < 21) return false;
	return (bytes[20] & 0x02) !== 0;
}

/** APNG：acTL 块必须出现在首个 IDAT 之前，出现像素数据即可停止扫描 */
function isApng(bytes: Uint8Array): boolean {
	let offset = PNG_SIGNATURE_LENGTH;
	for (let i = 0; i < MAX_CHUNK_SCAN && offset + 12 <= bytes.length; i++) {
		const type = asciiAt(bytes, offset + 4, 4);
		if (type === "acTL") return true;
		if (type === "IDAT" || type === "IEND") return false;
		// 块头 8 字节 + 尾部 CRC 4 字节
		offset += 12 + readUint32BE(bytes, offset);
	}
	return false;
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
	let text = "";
	for (let i = 0; i < length; i++)
		text += String.fromCharCode(bytes[offset + i]);
	return text;
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
	return (
		((bytes[offset] << 24) |
			(bytes[offset + 1] << 16) |
			(bytes[offset + 2] << 8) |
			bytes[offset + 3]) >>>
		0
	);
}

/** 换 .webp 后缀（无后缀时直接追加），避免存储扩展名与实际内容不符 */
function toWebpName(name: string): string {
	return `${name.replace(/\.[^./\\]+$/, "")}.webp`;
}
