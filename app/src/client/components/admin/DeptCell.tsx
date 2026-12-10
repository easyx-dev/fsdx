/**
 * 部门单元格：主部门名 + 其他部门数，悬停展示全部部门名
 *
 * 客户端用户与部门成员两处表格共用，避免各写一遍「主部门 + N」的取值逻辑。
 */
import { Tooltip } from "antd";

interface DeptCellProps {
	/** 主部门名；无归属时为 null */
	primaryDeptName: string | null;
	/** 全部部门名（含主部门） */
	deptNames: string[];
	/** 主部门 id 是否存在，用于判断「其他部门数」 */
	hasPrimary: boolean;
}

export function DeptCell({
	primaryDeptName,
	deptNames,
	hasPrimary,
}: DeptCellProps) {
	if (deptNames.length === 0) return <span>—</span>;

	const others = deptNames.length - (hasPrimary ? 1 : 0);
	return (
		<Tooltip title={deptNames.join("、")}>
			<span className="truncate">
				{primaryDeptName ?? "—"}
				{others > 0 ? ` +${others}` : ""}
			</span>
		</Tooltip>
	);
}
