/**
 * 上传前图片压缩：策略判定（跳过条件）与引擎结果取舍
 * 引擎为浏览器 wasm，测试中以 mock 替代；魔数嗅探用包内真实实现
 */
import { IMAGE_LIMITS } from "@easyx/image-toolkit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({
	configureImageEngine: vi.fn(),
	transformImage: vi.fn(),
}));

vi.mock("@easyx/image-toolkit/ui", () => engine);

import {
	compressImageForUpload,
	withImageCompression,
} from "../image-compress";

/** 构造能被真实嗅探识别的 PNG 容器头（尺寸写在 IHDR 中），可选填充至指定长度 */
function pngFile(width: number, height: number, name = "照片.png"): File {
	const bytes = new Uint8Array(24);
	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
	bytes.set([0, 0, 0, 13], 8);
	bytes.set([0x49, 0x48, 0x44, 0x52], 12);
	const view = new DataView(bytes.buffer);
	view.setUint32(16, width);
	view.setUint32(20, height);
	return new File([bytes], name, { type: "image/png" });
}

/** APNG：签名 + IHDR + acTL 块 */
function apngFile(): File {
	const bytes = new Uint8Array(53);
	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
	// IHDR：长度 13，宽高 800×600
	bytes.set([0, 0, 0, 13], 8);
	bytes.set([0x49, 0x48, 0x44, 0x52], 12);
	const view = new DataView(bytes.buffer);
	view.setUint32(16, 800);
	view.setUint32(20, 600);
	// acTL：长度 8，位于首个 IDAT 之前
	bytes.set([0, 0, 0, 8], 33);
	bytes.set([0x61, 0x63, 0x54, 0x4c], 37);
	return new File([bytes], "动图.png", { type: "image/png" });
}

/** 构造 WebP：chunk 为 VP8X（扩展头，可带动画标志）或 VP8 （静态帧） */
function webpFile(animated: boolean): File {
	const bytes = new Uint8Array(32);
	bytes.set([0x52, 0x49, 0x46, 0x46], 0);
	bytes.set([0x57, 0x45, 0x42, 0x50], 8);
	const view = new DataView(bytes.buffer);
	if (animated) {
		bytes.set([0x56, 0x50, 0x38, 0x58], 12);
		view.setUint32(16, 10, true);
		bytes[20] = 0x02;
	} else {
		bytes.set([0x56, 0x50, 0x38, 0x20], 12);
		view.setUint32(16, 10, true);
		view.setUint16(26, 800, true);
		view.setUint16(28, 600, true);
	}
	return new File([bytes], animated ? "动图.webp" : "静态.webp", {
		type: "image/webp",
	});
}

/** 构造 GIF 容器头（嗅探读 6/8 字节处的小端宽高） */
function gifFile(): File {
	const bytes = new Uint8Array(12);
	bytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0);
	bytes.set([0x20, 0x00], 6);
	bytes.set([0x20, 0x00], 8);
	return new File([bytes], "动图.gif", { type: "image/gif" });
}

/** 引擎成功产出：3 字节 WebP */
function mockEngineOutput(sizeAfter = 3): void {
	engine.transformImage.mockResolvedValue({
		data: new Uint8Array(sizeAfter),
		mimeType: "image/webp",
		sizeAfter,
		sizeBefore: 1024,
	});
}

describe("compressImageForUpload", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.spyOn(console, "warn").mockImplementation(() => undefined);
		mockEngineOutput();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("非图片文件原样返回且不加载引擎", async () => {
		const file = new File(["hello"], "报告.txt", { type: "text/plain" });
		const result = await compressImageForUpload(file, { minBytes: 1 });

		expect(result).toBe(file);
		expect(engine.transformImage).not.toHaveBeenCalled();
	});

	it("小于体积阈值的图片原样返回", async () => {
		const file = pngFile(3000, 2000);
		const result = await compressImageForUpload(file);

		expect(result).toBe(file);
		expect(engine.transformImage).not.toHaveBeenCalled();
	});

	it("GIF 不参与转码（避免动图被压平）", async () => {
		const file = gifFile();
		const result = await compressImageForUpload(file, { minBytes: 1 });

		expect(result).toBe(file);
		expect(engine.transformImage).not.toHaveBeenCalled();
	});

	it("动图 WebP 不参与转码", async () => {
		const file = webpFile(true);
		const result = await compressImageForUpload(file, { minBytes: 1 });

		expect(result).toBe(file);
		expect(engine.transformImage).not.toHaveBeenCalled();
	});

	it("静态 WebP 正常参与转码", async () => {
		const file = webpFile(false);
		const result = await compressImageForUpload(file, { minBytes: 1 });

		expect(engine.transformImage).toHaveBeenCalled();
		expect(result.name).toBe("静态.webp");
	});

	it("APNG 不参与转码", async () => {
		const file = apngFile();
		const result = await compressImageForUpload(file, { minBytes: 1 });

		expect(result).toBe(file);
		expect(engine.transformImage).not.toHaveBeenCalled();
	});

	it("总像素超限的图原样返回（字节小也可能解码吃爆内存）", async () => {
		const file = pngFile(9000, 7000);
		const result = await compressImageForUpload(file, { minBytes: 1 });

		expect(result).toBe(file);
		expect(engine.transformImage).not.toHaveBeenCalled();
	});

	it("字节数超限的图原样返回", async () => {
		const file = new File(
			[new Uint8Array(IMAGE_LIMITS.maxInputBytes + 1)],
			"超大.png",
			{ type: "image/png" },
		);
		const result = await compressImageForUpload(file, { minBytes: 1 });

		expect(result).toBe(file);
		expect(engine.transformImage).not.toHaveBeenCalled();
	});

	it("转换成功后返回 WebP 文件名与 MIME", async () => {
		const file = pngFile(800, 600);
		const result = await compressImageForUpload(file, { minBytes: 1 });

		expect(result).not.toBe(file);
		expect(result.name).toBe("照片.webp");
		expect(result.type).toBe("image/webp");
		expect(result.size).toBe(3);
	});

	it("长边超限时下发等比缩小操作", async () => {
		const file = pngFile(3000, 2000);
		await compressImageForUpload(file, { minBytes: 1, maxDimension: 2560 });

		expect(engine.transformImage).toHaveBeenCalledWith(
			expect.any(Uint8Array),
			expect.objectContaining({
				format: "webp",
				quality: 82,
				resize: { width: 2560, height: 2560, fit: "inside" },
			}),
		);
	});

	it("长边未超限时不动尺寸", async () => {
		const file = pngFile(800, 600);
		await compressImageForUpload(file, { minBytes: 1 });

		expect(engine.transformImage).toHaveBeenCalledWith(
			expect.any(Uint8Array),
			expect.objectContaining({ resize: undefined }),
		);
	});

	it("尺寸上限非法时退化为只转格式，不缩到极限尺寸", async () => {
		await compressImageForUpload(pngFile(3000, 2000), {
			minBytes: 1,
			maxDimension: 0,
		});

		expect(engine.transformImage).toHaveBeenCalledWith(
			expect.any(Uint8Array),
			expect.objectContaining({ resize: undefined }),
		);
	});

	it("默认不剥离元数据（避免 ICC 丢失造成偏色），可按需开启", async () => {
		await compressImageForUpload(pngFile(800, 600), { minBytes: 1 });
		expect(engine.transformImage).toHaveBeenLastCalledWith(
			expect.any(Uint8Array),
			expect.objectContaining({ strip: false }),
		);

		await compressImageForUpload(pngFile(800, 600), {
			minBytes: 1,
			strip: true,
		});
		expect(engine.transformImage).toHaveBeenLastCalledWith(
			expect.any(Uint8Array),
			expect.objectContaining({ strip: true }),
		);
	});

	it("透传自定义质量", async () => {
		await compressImageForUpload(pngFile(800, 600), {
			minBytes: 1,
			quality: 60,
		});

		expect(engine.transformImage).toHaveBeenCalledWith(
			expect.any(Uint8Array),
			expect.objectContaining({ quality: 60 }),
		);
	});

	it("注入 wasm 地址时配置引擎，未注入则不覆盖", async () => {
		await compressImageForUpload(pngFile(800, 600), {
			minBytes: 1,
			wasmUrl: "https://cdn.example.com/magick.wasm",
		});
		expect(engine.configureImageEngine).toHaveBeenCalledWith({
			wasmUrl: "https://cdn.example.com/magick.wasm",
		});

		engine.configureImageEngine.mockClear();
		await compressImageForUpload(pngFile(800, 600), { minBytes: 1 });
		expect(engine.configureImageEngine).not.toHaveBeenCalled();
	});

	it("转码后反而更大时保留原文件", async () => {
		const file = pngFile(800, 600);
		mockEngineOutput(file.size + 10);
		const result = await compressImageForUpload(file, { minBytes: 1 });

		expect(result).toBe(file);
	});

	it("引擎报错时回退原文件并告警", async () => {
		const file = pngFile(800, 600);
		engine.transformImage.mockRejectedValue(new Error("wasm 加载失败"));
		const result = await compressImageForUpload(file, { minBytes: 1 });

		expect(result).toBe(file);
		expect(console.warn).toHaveBeenCalled();
	});
});

describe("withImageCompression", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.spyOn(console, "warn").mockImplementation(() => undefined);
		mockEngineOutput();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("开关关闭时原样返回上传回调", () => {
		const upload = vi.fn();
		expect(withImageCompression(upload, false)).toBe(upload);
	});

	it("开关打开时先压缩再交给上传回调", async () => {
		const upload = vi.fn().mockResolvedValue({ id: "1" });
		const wrapped = withImageCompression(upload, true, { minBytes: 1 });
		await wrapped(pngFile(800, 600), true);

		expect(upload).toHaveBeenCalledWith(
			expect.objectContaining({ name: "照片.webp", type: "image/webp" }),
			true,
		);
	});
});
