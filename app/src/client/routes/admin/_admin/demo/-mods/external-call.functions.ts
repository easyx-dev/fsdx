/**
 * Demo 调试台的 Server Function：演示与调试外部调用观测能力
 *
 * 全部场景走假传输（不出真实请求），因此可以在生产环境安全演示；
 * 权限复用 `demo:view`，不额外引入权限码。
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { adminPermGuard } from "#/middleware/admin-auth";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import {
	demoCallSchema,
	demoChainSchema,
	demoStreamSchema,
} from "#/services/external-call/external-call.schemas";
import {
	getDemoSnapshot,
	runDemoCall,
	runDemoChain,
	runDemoStream,
} from "#/services/external-call/external-call-demo.server";

/** 单次调用演示 */
export const runDemoCallSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.DEMO_VIEW)])
	.validator(demoCallSchema)
	.handler(async ({ data }) => runDemoCall(data));

/** 多步链路演示 */
export const runDemoChainSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.DEMO_VIEW)])
	.validator(demoChainSchema)
	.handler(async ({ data }) => runDemoChain(data));

/** 流式观测演示 */
export const runDemoStreamSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.DEMO_VIEW)])
	.validator(demoStreamSchema)
	.handler(async ({ data }) => runDemoStream(data.mode));

/** 回读落库后的快照与尝试（验证脱敏与采集级别） */
export const getDemoSnapshotSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.DEMO_VIEW)])
	.validator(z.object({ callId: z.string().optional() }))
	.handler(async ({ data }) => getDemoSnapshot(data.callId));
