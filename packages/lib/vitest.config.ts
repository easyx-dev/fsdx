/**
 * Vitest 测试配置：core 包独立跑测试
 */
import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include: ["src/**/*.test.{ts,tsx}"],
		// 固定测试环境标识，抵消宿主 shell 残留的 NODE_ENV（详见 app/vitest.config.ts）
		env: { NODE_ENV: "test" },
	},
});
