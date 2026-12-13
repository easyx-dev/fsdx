/**
 * 包边界守门：纯逻辑入口不得引入视图层依赖
 *
 * 一旦 schema / ai 子路径引用了 React、antd 或 @fsdx/ui-*，
 * 服务端复校验与 AI 输出校验就会把 React/antd 拖进服务端 bundle，
 * 既增加体积也让服务端代码依赖浏览器运行时。
 *
 * 这里以源码文本扫描的方式机械检查——比「靠约定」更可靠，且无需构建期插件。
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const PACKAGE_ROOT = join(import.meta.dirname, "..", "..");
/** 纯逻辑源码根目录 */
const SOURCE_ROOT = join(PACKAGE_ROOT, "src");

/** 需要守门的纯逻辑目录 */
const PURE_DIRS = ["schema", "ai"];

/** 禁止出现的导入来源 */
const FORBIDDEN_IMPORTS = [
	"react",
	"react-dom",
	"antd",
	"@fsdx/ui-spa",
	"@fsdx/ui-ssr",
];

/** 递归收集 .ts / .tsx 文件（跳过测试目录） */
function collectFiles(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir)) {
		if (entry === "__tests__" || entry === "node_modules") continue;
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) {
			collectFiles(full, out);
			continue;
		}
		if (full.endsWith(".ts") || full.endsWith(".tsx")) out.push(full);
	}
	return out;
}

/** 匹配静态与动态 import / require 的来源 */
const IMPORT_PATTERN =
	/from\s+["']([^"']+)["']|import\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|require\(\s*["']([^"']+)["']\s*\)/g;

/** 文件是否引用了被禁来源 */
function findForbidden(source: string): string[] {
	const hits: string[] = [];
	for (const match of source.matchAll(IMPORT_PATTERN)) {
		const specifier = match[1] ?? match[2] ?? match[3] ?? match[4];
		if (!specifier) continue;
		if (
			FORBIDDEN_IMPORTS.some(
				(forbidden) =>
					specifier === forbidden || specifier.startsWith(`${forbidden}/`),
			)
		) {
			hits.push(specifier);
		}
	}
	return hits;
}

describe("form-engine 包边界", () => {
	for (const dir of PURE_DIRS) {
		it(`${dir} 子路径不引用 React / antd / UI 包`, () => {
			const files = collectFiles(join(SOURCE_ROOT, dir));
			const violations: string[] = [];
			for (const file of files) {
				const hits = findForbidden(readFileSync(file, "utf8"));
				if (hits.length > 0) {
					violations.push(
						`${relative(PACKAGE_ROOT, file)} → ${hits.join(", ")}`,
					);
				}
			}
			expect(violations).toEqual([]);
		});
	}

	it("schema 不引用 app 私有目录（#/ 协议）", () => {
		const violations: string[] = [];
		for (const file of collectFiles(join(SOURCE_ROOT, "schema"))) {
			const source = readFileSync(file, "utf8");
			if (/from\s+["']#\//.test(source)) {
				violations.push(relative(PACKAGE_ROOT, file));
			}
		}
		expect(violations).toEqual([]);
	});
});
