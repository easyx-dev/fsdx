/**
 * 退回单编辑页：发起人修改被退回的单据并重新提交
 *
 * 复用表单渲染器与门户引用运行时；提交走 approval 模块的「同实例 round+1」重提。
 */
import { FormSchemaRenderer } from "@fsdx/form-engine/antd";
import type {
	FieldAccess,
	FormSchema,
	JsonValue,
} from "@fsdx/form-engine/schema";
import { message } from "@fsdx/ui-spa/antd-static";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Alert, Button, Card, Space, Typography } from "antd";
import { useState } from "react";
import { getPortalFormRuntime } from "#/client/runtime/form-engine-runtime";
import {
	getPortalReturnedFormSFn,
	savePortalReturnedFormSFn,
	submitPortalReturnedFormSFn,
} from "#/client/sfns/approval.functions";
import { sfnUnwrap } from "#/utils/sfn-error";

export const Route = createFileRoute("/portal/_portal/instances/$id/edit")({
	loader: async ({ params }) =>
		getPortalReturnedFormSFn({ data: { instanceId: params.id } }),
	component: ReturnedFormEditPage,
});

function ReturnedFormEditPage() {
	const { instance, fieldAccess } = Route.useLoaderData();
	const navigate = useNavigate();
	const [values, setValues] = useState<Record<string, JsonValue>>(
		instance.data as Record<string, JsonValue>,
	);
	const [busy, setBusy] = useState<"save" | "submit" | null>(null);

	const persist = async (mode: "save" | "submit"): Promise<void> => {
		setBusy(mode);
		const payload = {
			instanceId: instance.id,
			definitionId: instance.definitionId,
			data: values,
		};
		const [, err] = await sfnUnwrap(
			mode === "save"
				? savePortalReturnedFormSFn({ data: payload })
				: submitPortalReturnedFormSFn({ data: payload }),
			{ error: mode === "save" ? "保存失败" : "重新提交失败" },
		);
		setBusy(null);
		if (err) return;
		message.success(mode === "save" ? "修改已保存" : "已重新提交");
		await navigate({ to: "/portal/instances" });
	};

	return (
		<Space orientation="vertical" size={16} style={{ width: "100%" }}>
			<Alert
				type="warning"
				showIcon
				message="单据已被退回，请修改后重新提交"
				description="重新提交会沿用同一条审批单据并开启新一轮，历史审批记录保留。"
			/>
			<Typography.Title level={4} style={{ marginBottom: 0 }}>
				修改单据
			</Typography.Title>
			<Card>
				<FormSchemaRenderer
					schema={instance.schemaSnapshot as FormSchema}
					values={values}
					onChange={(next) => setValues(next as Record<string, JsonValue>)}
					context={{
						runtime: getPortalFormRuntime(),
						fieldAccess: fieldAccess as Record<string, FieldAccess>,
					}}
				/>
			</Card>
			<Space>
				<Button onClick={() => void navigate({ to: "/portal/instances" })}>
					返回
				</Button>
				<Button
					loading={busy === "save"}
					disabled={busy !== null}
					onClick={() => void persist("save")}
				>
					保存修改
				</Button>
				<Button
					type="primary"
					loading={busy === "submit"}
					disabled={busy !== null}
					onClick={() => void persist("submit")}
				>
					重新提交
				</Button>
			</Space>
		</Space>
	);
}
