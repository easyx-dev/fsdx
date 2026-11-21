/**
 * 埋点分类守门：常量表与代码里用到的事件名、属性键必须已在预置清单中登记
 *
 * 服务端对未注册的名字/键是**静默丢弃整条事件**（`isTrackEventNameRegistered` /
 * `isTrackPropertyKeyRegistered` 不通过即 `return`），写错一个字母不报错，只有上线后
 * 从数据里看不见才知道。此处扫描上报调用点，把这类笔误变成测试失败。
 *
 * 局限：只覆盖字面量。事件名与属性键若来自变量或展开（`...extra`），静态扫描看不见，
 * 需靠上报侧的强类型约束；这条测试挡的是最常见的手写笔误。
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
	TRACK_EVENTS,
	TRACK_PROPERTIES,
	TRACK_SOURCES,
	TRACK_TARGETS,
} from "#/services/track/track.constants";
import { PRESET_EVENTS, PRESET_PROPERTIES } from "#/services/track/track.meta";

/** 扫描根：app/src（本源文件位于 app/src/services/track/__tests__） */
const SOURCE_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** 客户端上报：track("Name", { ... }) */
const CLIENT_CALL = /track\(\s*"([A-Za-z][A-Za-z0-9_]*)"/g;
/** 客户端上报的属性对象：track("Name", 之后的第一个对象字面量 */
const CLIENT_PROPS = /\btrack\(\s*"[^"]+"\s*,\s*\{/g;
/** 服务端上报：trackServerEvent({ ... name: "Name" ... }) */
const SERVER_CALL =
	/trackServerEvent\(\{[\s\S]{0,400}?name:\s*"([A-Za-z][A-Za-z0-9_]*)"/g;
/** 服务端上报的参数对象 / 其中的 properties 段 */
const SERVER_PROPS = /\btrackServerEvent\(\s*\{/g;
const PROPS_FIELD = /\bproperties\s*:\s*\{/;

/** 递归收集源码文件（跳过测试目录，避免把断言里的示例名字计入） */
function collectSources(dir: string, acc: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "__tests__" || entry.name === "node_modules") {
				continue;
			}
			collectSources(full, acc);
			continue;
		}
		if (/\.tsx?$/.test(entry.name)) acc.push(full);
	}
	return acc;
}

/** 从 `{` 所在下标开始做括号配对，返回内部文本（跳过字符串字面量，避免被引号里的括号打断） */
function objectLiteralAt(source: string, openIndex: number): string {
	let depth = 0;
	let quote: string | null = null;
	for (let i = openIndex; i < source.length; i++) {
		const ch = source[i];
		if (quote) {
			if (ch === "\\") i++;
			else if (ch === quote) quote = null;
			continue;
		}
		if (ch === '"' || ch === "'" || ch === "`") {
			quote = ch;
			continue;
		}
		if (ch === "{") depth++;
		if (ch === "}") {
			depth--;
			if (depth === 0) return source.slice(openIndex + 1, i);
		}
	}
	return source.slice(openIndex + 1);
}

/** 取对象字面量里第 0 层的键名（忽略展开与嵌套对象内部的键） */
function topLevelKeys(body: string): string[] {
	const keys: string[] = [];
	let depth = 0;
	let quote: string | null = null;
	let pending = "";
	for (let i = 0; i < body.length; i++) {
		const ch = body[i];
		if (quote) {
			if (ch === "\\") i++;
			else if (ch === quote) quote = null;
			continue;
		}
		if (ch === '"' || ch === "'" || ch === "`") {
			quote = ch;
			continue;
		}
		if (ch === "{" || ch === "[" || ch === "(") {
			depth++;
			pending = "";
			continue;
		}
		if (ch === "}" || ch === "]" || ch === ")") {
			depth--;
			pending = "";
			continue;
		}
		if (depth > 0) continue;
		if (/[A-Za-z0-9_$]/.test(ch)) {
			pending += ch;
			continue;
		}
		if (ch === ":" && pending) {
			keys.push(pending);
			pending = "";
			continue;
		}
		pending = "";
	}
	return keys;
}

/** 扫描全部上报点，返回「事件名 → 首次出现的文件」 */
function collectReportedEvents(): Map<string, string> {
	const found = new Map<string, string>();
	for (const file of collectSources(SOURCE_ROOT)) {
		const source = readFileSync(file, "utf8");
		const rel = file.replace(SOURCE_ROOT, "app/src/");
		for (const pattern of [CLIENT_CALL, SERVER_CALL]) {
			for (const match of source.matchAll(pattern)) {
				if (!found.has(match[1])) found.set(match[1], rel);
			}
		}
	}
	return found;
}

/** 扫描全部上报点，返回「属性键 → 首次出现的文件」 */
function collectReportedProperties(): Map<string, string> {
	const found = new Map<string, string>();
	for (const file of collectSources(SOURCE_ROOT)) {
		const source = readFileSync(file, "utf8");
		const rel = file.replace(SOURCE_ROOT, "app/src/");
		const collectors: string[] = [];

		// 客户端：track("Name", { ... }) 的第二个实参
		for (const match of source.matchAll(CLIENT_PROPS)) {
			collectors.push(
				objectLiteralAt(source, (match.index ?? 0) + match[0].length - 1),
			);
		}
		// 服务端：trackServerEvent({ ..., properties: { ... } }) 的 properties 段
		for (const match of source.matchAll(SERVER_PROPS)) {
			const args = objectLiteralAt(
				source,
				(match.index ?? 0) + match[0].length - 1,
			);
			const propsMatch = PROPS_FIELD.exec(args);
			if (!propsMatch) continue;
			collectors.push(
				objectLiteralAt(
					args,
					(propsMatch.index ?? 0) + propsMatch[0].length - 1,
				),
			);
		}

		for (const body of collectors) {
			for (const key of topLevelKeys(body)) {
				if (!found.has(key)) found.set(key, rel);
			}
		}
	}
	return found;
}

describe("预置清单", () => {
	it("事件名不重复", () => {
		const names = PRESET_EVENTS.map((e) => e.name);
		expect(new Set(names).size).toBe(names.length);
	});

	it("属性键不重复", () => {
		const keys = PRESET_PROPERTIES.map((p) => p.key);
		expect(new Set(keys).size).toBe(keys.length);
	});
});

describe("上报点的一致性", () => {
	it("常量表里的事件名都已登记为预置事件", () => {
		const registered = new Set(PRESET_EVENTS.map((e) => e.name));
		const unregistered = Object.values(TRACK_EVENTS).filter(
			(name) => !registered.has(name),
		);

		expect(unregistered).toEqual([]);
	});

	it("常量表里的属性键都已登记为预置属性", () => {
		const registered = new Set(PRESET_PROPERTIES.map((p) => p.key));
		const unregistered = Object.values(TRACK_PROPERTIES).filter(
			(key) => !registered.has(key),
		);

		expect(unregistered).toEqual([]);
	});

	it("交互目标与来源区域取值唯一且为 snake_case", () => {
		for (const table of [TRACK_TARGETS, TRACK_SOURCES]) {
			const values = Object.values(table);
			expect(new Set(values).size).toBe(values.length);
			for (const value of values) {
				expect(value).toMatch(/^[a-z][a-z0-9_]*$/);
			}
		}
	});

	it("代码里用到的事件名都已登记为预置事件", () => {
		const registered = new Set(PRESET_EVENTS.map((e) => e.name));
		const unregistered = [...collectReportedEvents()]
			.filter(([name]) => !registered.has(name))
			.map(([name, file]) => `${name}（${file}）`);

		expect(unregistered).toEqual([]);
	});

	it("代码里用到的属性键都已登记为预置属性", () => {
		const registered = new Set(PRESET_PROPERTIES.map((p) => p.key));
		const unregistered = [...collectReportedProperties()]
			.filter(([key]) => !registered.has(key))
			.map(([key, file]) => `${key}（${file}）`);

		expect(unregistered).toEqual([]);
	});
});
