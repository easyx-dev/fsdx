/**
 * 基座纯净度守门：app/src 与 packages 内不得出现业务域（表单引擎 / 审批 / 报表 / 待办 / 工作日历）的引用
 *
 * 基座是可派生的通用模板，业务能力一律在衍生项目侧实现；一旦基座内出现业务引用，
 * 说明分层被破（例如某基建模块反向 import 业务服务）。新增基建能力时若确有需要，
 * 应通过扩展点（bootstrap.extensions / tasks.registerTaskGroup / 各域 hooks）暴露接缝，
 * 而不是直接引用业务模块。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** 仓库根：app/src/__tests__ → 上溯三级 */
const REPO_ROOT = resolve(fileURLToPath(import.meta.url), "../../../../");

/** 被扫描目录（相对仓库根） */
const SCAN_DIRS = ["app/src", "packages"];

/** 不进入的目录 */
const SKIP_DIRS = new Set(["node_modules", "dist", ".output", "__snapshots__"]);

/** 只扫这些后缀，避免读二进制资源 */
const SCAN_EXTENSIONS = [".ts", ".tsx", ".css", ".json", ".md"];

/** 业务域引用模式：包名、服务端路径、权限码前缀 */
const FORBIDDEN = [
	"@fsdx/form-engine",
	"@fsdx/approval",
	"@fsdx/lib/workday",
	"#/services/form-engine",
	"#/services/approval",
	"#/services/report",
	"#/services/todo",
	"form-engine:",
	"approval:",
	"workday",
	"form-scope",
	"formScope",
];

/** 收集目录下所有待扫描文件 */
function collectFiles(dir: string): string[] {
	const found: string[] = [];
	for (const entry of readdirSync(dir)) {
		if (SKIP_DIRS.has(entry)) continue;
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) {
			found.push(...collectFiles(full));
			continue;
		}
		if (SCAN_EXTENSIONS.some((ext) => entry.endsWith(ext))) found.push(full);
	}
	return found;
}

describe("基座纯净度", () => {
	it("app/src 与 packages 不含业务域引用", () => {
		const offenders: string[] = [];
		for (const rel of SCAN_DIRS) {
			for (const file of collectFiles(join(REPO_ROOT, rel))) {
				// 生成物由工具维护，不参与判定；守门文件自身持有模式串，跳过
				if (
					file.endsWith("routeTree.gen.ts") ||
					file.endsWith("base-purity.test.ts")
				) {
					continue;
				}
				const content = readFileSync(file, "utf8");
				for (const token of FORBIDDEN) {
					if (content.includes(token)) {
						offenders.push(`${file.slice(REPO_ROOT.length)} → ${token}`);
					}
				}
			}
		}
		expect(offenders).toEqual([]);
	});
});
