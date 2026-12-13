/**
 * 表单引擎预置数据：三套示例表单（请假 / 报销 / 出差）+ 打印模板 + 自动化 + 报表数据集
 *
 * 预置目的不是「示例摆设」，而是提供可运行回归样本：
 * 覆盖联动规则、引用字段、子表单、计算字段、单据编号、统计声明、打印与自动化配置。
 * 全部按 code 幂等：已存在则跳过，不会覆盖用户改动。
 */

import type { FormSchema } from "@fsdx/form-engine/schema";
import { and, eq, isNull } from "drizzle-orm";
import { db, withTransaction } from "#/db/index";
import type { AutomationAction, AutomationTrigger } from "#/db/schema";
import {
	formAutomation,
	formDefinition,
	formDefinitionVersion,
	formPrintTemplate,
	reportDashboard,
	reportDataset,
	reportWidget,
} from "#/db/schema";

/** 请假单：条件显隐 + 日期区间 + 天数计算 + 编号 */
const LEAVE_SCHEMA: FormSchema = {
	version: 1,
	title: "请假单",
	titleFieldKey: "reason",
	ownerFieldKey: "applicant",
	layout: { columns: 24 },
	serial: {
		fieldKey: "serial_no",
		prefix: "QJ-",
		dateFormat: "YYYYMM",
		digits: 4,
		reset: "month",
	},
	fields: [
		{ key: "serial_no", type: "text", label: "单号", span: 8, disabled: true },
		{
			key: "applicant",
			type: "reference",
			label: "申请人",
			span: 8,
			required: true,
			reference: { source: "user" },
		},
		{
			key: "leave_type",
			type: "select",
			label: "请假类型",
			span: 8,
			required: true,
			options: [
				{ label: "年假", value: "annual" },
				{ label: "事假", value: "personal" },
				{ label: "病假", value: "sick" },
			],
			analytics: { asDimension: true },
		},
		{
			key: "period",
			type: "dateRange",
			label: "请假区间",
			span: 12,
			required: true,
			validators: { message: "请选择完整的请假区间" },
		},
		{
			key: "days",
			type: "number",
			label: "天数",
			span: 6,
			required: true,
			validators: { min: 0.5 },
			analytics: { measure: "sum" },
		},
		{
			key: "reason",
			type: "textarea",
			label: "请假事由",
			span: 24,
			required: true,
			validators: { minLength: 5, maxLength: 500 },
		},
		{
			key: "handover",
			type: "reference",
			label: "工作交接人",
			span: 12,
			reference: { source: "user" },
			visibleWhen: 'leave_type != "annual"',
		},
	],
};

/** 报销单：子表单明细 + 金额合计 + 部门引用 */
const EXPENSE_SCHEMA: FormSchema = {
	version: 1,
	title: "费用报销单",
	titleFieldKey: "purpose",
	ownerFieldKey: "applicant",
	layout: { columns: 24 },
	serial: {
		fieldKey: "serial_no",
		prefix: "BX-",
		dateFormat: "YYYYMM",
		digits: 4,
		reset: "month",
	},
	fields: [
		{ key: "serial_no", type: "text", label: "单号", span: 8, disabled: true },
		{
			key: "applicant",
			type: "reference",
			label: "报销人",
			span: 8,
			required: true,
			reference: { source: "user" },
		},
		{
			key: "dept",
			type: "reference",
			label: "所属部门",
			span: 8,
			reference: { source: "dept" },
			analytics: { asDimension: true },
		},
		{
			key: "purpose",
			type: "text",
			label: "报销事由",
			span: 24,
			required: true,
		},
		{
			key: "items",
			type: "subform",
			label: "费用明细",
			children: [
				{
					key: "item_name",
					type: "text",
					label: "项目",
					span: 10,
					required: true,
				},
				{
					key: "category",
					type: "select",
					label: "类别",
					span: 6,
					options: [
						{ label: "交通", value: "traffic" },
						{ label: "住宿", value: "hotel" },
						{ label: "餐饮", value: "meal" },
						{ label: "其它", value: "other" },
					],
				},
				{
					key: "amount",
					type: "money",
					label: "金额",
					span: 8,
					required: true,
				},
			],
		},
		{
			key: "total_amount",
			type: "money",
			label: "合计金额",
			span: 8,
			required: true,
			analytics: { measure: "sum" },
		},
		{
			key: "tax",
			type: "money",
			label: "可抵扣税额（6%）",
			span: 8,
			disabled: true,
			computed: "ROUND(total_amount * 0.06, 2)",
			analytics: { measure: "sum" },
		},
		{
			key: "invoice",
			type: "upload",
			label: "发票附件",
			span: 24,
		},
	],
	rules: [
		{
			id: "large_amount",
			when: "total_amount > 5000",
			target: "purpose",
			effect: { required: true },
		},
	],
};

/** 出差申请：引用字段 + 统计声明 */
const TRAVEL_SCHEMA: FormSchema = {
	version: 1,
	title: "出差申请单",
	titleFieldKey: "destination",
	ownerFieldKey: "applicant",
	layout: { columns: 24 },
	serial: {
		fieldKey: "serial_no",
		prefix: "CC-",
		dateFormat: "YYYYMM",
		digits: 4,
		reset: "month",
	},
	fields: [
		{ key: "serial_no", type: "text", label: "单号", span: 8, disabled: true },
		{
			key: "applicant",
			type: "reference",
			label: "出差人",
			span: 8,
			required: true,
			reference: { source: "user" },
		},
		{
			key: "dept",
			type: "reference",
			label: "所属部门",
			span: 8,
			reference: { source: "dept" },
			analytics: { asDimension: true },
		},
		{
			key: "destination",
			type: "text",
			label: "目的地",
			span: 12,
			required: true,
		},
		{
			key: "transport",
			type: "radio",
			label: "交通方式",
			span: 12,
			options: [
				{ label: "飞机", value: "plane" },
				{ label: "高铁", value: "train" },
				{ label: "自驾", value: "car" },
			],
			analytics: { asDimension: true },
		},
		{
			key: "period",
			type: "dateRange",
			label: "出差区间",
			span: 12,
			required: true,
		},
		{
			key: "days",
			type: "number",
			label: "天数",
			span: 6,
			required: true,
			validators: { min: 0.5 },
			analytics: { measure: "sum" },
		},
		{
			key: "budget",
			type: "money",
			label: "预算金额",
			span: 6,
			analytics: { measure: "sum" },
		},
	],
	rules: [
		{
			id: "car_need_plate",
			when: 'transport == "car"',
			target: "destination",
			effect: { required: true },
		},
	],
};

/** 打印模板：报销单自由排版 */
const EXPENSE_PRINT_TEMPLATE = {
	type: "doc" as const,
	content: [
		{
			type: "rawHtml",
			attrs: {
				html: `<h1 style="text-align:center">费用报销单</h1>
<p>单号：{{serial_no}}　　报销人：{{applicant}}　　部门：{{dept}}</p>
<p>事由：{{purpose}}</p>
<p>合计金额：{{total_amount}} 元</p>
<table style="width:100%;border-collapse:collapse;margin-top:10px">
  <tbody><tr><td style="border:1px solid #000;padding:6px">审批签字</td><td style="border:1px solid #000;padding:6px">&nbsp;</td></tr></tbody>
</table>`,
			},
		},
	],
};

/** 自动化：报销提交后通知提交人（待办已由负责人字段自动生成，此处不重复指派） */
const EXPENSE_AUTOMATION: {
	trigger: AutomationTrigger;
	condition: string;
	actions: AutomationAction[];
} = {
	trigger: "on_create",
	condition: "total_amount > 1000",
	actions: [
		{
			type: "notify",
			config: {
				toSubmitter: true,
				title: "报销单已提交",
				content: "单号 {{serial_no}}，合计 {{total_amount}} 元，已进入处理流程",
			},
		},
	],
};

/** 报表数据集：报销单（金额与部门维度） */
const EXPENSE_DATASET = {
	code: "expense_summary",
	name: "报销汇总",
	primaryFormCode: "expense",
	fields: [{ key: "dept" }, { key: "total_amount" }, { key: "purpose" }],
	joins: [],
};

/** 幂等写入一套表单定义（直接发布 v1） */
async function ensureDefinition(
	code: string,
	name: string,
	description: string,
	schema: FormSchema,
): Promise<string | null> {
	const [existing] = await db
		.select({ id: formDefinition.id })
		.from(formDefinition)
		.where(and(eq(formDefinition.code, code), isNull(formDefinition.deletedAt)))
		.limit(1);
	if (existing) return existing.id;

	const createdId = await withTransaction(async (tx) => {
		const [created] = await tx
			.insert(formDefinition)
			.values({
				code,
				name,
				description,
				isPublished: true,
				sortOrder: 10,
			})
			.returning({ id: formDefinition.id });

		const [version] = await tx
			.insert(formDefinitionVersion)
			.values({
				definitionId: created.id,
				version: 1,
				schema,
				source: "manual",
			})
			.returning({ id: formDefinitionVersion.id });

		await tx
			.update(formDefinition)
			.set({ publishedVersionId: version.id })
			.where(eq(formDefinition.id, created.id));
		return created.id;
	});

	return createdId;
}

/**
 * 预置表单引擎数据（幂等）
 * 在 bootstrap 中与其它预置并行执行；失败只记日志，不阻断启动
 */
export async function ensureFormPresets(): Promise<void> {
	const leaveId = await ensureDefinition(
		"leave",
		"请假单",
		"预置示例：条件显隐 + 日期区间 + 天数自动计算 + 按月重置单号",
		LEAVE_SCHEMA,
	);
	const expenseId = await ensureDefinition(
		"expense",
		"费用报销单",
		"预置示例：子表单明细 + 金额合计计算 + 上传附件 + 大额提醒规则",
		EXPENSE_SCHEMA,
	);
	await ensureDefinition(
		"travel",
		"出差申请单",
		"预置示例：引用字段 + 交通方式维度 + 预算统计",
		TRAVEL_SCHEMA,
	);

	// 打印模板（报销单）
	if (expenseId) {
		const [existing] = await db
			.select({ id: formPrintTemplate.id })
			.from(formPrintTemplate)
			.where(
				and(
					eq(formPrintTemplate.definitionId, expenseId),
					isNull(formPrintTemplate.deletedAt),
				),
			)
			.limit(1);
		if (!existing) {
			await db.insert(formPrintTemplate).values({
				definitionId: expenseId,
				name: "报销单（默认）",
				content: EXPENSE_PRINT_TEMPLATE,
				paperSize: "A4",
				margin: "15mm",
				isDefault: true,
			});
		}
	}

	// 自动化（报销单）
	if (expenseId) {
		const [existing] = await db
			.select({ id: formAutomation.id })
			.from(formAutomation)
			.where(
				and(
					eq(formAutomation.definitionId, expenseId),
					isNull(formAutomation.deletedAt),
				),
			)
			.limit(1);
		if (!existing) {
			await db.insert(formAutomation).values({
				definitionId: expenseId,
				name: "大额报销提醒",
				trigger: EXPENSE_AUTOMATION.trigger,
				condition: EXPENSE_AUTOMATION.condition,
				actions: EXPENSE_AUTOMATION.actions,
				isEnabled: true,
			});
		}
	}

	// 报表数据集
	const [dataset] = await db
		.select({ id: reportDataset.id })
		.from(reportDataset)
		.where(
			and(
				eq(reportDataset.code, EXPENSE_DATASET.code),
				isNull(reportDataset.deletedAt),
			),
		)
		.limit(1);
	if (!dataset) {
		await db.insert(reportDataset).values({
			code: EXPENSE_DATASET.code,
			name: EXPENSE_DATASET.name,
			primaryFormCode: EXPENSE_DATASET.primaryFormCode,
			joins: EXPENSE_DATASET.joins,
			fields: EXPENSE_DATASET.fields,
		});
	}

	// 报表组件 + 仪表盘（验证格子布局与快照/实时切换）
	const [presetDataset] = await db
		.select({ id: reportDataset.id })
		.from(reportDataset)
		.where(eq(reportDataset.code, EXPENSE_DATASET.code))
		.limit(1);

	if (presetDataset) {
		const existingWidgets = await db
			.select({ id: reportWidget.id })
			.from(reportWidget)
			.where(
				and(
					eq(reportWidget.datasetId, presetDataset.id),
					isNull(reportWidget.deletedAt),
				),
			);
		let widgetIds = existingWidgets.map((row) => row.id);

		if (widgetIds.length === 0) {
			const created = await db
				.insert(reportWidget)
				.values([
					{
						datasetId: presetDataset.id,
						name: "报销总额（按部门）",
						type: "bar",
						config: {
							groupBy: [{ field: "dept" }],
							measures: [{ field: "total_amount", agg: "sum" }],
						},
					},
					{
						datasetId: presetDataset.id,
						name: "报销总额合计",
						type: "metric",
						config: {
							measures: [{ field: "total_amount", agg: "sum" }],
						},
					},
				])
				.returning({ id: reportWidget.id });
			widgetIds = created.map((row) => row.id);
		}

		const [board] = await db
			.select({ id: reportDashboard.id })
			.from(reportDashboard)
			.where(
				and(
					eq(reportDashboard.code, "expense_board"),
					isNull(reportDashboard.deletedAt),
				),
			)
			.limit(1);

		if (!board) {
			await db.insert(reportDashboard).values({
				code: "expense_board",
				name: "报销概览",
				widgets: widgetIds.slice(0, 2).map((widgetId, index) => ({
					widgetId,
					span: index === 0 ? 16 : 8,
				})),
				isDefault: true,
			});
		}
	}

	void leaveId;
}
