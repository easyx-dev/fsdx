/**
 * Vitest 测试配置：form-engine 包独立跑测试
 * schema / ai 层为纯逻辑，无需 DOM；视图层测试由宿主应用覆盖
 */
import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include: ["src/**/*.test.{ts,tsx}"],
		// 固定测试环境标识，抵消宿主 shell 残留的 NODE_ENV（详见 app/vitest.config.ts）
		env: { NODE_ENV: "test" },
	},
});
