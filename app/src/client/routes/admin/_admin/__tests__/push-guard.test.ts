/**
 * 推送模块的对外暴露守门：所有 Server Function 必须经管理端鉴权
 *
 * 渠道行里带明文凭据（`secret`，见 docs/push-system.md DR-1），因此推送模块**不允许出现
 * 未加 guard 的接口**：漏一个就等于把 SMTP 密码 / AccessKey / 机器人加签密钥放到公网可读。
 * 这里扫描 SFn 文件，任何 `.middleware([...])` 都必须以 adminPermGuard / adminAuthGuard 开头，
 * 且每个 `createServerFn(` 都要配一个 middleware。
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** 待守门的 SFn 文件（推送模块的全部对外接口） */
const SFN_FILES = [
	"app/src/client/routes/admin/_admin/push/-mods/push.functions.ts",
];

/** 仓库根目录（本源文件位于 app/src/client/routes/admin/_admin/__tests__） */
const REPO_ROOT = fileURLToPath(
	new URL("../../../../../../../", import.meta.url),
);

describe("推送模块的接口鉴权", () => {
	it.each(SFN_FILES)("%s 的每个 SFn 都带管理端 guard", (relative) => {
		const source = readFileSync(`${REPO_ROOT}${relative}`, "utf8");
		const middlewareCalls = [
			...source.matchAll(/\.middleware\(\[([^\]]*)\]\)/g),
		];

		expect(middlewareCalls.length).toBeGreaterThan(0);
		for (const call of middlewareCalls) {
			const guard = call[1].trim();
			expect(guard).toMatch(/^(adminPermGuard|adminAuthGuard)\(/);
		}
	});

	it.each(SFN_FILES)("%s 的 SFn 数量与 middleware 数量一致", (relative) => {
		const source = readFileSync(`${REPO_ROOT}${relative}`, "utf8");
		const sfnCount = [...source.matchAll(/createServerFn\(/g)].length;
		const middlewareCount = [...source.matchAll(/\.middleware\(\[/g)].length;

		expect(sfnCount).toBeGreaterThan(0);
		expect(middlewareCount).toBe(sfnCount);
	});
});
