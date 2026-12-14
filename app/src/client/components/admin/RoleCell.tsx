/**
 * 角色单元格：普通角色渲染为标签，root 管理员渲染为红色「超级管理员」
 *
 * 客户端用户与管理员两处表格共用，避免「角色」列在两页各写一套渲染
 * （此前一页是「、」拼接文本、另一页是标签数组）。
 */
import { Tag } from "antd";

interface RoleCellProps {
	/** 角色名称列表（均已由各自服务层批量解析为名称） */
	roleNames: string[];
	/** root 管理员：取代角色列表，以单个红标签表示 */
	isRoot?: boolean;
}

export function RoleCell({ roleNames, isRoot }: RoleCellProps) {
	if (isRoot) return <Tag color="red">超级管理员</Tag>;
	if (roleNames.length === 0) return <span>—</span>;
	return (
		<div className="flex flex-wrap gap-1">
			{roleNames.map((name) => (
				<Tag key={name} color="blue">
					{name}
				</Tag>
			))}
		</div>
	);
}
