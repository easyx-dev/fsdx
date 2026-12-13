/**
 * 包边界守门：纯逻辑入口不得引入视图层依赖
 *
 * schema / ai 会被服务端发布校验、AI 契约派生与查询翻译引用，
 * 一旦引入 React、antd 或图编辑库，服务端 bundle 就会拖进浏览器运行时。
 *
 * 判定用白名单而非黑名单：黑名单只能拦住写出来的包名，拦不住
 * 「相对路径跨桶」（`schema/x.ts` → `../antd/y`）与「同包自引用」，因此
 * 这里规定每个纯逻辑桶只能引固定几个外部包 + 桶内相对路径（不得出桶）。
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const PACKAGE_ROOT = join(import.meta.dirname, "..", "..");
const SOURCE_ROOT = join(PACKAGE_ROOT, "src");

/** 需要守门的纯逻辑目录 */
const PURE_DIRS = ["schema", "ai"];

/** 纯逻辑目录允许引用的外部包（前缀匹配） */
const ALLOWED_PACKAGES = ["zod", "@fsdx/lib/expression"];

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

const IMPORT_PATTERN =
	/from\s+["']([^"']+)["']|import\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|require\(\s*["']([^"']+)["']\s*\)/g;

function listSpecifiers(source: string): string[] {
	const out: string[] = [];
	for (const match of source.matchAll(IMPORT_PATTERN)) {
		const specifier = match[1] ?? match[2] ?? match[3] ?? match[4];
		if (specifier) out.push(specifier);
	}
	return out;
}

/** 相对导入是否越出本桶（`../` 开头或指向包内其它桶） */
function escapesPureDir(file: string, specifier: string): boolean {
	if (!specifier.startsWith(".")) return false;
	const target = resolve(file, "..", specifier);
	const relativeToSource = relative(SOURCE_ROOT, target);
	return (
		relativeToSource.startsWith("..") || !/^(schema|ai)/.test(relativeToSource)
	);
}

/** 找出不合法的导入来源 */
function findViolations(file: string, source: string): string[] {
	const hits: string[] = [];
	for (const specifier of listSpecifiers(source)) {
		// 测试替身（vitest）在测试文件内，此处不涉及
		if (specifier === "vitest") continue;
		if (specifier.startsWith("#/")) {
			hits.push(specifier);
			continue;
		}
		if (specifier.startsWith(".")) {
			if (escapesPureDir(file, specifier)) hits.push(specifier);
			continue;
		}
		if (
			!ALLOWED_PACKAGES.some(
				(allowed) =>
					specifier === allowed || specifier.startsWith(`${allowed}/`),
			)
		) {
			hits.push(specifier);
		}
	}
	return hits;
}

describe("approval 包边界", () => {
	for (const dir of PURE_DIRS) {
		const root = join(SOURCE_ROOT, dir);
		it(`${dir} 只依赖 zod / @fsdx/lib/expression 与桶内相对路径`, () => {
			const files = existsSync(root) ? collectFiles(root) : [];
			const violations: string[] = [];
			for (const file of files) {
				const hits = findViolations(file, readFileSync(file, "utf8"));
				if (hits.length > 0) {
					violations.push(
						`${relative(PACKAGE_ROOT, file)} → ${hits.join(", ")}`,
					);
				}
			}
			expect(violations).toEqual([]);
		});
	}

	it("纯逻辑桶的源码文件类型不含 JSX", () => {
		const jsxFiles = PURE_DIRS.flatMap((dir) =>
			existsSync(join(SOURCE_ROOT, dir))
				? collectFiles(join(SOURCE_ROOT, dir))
				: [],
		).filter((file) => extname(file) === ".tsx");
		expect(jsxFiles.map((file) => relative(PACKAGE_ROOT, file))).toEqual([]);
	});
});
