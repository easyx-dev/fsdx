/**
 * 实例修订：追加、列表、字段级差异与回退
 *
 * 修订只增不改：字段级「谁在何时把某字段从 X 改成 Y」由相邻修订的 diff 得出，
 * 写放大远小于逐字段日志表，且天然支持回退到任一修订。
 */

import {
	diffFormData,
	type FieldChange,
	type JsonValue,
	type RefSnapshotMap,
	summarizeChanges,
} from "@fsdx/form-engine/schema";
import { and, desc, eq, isNull, max } from "drizzle-orm";
import { type Db, db, type Tx } from "#/db/index";
import { formInstance, formInstanceRevision } from "#/db/schema";

/** 修订来源（供调用方显式声明） */
export type RevisionSource =
	| "submit"
	| "edit"
	| "ai"
	| "import"
	| "automation"
	| "api"
	| "approval";

/** 修订记录 */
export type RevisionRecord = typeof formInstanceRevision.$inferSelect;

/**
 * 追加修订
 * 修订号在实例内递增；并发场景由 (instance_id, revision) 唯一索引兜底，
 * 冲突时调用方应重试（单实例部署下概率极低）。
 */
export async function appendRevision(
	args: {
		instanceId: string;
		data: Record<string, JsonValue>;
		refSnapshot: RefSnapshotMap | null;
		changedBy?: string | null;
		changedByKind?: RevisionRecord["changedByKind"];
		source: RevisionSource;
	},
	/** 事务执行器：审批节点改字段时与流程推进同事务 */
	executor: Db | Tx = db,
): Promise<RevisionRecord> {
	const [{ currentMax }] = await executor
		.select({ currentMax: max(formInstanceRevision.revision) })
		.from(formInstanceRevision)
		.where(eq(formInstanceRevision.instanceId, args.instanceId));

	const [created] = await executor
		.insert(formInstanceRevision)
		.values({
			instanceId: args.instanceId,
			revision: (currentMax ?? 0) + 1,
			data: args.data,
			refSnapshot: args.refSnapshot,
			changedBy: args.changedBy ?? null,
			changedByKind: args.changedByKind ?? "system",
			source: args.source,
		})
		.returning();
	return created;
}

/** AI 填充后的修订（changedBy 为空，源码 ai） */
export async function appendAiRevision(
	instanceId: string,
	data: Record<string, JsonValue>,
	refSnapshot: RefSnapshotMap | null,
): Promise<RevisionRecord> {
	return appendRevision({
		instanceId,
		data,
		refSnapshot,
		changedByKind: "system",
		source: "ai",
	});
}

/** 修订列表（倒序） */
export async function listRevisions(
	instanceId: string,
): Promise<RevisionRecord[]> {
	return db
		.select()
		.from(formInstanceRevision)
		.where(eq(formInstanceRevision.instanceId, instanceId))
		.orderBy(desc(formInstanceRevision.revision));
}

/**
 * 计算同一实例两个修订之间的字段级差异
 * @param fromRevision 较旧修订（不含则与空数据比较）
 * @param toRevision 较新修订
 */
export async function diffRevisions(args: {
	instanceId: string;
	fromRevision?: number;
	toRevision: number;
}): Promise<{ changes: FieldChange[]; summary: string }> {
	const [instance] = await db
		.select({ schemaSnapshot: formInstance.schemaSnapshot })
		.from(formInstance)
		.where(
			and(eq(formInstance.id, args.instanceId), isNull(formInstance.deletedAt)),
		)
		.limit(1);
	if (!instance) throw new Error("实例不存在或已删除");

	const revisions = await db
		.select({
			revision: formInstanceRevision.revision,
			data: formInstanceRevision.data,
		})
		.from(formInstanceRevision)
		.where(eq(formInstanceRevision.instanceId, args.instanceId));

	const to = revisions.find((row) => row.revision === args.toRevision);
	if (!to) throw new Error(`修订 v${args.toRevision} 不存在`);
	const from = args.fromRevision
		? revisions.find((row) => row.revision === args.fromRevision)
		: undefined;

	const changes = diffFormData(
		from?.data ?? {},
		to.data,
		instance.schemaSnapshot.fields,
	);
	return { changes, summary: summarizeChanges(changes) };
}

/**
 * 回退到指定修订
 * 回退本身也追加一条新修订（source=edit），因此回退操作同样可被再回退。
 */
export async function revertToRevision(args: {
	instanceId: string;
	revision: number;
	actor: { userId: string; kind: "admin" | "client" };
}): Promise<{ id: string; data: Record<string, JsonValue> }> {
	const [target] = await db
		.select({
			data: formInstanceRevision.data,
			refSnapshot: formInstanceRevision.refSnapshot,
		})
		.from(formInstanceRevision)
		.where(
			and(
				eq(formInstanceRevision.instanceId, args.instanceId),
				eq(formInstanceRevision.revision, args.revision),
			),
		)
		.limit(1);
	if (!target) throw new Error(`修订 v${args.revision} 不存在`);

	const [updated] = await db
		.update(formInstance)
		.set({
			data: target.data,
			refSnapshot: target.refSnapshot,
			updatedAt: new Date(),
		})
		.where(eq(formInstance.id, args.instanceId))
		.returning({ id: formInstance.id, data: formInstance.data });
	if (!updated) throw new Error("实例不存在或已删除");

	await appendRevision({
		instanceId: args.instanceId,
		data: target.data,
		refSnapshot: target.refSnapshot,
		changedBy: args.actor.userId,
		changedByKind: args.actor.kind,
		source: "edit",
	});

	return updated;
}
