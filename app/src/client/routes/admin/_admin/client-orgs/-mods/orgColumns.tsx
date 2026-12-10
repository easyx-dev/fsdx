/**
 * 组织管理表格列定义
 *
 * 列宽合计 120 + 180 + 100 + 100 + 340 + 270 = 1110（预算 1439）；
 * 操作项三项平铺（编辑 / 部门架构 / 删除），余宽归操作列。
 */
import { ApartmentOutlined } from "@ant-design/icons";
import { actionsWidth, COLUMN_WIDTH, TableOperate } from "@fsdx/ui-spa/table";

/** 组织表格行：由组织架构树推导（部门数与成员数来自树统计） */
export interface OrgRow {
	id: string;
	code: string;
	name: string;
	description: string | null;
	/** 该组织下的部门总数（含各级子部门） */
	deptCount: number;
	/** 该组织内的去重成员数 */
	memberCount: number;
}

interface OrgColumnsOptions {
	onEdit: (record: OrgRow) => void;
	onDelete: (record: OrgRow) => Promise<void>;
	permissions: {
		edit: boolean;
		delete: boolean;
	};
}

const NO_EDIT_PERMISSION = "无「编辑客户端组织」权限";
const NO_DELETE_PERMISSION = "无「删除客户端组织」权限";

/** 数字列宽：四位数 + 内边距，取状态档位宽度（100） */
const COUNT_COLUMN_WIDTH = COLUMN_WIDTH.status;

export function orgColumns(options: OrgColumnsOptions) {
	const { permissions } = options;
	return [
		{
			title: "编码",
			dataIndex: "code",
			key: "code",
			width: COLUMN_WIDTH.id,
			ellipsis: true,
		},
		{
			title: "名称",
			dataIndex: "name",
			key: "name",
			width: COLUMN_WIDTH.shortText,
			ellipsis: true,
		},
		{
			title: "部门数",
			dataIndex: "deptCount",
			key: "deptCount",
			width: COUNT_COLUMN_WIDTH,
			align: "right" as const,
		},
		{
			title: "成员数",
			dataIndex: "memberCount",
			key: "memberCount",
			width: COUNT_COLUMN_WIDTH,
			align: "right" as const,
		},
		{
			title: "说明",
			dataIndex: "description",
			key: "description",
			width: COLUMN_WIDTH.text,
			ellipsis: true,
			render: (value: string | null) => value || "—",
		},
		{
			title: "操作",
			key: "actions",
			fixed: "right" as const,
			width: actionsWidth("编辑", "部门架构", "删除"),
			elastic: true,
			render: (_: unknown, record: OrgRow) => (
				<TableOperate>
					<TableOperate.Edit
						onClick={() => options.onEdit(record)}
						disabled={!permissions.edit}
						disabledReason={NO_EDIT_PERMISSION}
					/>
					<TableOperate.Link
						to="/admin/client-depts"
						icon={<ApartmentOutlined />}
					>
						部门架构
					</TableOperate.Link>
					<TableOperate.Delete
						recordName="此组织"
						disabled={!permissions.delete}
						disabledReason={NO_DELETE_PERMISSION}
						onConfirm={() => options.onDelete(record)}
					/>
				</TableOperate>
			),
		},
	];
}
