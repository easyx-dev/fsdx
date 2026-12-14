/**
 * 客户端部门服务入口：汇总对外类型与「读 / 写」两部分实现
 *
 * 实现按职责拆在同目录兄弟模块，本文件只做导出汇总，以维持既有引用路径。
 */

export {
	createClientDept,
	deleteClientDept,
	moveClientDept,
	setClientDeptHooks,
	updateClientDept,
} from "./client-dept.mutation.server";
export {
	assertClientDeptExists,
	assertClientDeptsExist,
	clearClientDeptCache,
	countMembers,
	getClientDeptBriefs,
	getClientDeptLeader,
	getClientDeptRows,
	getClientDeptSubtreeIds,
	getClientOrgTree,
	resolveDeptOrg,
} from "./client-dept.query.server";
export type {
	ClientDeptHooks,
	ClientDeptRecord,
	ClientOrgTreeNode,
	CreateClientDeptInput,
	MoveClientDeptInput,
	OrgTreeNodeKind,
	UpdateClientDeptInput,
} from "./client-dept.types.server";
