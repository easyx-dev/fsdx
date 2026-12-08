import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig, type PluginOption } from "vite";

/** 应用版本号（来自 app/package.json，构建时注入 __APP_VERSION__） */
const appVersion = (
	JSON.parse(
		readFileSync(new URL("./package.json", import.meta.url), "utf8"),
	) as { version: string }
).version;

const config = defineConfig({
	resolve: { tsconfigPaths: true },
	// @easyx/image-toolkit 以 `new Worker(new URL('./engine/worker.js', import.meta.url))`
	// 与 `new URL('./engine/magick.wasm', import.meta.url)` 静态引用引擎资源，
	// 需由 Vite 处理其 dist 产物；npm 依赖默认会被预打包导致资源丢失，故排除
	optimizeDeps: { exclude: ["@easyx/image-toolkit"] },
	define: {
		__APP_VERSION__: JSON.stringify(appVersion),
	},
	plugins: [
		devtools(),
		tailwindcss(),
		tanstackStart({
			router: {
				routesDirectory: "client/routes",
				routeFileIgnorePattern: "\\.(functions|server|schemas)\\.ts$|__tests__",
			},
			importProtection: {
				// 边界违规以构建失败暴露，不降级为运行时 mock
				behavior: "error",
				// 框架装配与 SFn 桥梁按约定静态引用服务端层，不属视图层越界：
				// start.ts 静态注册中间件（同构进客户端模块图，中间件仅服务端执行）；
				// *.functions.ts 的 handler 由 createServerFn 编译时拆入服务端 chunk
				ignoreImporters: ["**/start.ts", "**/*.functions.ts"],
				client: {
					// 服务端专属依赖：客户端误引即构建失败（captcha 引擎等服务端文件依赖 opentype.js + Buffer）；
					// node:crypto 覆盖「中间件经 start.ts 同时进入客户端模块图」这类误引（浏览器侧只会拿会抛错的空壳）
					specifiers: [
						"bcryptjs",
						"drizzle-orm",
						"openai",
						"opentype.js",
						"node:crypto",
						// 服务端专属目录（逐条列举，因为服务端与共享物同在 src/ 根）：
						// 共享物（#/utils、#/constants、#/types、#/permissions、#/i18n 等）不在其中，视图层可正常引用
						"#/services/**",
						"#/shared-services/**",
						"#/db",
						"#/db/**",
						"#/middleware/**",
						"#/bootstrap",
					],
				},
			},
		}),
		viteReact(),
		// Nitro 仅负责打包，server.ts 由 Nitro 自动检测作为 server entry
		nitro(),
		// 修复：Vite dev server 在 Sec-Fetch-Dest: image 时会将路由当作静态资源拦截，
		// 导致 <img> 标签加载图片返回 404。此插件在 Vite 内部中间件之前移除该请求头
		secFetchDestImageFix(),
	],
});

/** 开发环境修复：移除 Sec-Fetch-Dest: image 避免 Vite 内部中间件拦截 */
function secFetchDestImageFix(): PluginOption {
	return {
		name: "sec-fetch-dest-image-fix",
		configureServer(server) {
			server.middlewares.stack.unshift({
				route: "",
				handle: (
					req: IncomingMessage,
					_res: ServerResponse,
					next: () => void,
				) => {
					if (req.headers["sec-fetch-dest"] === "image") {
						delete req.headers["sec-fetch-dest"];
					}
					next();
				},
			} as never);
		},
	};
}

export default config;
