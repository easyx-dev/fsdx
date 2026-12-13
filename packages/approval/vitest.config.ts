/**
 * Vitest 测试配置：approval 包独立跑测试
 * schema / ai 为纯逻辑；designer / antd 视图层测试由宿主应用覆盖
 */
import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include: ["src/**/*.test.{ts,tsx}"],
		env: { NODE_ENV: "test" },
	},
});
