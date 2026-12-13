/**
 * 外部主体适配器：调用方在创建审批时自带快照
 *
 * 引擎不落外部业务数据，只保证流转与回调；终态通过 webhook 通知调用方。
 */

import { APPROVAL_SUBJECT_TYPES } from "../approval.constants";
import type { ApprovalSubjectAdapter } from "../approval-subject.server";

export const externalApprovalAdapter: ApprovalSubjectAdapter = {
	type: APPROVAL_SUBJECT_TYPES.EXTERNAL,
	writable: false,

	async describe() {
		throw new Error("外部主体需在创建审批时提供 subjectSnapshot");
	},

	async applyOutcome() {
		// 外部系统的状态由它自己维护，终态经 webhook 回调通知
	},
};
