/**
 * Vitest 测试配置
 * 继承 vite.config.ts 的路径别名和插件配置
 */

import { defineConfig } from "vitest/config";

export default defineConfig({
	define: {
		// 与 vite.config.ts 的 __APP_VERSION__ 注入保持一致，供 health 等模块测试使用
		__APP_VERSION__: JSON.stringify("0.0.0-test"),
	},
	test: {
		include: ["src/**/*.test.{ts,tsx}"],
		// 固定测试环境标识：vitest 只在 NODE_ENV 未设置时才默认 test，
		// 宿主 shell 残留的 NODE_ENV=production/development 会让被测代码误走对应分支（Cookie Secure、日志级别等）。
		// 放配置而非脚本前缀：脚本前缀不跨平台（Windows cmd 下 `NODE_ENV=x cmd` 直接失败）。
		env: {
			NODE_ENV: "test",
			DATABASE_URL: "postgres://test:test@localhost:5432/testdb",
		},
		// 列工厂等测试经组件桶间接引入编辑器依赖（内部含 CSS 子路径导入），
		// 需交由 Vite 转换，不能按 Node 外部依赖直载
		server: {
			deps: {
				inline: [/@easyx\//],
			},
		},
		// 路径别名通过 vite.config.ts 的 resolve.tsconfigPaths 继承
	},
});
