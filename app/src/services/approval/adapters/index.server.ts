/**
 * 内置主体适配器注册
 *
 * 在 bootstrap 调用一次；重复调用幂等（已注册则跳过），避免测试/热重载重复注册抛错。
 */

import {
	getApprovalSubjectAdapter,
	registerApprovalSubjectAdapter,
} from "../approval-subject.server";
import { externalApprovalAdapter } from "./external.server";
import { formInstanceApprovalAdapter } from "./form-instance.server";
import { newsApprovalAdapter } from "./news.server";

/** 注册内置适配器 */
export function registerApprovalSubjectAdapters(): void {
	if (!getApprovalSubjectAdapter(formInstanceApprovalAdapter.type)) {
		registerApprovalSubjectAdapter(formInstanceApprovalAdapter);
	}
	if (!getApprovalSubjectAdapter(newsApprovalAdapter.type)) {
		registerApprovalSubjectAdapter(newsApprovalAdapter);
	}
	if (!getApprovalSubjectAdapter(externalApprovalAdapter.type)) {
		registerApprovalSubjectAdapter(externalApprovalAdapter);
	}
}
