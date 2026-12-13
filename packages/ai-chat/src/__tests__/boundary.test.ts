/**
 * 包边界守门：ai-chat 的服务端层不得引入 React / UI 依赖
 *
 * `types` / `server` 是服务端与 DB 可引用的零框架层；
 * `react` 子路径内聚 antd 视图（本包不做 headless UI 拆分），只允许客户端引用。
 * 全包禁止依赖 `@fsdx/ui-*` 与 `#/`（UI 组件库与 app 私有路径都不属于本包）。
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const PACKAGE_ROOT = join(import.meta.dirname, "..", "..");
const SOURCE_ROOT = join(PACKAGE_ROOT, "src");

/** 任何子路径都不允许的依赖 */
const FORBIDDEN_ANYWHERE = ["@fsdx/ui-spa", "@fsdx/ui-ssr"];

/** 零框架子路径额外禁止（含 antd / icons / dayjs） */
const PURE_DIRS = ["types", "server"];
const PURE_FORBIDDEN = [
	"react",
	"react-dom",
	"@tanstack/ai-react",
	"antd",
	"@ant-design/icons",
	"dayjs",
];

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

function findForbidden(source: string, forbidden: readonly string[]): string[] {
	const hits: string[] = [];
	for (const match of source.matchAll(IMPORT_PATTERN)) {
		const specifier = match[1] ?? match[2] ?? match[3] ?? match[4];
		if (!specifier) continue;
		if (
			forbidden.some(
				(item) => specifier === item || specifier.startsWith(`${item}/`),
			)
		) {
			hits.push(specifier);
		}
	}
	return hits;
}

describe("ai-chat 包边界", () => {
	it("全子路径不引用 @fsdx/ui-* 组件库", () => {
		const violations: string[] = [];
		for (const file of collectFiles(SOURCE_ROOT)) {
			const hits = findForbidden(
				readFileSync(file, "utf8"),
				FORBIDDEN_ANYWHERE,
			);
			if (hits.length > 0) {
				violations.push(`${relative(PACKAGE_ROOT, file)} → ${hits.join(", ")}`);
			}
		}
		expect(violations).toEqual([]);
	});

	for (const dir of PURE_DIRS) {
		it(`${dir} 子路径不引用 React / antd / TanStack AI`, () => {
			const violations: string[] = [];
			for (const file of collectFiles(join(SOURCE_ROOT, dir))) {
				const hits = findForbidden(readFileSync(file, "utf8"), PURE_FORBIDDEN);
				if (hits.length > 0) {
					violations.push(
						`${relative(PACKAGE_ROOT, file)} → ${hits.join(", ")}`,
					);
				}
			}
			expect(violations).toEqual([]);
		});
	}

	it("不引用 app 私有目录（#/ 协议）", () => {
		const violations: string[] = [];
		for (const file of collectFiles(SOURCE_ROOT)) {
			if (/from\s+["']#\//.test(readFileSync(file, "utf8"))) {
				violations.push(relative(PACKAGE_ROOT, file));
			}
		}
		expect(violations).toEqual([]);
	});
});
