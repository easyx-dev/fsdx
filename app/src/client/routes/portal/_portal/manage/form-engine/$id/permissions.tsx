/**
 * 表单权限配置：字段级权限（读/写/隐藏）与数据权限（行级范围）
 *
 * 服务端按客户端角色计算并下发，这里只负责配置；保存为整表替换语义。
 */
import { message } from "@fsdx/ui-spa/antd-static";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	Button,
	Input,
	Select,
	Space,
	Table,
	Tabs,
	Tag,
	Typography,
} from "antd";
import { useMemo, useState } from "react";
import { PortalPage } from "#/client/components/portal";
import {
	getManageFormPermissionInitSFn,
	saveManageDataPermissionsSFn,
	saveManageFieldPermissionsSFn,
} from "#/client/sfns/form-engine-manage.functions";
import { sfnUnwrap } from "#/utils/sfn-error";
export const Route = createFileRoute(
	"/portal/_portal/manage/form-engine/$id/permissions",
)({
	// loader 内错误交由路由 errorComponent 兜底
	loader: async ({ params }) =>
		getManageFormPermissionInitSFn({ data: { id: params.id } }),
	component: ManagePermissionsPage,
});

type Access = "read" | "write" | "hidden";
type Scope = "all" | "dept" | "dept_and_children" | "self" | "custom_depts";

const SCOPE_LABELS: Record<Scope, string> = {
	all: "全部数据",
	self: "本人相关（我提交/我负责）",
	dept: "本部门",
	dept_and_children: "本部门及下级",
	custom_depts: "指定部门",
};

function ManagePermissionsPage() {
	const { definition, fields, fieldPermissions, dataPermissions, roles } =
		Route.useLoaderData();
	const [roleId, setRoleId] = useState<string | undefined>(roles[0]?.id);
	const [accessMap, setAccessMap] = useState<
		Record<string, Record<string, Access>>
	>(() => {
		const map: Record<string, Record<string, Access>> = {};
		for (const item of fieldPermissions) {
			map[item.roleId] = map[item.roleId] ?? {};
			map[item.roleId][item.fieldKey] = item.access as Access;
		}
		return map;
	});
	const [scopeMap, setScopeMap] = useState<
		Record<string, { scope: Scope; customDeptIds?: string[] }>
	>(() => {
		const map: Record<string, { scope: Scope; customDeptIds?: string[] }> = {};
		for (const item of dataPermissions) {
			map[item.roleId] = {
				scope: item.scope as Scope,
				customDeptIds: item.customDeptIds ?? undefined,
			};
		}
		return map;
	});
	const [saving, setSaving] = useState(false);

	const currentAccess = useMemo(
		() => (roleId ? (accessMap[roleId] ?? {}) : {}),
		[accessMap, roleId],
	);
	const currentScope = roleId ? scopeMap[roleId] : undefined;

	const saveFields = async () => {
		if (!roleId) {
			message.warning("请选择角色");
			return;
		}
		setSaving(true);
		const items = Object.entries(accessMap).flatMap(([id, map]) =>
			Object.entries(map).map(([fieldKey, access]) => ({
				roleId: id,
				fieldKey,
				access,
			})),
		);
		const [, err] = await sfnUnwrap(
			saveManageFieldPermissionsSFn({
				data: { definitionId: definition.id, items },
			}),
			{ error: "保存字段权限失败" },
		);
		setSaving(false);
		if (err) return;
		message.success("字段权限已保存");
	};

	const saveScope = async () => {
		if (!roleId) {
			message.warning("请选择角色");
			return;
		}
		setSaving(true);
		const items = Object.entries(scopeMap).map(([id, value]) => ({
			roleId: id,
			scope: value.scope,
			customDeptIds: value.customDeptIds,
		}));
		const [, err] = await sfnUnwrap(
			saveManageDataPermissionsSFn({
				data: { definitionId: definition.id, items },
			}),
			{ error: "保存数据权限失败" },
		);
		setSaving(false);
		if (err) return;
		message.success("数据权限已保存");
	};

	return (
		<PortalPage>
			<div>
				<div className="mb-4 flex items-start justify-between gap-3">
					<div>
						<Typography.Title level={4} style={{ marginBottom: 4 }}>
							权限配置 · {definition.name}
						</Typography.Title>
						<Typography.Text type="secondary">
							多角色按最宽松合并；未配置的字段默认「可写」，未配置数据范围按「全部」处理
						</Typography.Text>
					</div>
					<Link to="/portal/manage/form-engine">
						<Button>返回列表</Button>
					</Link>
				</div>

				<Space size={8} style={{ marginBottom: 12 }}>
					<Typography.Text>角色</Typography.Text>
					<Select
						style={{ width: 220 }}
						placeholder="选择客户端角色"
						value={roleId}
						onChange={setRoleId}
						options={roles.map((role) => ({
							value: role.id,
							label: role.name,
						}))}
					/>
					<Tag>{fields.length} 个字段</Tag>
				</Space>

				<Tabs
					items={[
						{
							key: "fields",
							label: "字段级权限",
							children: (
								<Space
									orientation="vertical"
									size={12}
									style={{ width: "100%" }}
								>
									<Table
										size="small"
										pagination={false}
										rowKey="key"
										dataSource={fields}
										columns={[
											{
												title: "字段",
												dataIndex: "label",
												key: "label",
												width: 260,
												ellipsis: true,
											},
											{
												title: "key",
												dataIndex: "key",
												key: "key",
												width: 200,
												render: (key: string) => (
													<Typography.Text code>{key}</Typography.Text>
												),
											},
											{
												title: "访问级别",
												key: "access",
												width: 180,
												render: (_: unknown, record: { key: string }) => (
													<Select
														style={{ width: 150 }}
														value={currentAccess[record.key] ?? "write"}
														onChange={(value: Access) => {
															if (!roleId) return;
															setAccessMap((prev) => ({
																...prev,
																[roleId]: {
																	...(prev[roleId] ?? {}),
																	[record.key]: value,
																},
															}));
														}}
														options={[
															{ value: "write", label: "可写" },
															{ value: "read", label: "只读" },
															{ value: "hidden", label: "隐藏" },
														]}
													/>
												),
											},
										]}
									/>
									<Button
										type="primary"
										loading={saving}
										onClick={() => void saveFields()}
									>
										保存字段权限
									</Button>
								</Space>
							),
						},
						{
							key: "data",
							label: "数据权限",
							children: (
								<Space
									orientation="vertical"
									size={12}
									style={{ width: "100%" }}
								>
									<Space size={8}>
										<Typography.Text>数据范围</Typography.Text>
										<Select
											style={{ width: 240 }}
											value={currentScope?.scope ?? "all"}
											onChange={(value: Scope) => {
												if (!roleId) return;
												setScopeMap((prev) => ({
													...prev,
													[roleId]: { ...(prev[roleId] ?? {}), scope: value },
												}));
											}}
											options={Object.entries(SCOPE_LABELS).map(
												([value, label]) => ({
													value,
													label,
												}),
											)}
										/>
									</Space>
									{currentScope?.scope === "custom_depts" && (
										<Space size={8} style={{ width: "100%" }}>
											<Typography.Text>部门 id（逗号分隔）</Typography.Text>
											<Input
												style={{ width: 480 }}
												value={(currentScope.customDeptIds ?? []).join(",")}
												onChange={(event) => {
													if (!roleId) return;
													const ids = event.target.value
														.split(",")
														.map((id) => id.trim())
														.filter(Boolean);
													setScopeMap((prev) => ({
														...prev,
														[roleId]: {
															scope: "custom_depts",
															customDeptIds: ids,
														},
													}));
												}}
											/>
										</Space>
									)}
									<Button
										type="primary"
										loading={saving}
										onClick={() => void saveScope()}
									>
										保存数据权限
									</Button>
								</Space>
							),
						},
					]}
				/>
			</div>
		</PortalPage>
	);
}
