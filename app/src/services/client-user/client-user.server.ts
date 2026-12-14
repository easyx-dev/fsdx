/**
 * 客户端用户服务入口：汇总对外类型与「读 / 写 / 归属」三部分实现
 *
 * 实现按职责拆在同目录兄弟模块，本文件只做导出汇总，以维持既有引用路径。
 */

export {
	assignUsersToDept,
	createClientUser,
	deleteClientUser,
	removeUsersFromDept,
	resetClientPassword,
	resetClientPasswordByEmail,
	setClientUserHooks,
	setUserPrimaryDept,
	updateClientUser,
} from "./client-user.mutation.server";
export {
	getClientUser,
	getClientUserBriefs,
	getClientUserLeaderIds,
	getClientUserList,
	listClientUsersByRoleIds,
} from "./client-user.query.server";
export type {
	ClientUserBrief,
	ClientUserDeptFields,
	ClientUserHooks,
	ClientUserListItem,
	ClientUserListParams,
	ClientUserRecord,
	CreateClientUserInput,
	UpdateClientUserInput,
} from "./client-user.types.server";
