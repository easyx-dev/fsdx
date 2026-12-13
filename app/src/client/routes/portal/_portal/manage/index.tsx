/**
 * 表单管理入口：统一收到列表页（侧栏导航指向 /portal/manage）
 */
import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/portal/_portal/manage/")({
	beforeLoad: () => {
		throw redirect({ to: "/portal/manage/form-engine" });
	},
});
