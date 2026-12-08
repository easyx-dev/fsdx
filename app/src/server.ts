/**
 * TanStack Start 服务端入口：把请求转交 SSR handler（框架按 srcDirectory 约定加载本文件）
 * 进程级初始化（迁移 / 预置数据 / 定时任务 / 优雅关闭）在 app/server.ts 调用的 bootstrap() 中完成
 */

import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

export default createServerEntry({
	fetch(request) {
		return handler.fetch(request);
	},
});
