/**
 * 开发环境种子 CLI：`pnpm db:seed`
 *
 * 建三档演示账号 + 一个请假审批流程并绑定到预置请假单，使「提交 → 上级审批 → 待办」
 * 链路在新库上可直接演示。幂等：已存在的对象跳过，可反复执行。
 *
 * 为什么要脚本：`client_user.leader_user_id`（直属上级）目前只有服务端支持、管理端
 * 没有维护入口，而审批的「发起人上级」规则依赖它——不落这条关系，审批人解析为空。
 */
import {
	type ApprovalFlowConfig,
	createEmptyFlow,
} from "@fsdx/approval/schema";
import { eq } from "drizzle-orm";
import { db } from "#/db/index";
import {
	adminUser,
	approvalFlow,
	clientRole,
	clientUser,
	formDefinition,
} from "#/db/schema";
import {
	createApprovalFlow,
	publishApprovalFlow,
	upsertApprovalBinding,
} from "#/services/approval/approval-flow.server";
import { createClientUser } from "#/services/client-user/client-user.server";
import { initSystem } from "#/services/init/init.server";
import { logger } from "#/shared-services/logger";

/** 演示账号：统一弱口令，仅用于本地开发库 */
const ACCOUNTS = {
	admin: { username: "admin", password: "123456", email: "admin@example.com" },
	manager: {
		username: "manager",
		password: "123456",
		email: "manager@example.com",
	},
	employee: {
		username: "employee",
		password: "123456",
		email: "employee@example.com",
	},
} as const;

/** 审批流程编码（幂等键） */
const FLOW_CODE = "leave-approval";

/** 确保系统已初始化，返回 root 管理员 id */
async function ensureSystem(): Promise<string> {
	const result = await initSystem({
		admin: ACCOUNTS.admin,
		siteName: "FSDX",
	});
	logger.info(
		{ initialized: result.success },
		result.success
			? "系统初始化完成"
			: `系统已初始化，跳过（${result.message}）`,
	);
	const [root] = await db
		.select({ id: adminUser.id })
		.from(adminUser)
		.where(eq(adminUser.isRoot, true))
		.limit(1);
	if (!root) throw new Error("未找到 root 管理员，系统初始化可能失败");
	return root.id;
}

/** 确保客户端账号存在（绑定超级用户角色），返回 id */
async function ensureClientUser(
	input: { username: string; password: string; email: string },
	roleIds: string[],
	leaderUserId?: string,
): Promise<string> {
	const [existing] = await db
		.select({ id: clientUser.id })
		.from(clientUser)
		.where(eq(clientUser.username, input.username))
		.limit(1);
	if (existing) {
		logger.info({ username: input.username }, "客户端账号已存在，跳过");
		return existing.id;
	}
	const record = await createClientUser({
		...input,
		clientRoleIds: roleIds,
		leaderUserId,
	});
	logger.info({ username: input.username }, "客户端账号已创建");
	return record.id;
}

/** 确保请假审批流程已发布（开始 → 发起人上级审批 → 结束） */
async function ensureLeaveApprovalFlow(actorId: string): Promise<string> {
	const [existing] = await db
		.select({ id: approvalFlow.id, isPublished: approvalFlow.isPublished })
		.from(approvalFlow)
		.where(eq(approvalFlow.code, FLOW_CODE))
		.limit(1);
	if (existing) {
		if (!existing.isPublished) {
			await publishApprovalFlow({ id: existing.id, actorId });
			logger.info({ flowId: existing.id }, "审批流程已发布");
		}
		return existing.id;
	}

	// createEmptyFlow 的 nodes 是只读的，按不可变方式重建流程内容
	const base = createEmptyFlow();
	const config: ApprovalFlowConfig = {
		...base,
		nodes: base.nodes.map((node) =>
			node.kind === "approve"
				? {
						...node,
						name: "直属上级审批",
						approver: [{ type: "submitter_leader" as const }],
					}
				: node,
		),
	};
	const created = await createApprovalFlow({
		code: FLOW_CODE,
		name: "请假审批",
		description: "发起人直属上级审批（开发环境种子）",
		config,
		actorId,
	});
	const version = await publishApprovalFlow({ id: created.id, actorId });
	logger.info(
		{ flowId: created.id, version: version.version },
		"审批流程已创建并发布",
	);
	return created.id;
}

/** 种子入口 */
export async function seedDevData(): Promise<void> {
	const adminId = await ensureSystem();

	const [superRole] = await db
		.select({ id: clientRole.id })
		.from(clientRole)
		.where(eq(clientRole.slug, "client-super-admin"))
		.limit(1);
	if (!superRole) {
		throw new Error("未找到预置客户端角色 client-super-admin");
	}

	// manager 是 employee 的直属上级：审批节点的 submitter_leader 依赖这条关系
	const managerId = await ensureClientUser(ACCOUNTS.manager, [superRole.id]);
	const employeeId = await ensureClientUser(
		ACCOUNTS.employee,
		[superRole.id],
		managerId,
	);

	const [leave] = await db
		.select({ id: formDefinition.id })
		.from(formDefinition)
		.where(eq(formDefinition.code, "leave"))
		.limit(1);
	if (!leave) {
		throw new Error(
			"未找到预置请假单：请先启动一次服务让 bootstrap 播种预置表单，再执行 db:seed",
		);
	}

	const flowId = await ensureLeaveApprovalFlow(adminId);
	await upsertApprovalBinding({
		subjectType: "form_instance",
		subjectId: leave.id,
		flowId,
		kind: "flow",
		isEnabled: true,
	});
	logger.info({ flowId }, "主体绑定已写入：请假单 → 请假审批");

	logger.info(
		{ adminId, managerId, employeeId },
		"种子数据完成：admin / manager / employee（口令均为 123456）",
	);
}
