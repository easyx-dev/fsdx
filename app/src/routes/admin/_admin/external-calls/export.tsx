/**
 * 外部调用记录 CSV 导出（Server Route）
 *
 * 与列表页共用同一套筛选参数，避免「页面筛出来的」和「导出的」不一致；
 * 上限 1 万行，超出的范围需缩小时间窗再导。
 */
import { createFileRoute } from "@tanstack/react-router";
import { adminPermRouteGuard } from "#/middleware/admin-auth";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import { createFileDownloadResponse } from "#/services/download/download.server";
import { exportExternalCallsCsv } from "#/services/external-call/external-call.server";

export const Route = createFileRoute("/admin/_admin/external-calls/export")({
	server: {
		middleware: [adminPermRouteGuard(ADMIN_PERMISSIONS.EXTERNAL_CALL_EXPORT)],
		handlers: {
			GET: async ({ request }) => {
				const url = new URL(request.url);
				const read = (key: string) => url.searchParams.get(key) ?? undefined;
				const { csv, truncated } = await exportExternalCallsCsv({
					status: read("status") as never,
					system: read("system"),
					source: read("source"),
					errorKind: read("errorKind") as never,
					keyword: read("keyword"),
					traceId: read("traceId"),
					startTime: read("startTime"),
					endTime: read("endTime"),
				});
				const stamp = new Date().toISOString().slice(0, 19).replaceAll(":", "");
				// 行数被截断时在文件名上标注，避免误以为导出了全量
				const suffix = truncated ? "-truncated" : "";
				return createFileDownloadResponse(csv, {
					filename: `external-calls-${stamp}${suffix}.csv`,
					mimeType: "text/csv; charset=utf-8",
					disposition: "attachment",
				});
			},
		},
	},
});
