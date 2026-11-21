/**
 * 验证码默认选项与字体加载
 */
import type { Font } from "opentype.js";
import * as opentypeNs from "opentype.js";
import { FONT_BASE64 } from "./font-data";

// opentype.js v2 有两种产物：ESM 构建只有命名导出，CJS 构建同时把 API 挂在 default 上。
// 统一按「有 default 用 default，否则用命名空间」解析，不依赖 import.meta.env.DEV——
// 该常量在测试与 dev 预打包两种路径下的取值不同，按它分支会在其中一侧取到 undefined。
// 经变量中转而非直接读 `opentypeNs.default`：直接读会让打包器报「该模块无 default 导出」。
const opentypeModule: typeof opentypeNs & { default?: typeof opentypeNs } =
	opentypeNs;
const opentype = opentypeModule.default ?? opentypeModule;

// 字体解析是纯 CPU 开销，模块级单例复用解析结果，避免每次生成验证码重复解析
const fontBuffer = Buffer.from(FONT_BASE64, "base64").buffer as ArrayBuffer;
const font = opentype.parse(fontBuffer) as Font;

/** 默认字符集：排除易混淆字符（0/O、1/I/l） */
const charPreset = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

const defaultOptions = {
	width: 150,
	height: 50,
	noise: 1,
	color: false,
	background: "",
	size: 4,
	ignoreChars: "",
	fontSize: 56,
	charPreset,
	font,
	ascender: font.ascender,
	descender: font.descender,
	truncateLineProbability: 0.5,
	truncateCurveProbability: 0.5,
	truncateCurvePositionMin: 0.4,
	truncateCurvePositionMax: 0.6,
};

/**
 * 验证码默认选项，只读：禁止调用方改写全局默认值
 * （生成时由 createCaptcha 与本对象做浅拷贝合并，合法定制走 userOptions 入参）
 */
const options: Readonly<typeof defaultOptions> = defaultOptions;

export { font, options };
