/**
 * AI 创作的 prompt 构造：把「DSL 契约 + 可用引用源 + 函数清单 + 字段类型清单」注入系统提示
 *
 * 关键设计：契约文本由 `z.toJSONSchema(formSchema)` 派生（调用方传入），
 * schema 改一处，校验与契约同步更新，不会出现「文档与校验漂移」。
 *
 * 对话式创作采用「正文 + ```json 补丁块」输出：模型只给差异（operations），
 * 由服务端应用后跑 zod/lint 校验，校验失败再把问题回灌重试。
 */

import type { FieldType } from "../schema/form.constants";
import type { FormSchema } from "../schema/form.types";
import { describeFormOperations } from "./ops";

/** 可用引用源摘要（避免模型编造数据源） */
export interface AuthoringReferenceSource {
	key: string;
	label: string;
	multiple: boolean;
}

/** 作者上下文：一次性汇总模型必须知道的环境事实 */
export interface AuthoringContext {
	/** DSL 的 JSON Schema 契约文本（由 zod 派生） */
	contract: string;
	/** 已注册的引用源 */
	referenceSources: readonly AuthoringReferenceSource[];
	/** 函数清单：分类 → 函数名 */
	functionGroups: Readonly<Record<string, readonly string[]>>;
	/** 字段类型清单：分组 → 类型 */
	fieldTypeGroups: ReadonlyArray<{
		label: string;
		types: readonly FieldType[];
	}>;
	/** few-shot 样例（预置表单），提升生成稳定性 */
	templates?: ReadonlyArray<{ name: string; schema: unknown }>;
}

/** 对话中用户选中的字段（仅上下文，AI 按需修改/移动） */
export interface AuthoringSelection {
	/** 字段 key 链，如 items/qty */
	path: string;
	key: string;
	label: string;
	type: FieldType;
}

/** 系统提示共用的输出纪律 */
const OUTPUT_DISCIPLINE = `输出纪律（必须遵守）：
1. 用简体中文作答，先给 1–3 句简短说明（改了什么、为什么）。
2. 如果需要改动表单，在说明之后输出且仅输出一个 \`\`\`json 围栏，内容为 {"operations":[...]}；补丁之外不要再写解释。
3. 不需要改动表单时（纯问答），不要输出补丁块。
4. 字段 key 只能使用 ASCII 字母、数字和下划线，且不以数字开头；中文放在 label 里。
5. 字段 key 一旦存在即视为稳定标识，禁止重命名；公式与联动规则用 key 引用字段。
6. 公式一律写成文本字符串（如 "IF(a > 1, b, c)"），不要写成 AST 或表达式树。
7. 只使用下面列出的引用源、函数与字段类型，不要编造。
8. 不要输出整份 DSL；画布已有内容会被保留，补丁只表达差异。`;

/** 引用源与函数清单的渲染 */
function renderEnvironment(context: AuthoringContext): string {
	const sources = context.referenceSources.length
		? context.referenceSources
				.map(
					(source) =>
						`- ${source.key}（${source.label}${source.multiple ? "，多值" : ""}）`,
				)
				.join("\n")
		: "- （未注册任何引用源，请不要使用 reference 类型）";

	const functions = Object.entries(context.functionGroups)
		.map(([category, names]) => `- ${category}：${names.join("、")}`)
		.join("\n");

	const fieldTypes = context.fieldTypeGroups
		.map((group) => `- ${group.label}：${group.types.join("、")}`)
		.join("\n");

	return `可用引用源（reference 字段的 reference.source 只能取以下值）：
${sources}

可用字段类型：
${fieldTypes}

可用函数（公式中可以调用）：
${functions}`;
}

/** few-shot 样例渲染 */
function renderTemplates(context: AuthoringContext): string {
	if (!context.templates?.length) return "";
	return `参考样例（同一 DSL 格式）：
${context.templates
	.map((template) => `【${template.name}】\n${JSON.stringify(template.schema)}`)
	.join("\n\n")}`;
}

/** 表单设计口径（生成与修改共用） */
const DESIGN_RULES = `表单设计要求：
- 字段顺序即表单展示顺序；用 span（1–24 栅格）控制桌面宽度；需要时用 spanTablet / spanMobile 覆盖平板与手机宽度（缺省：平板 ≤12 取 12、否则 24，手机整行 24）。
- 需要明细行时用 subform 字段，children 里放列字段；分组用 group。
- 需要自动计算时用 computed（配 disabled: true），不要用联动规则赋值；computed 只能引用**同一作用域**的字段，子表单列不要在根级公式里直接引用（用 rollup 汇总）。
- 条件显隐用字段的 visibleWhen；跨字段联动用 rules（when + target + effect）。
- 需要引用其它表单的记录时用 reference 字段并指定 formCode。
- 需要「合计」这类汇总值时用 rollup 字段，并把 viaField 指向本表单的引用字段。
- 合计/金额类字段建议在 analytics 中声明 measure（如 sum），便于报表统计。
- 需要负责人时，把对应的 reference 字段 key 写进表单级 ownerFieldKey。`;

/** 选中字段的上下文渲染 */
function renderSelection(selection: readonly AuthoringSelection[]): string {
	if (selection.length === 0) return "";
	return `用户本轮在画布中选中了以下字段（指令中的「这几个 / 它」通常指它们；仅在需要时修改或移动）：
${selection
	.map(
		(field) =>
			`- ${field.label}（${field.type}，path=${field.path}，key=${field.key}）`,
	)
	.join("\n")}`;
}

export interface ChatPromptInput {
	/** 画布当前 DSL（含未保存改动） */
	schema: FormSchema;
	/** 用户选中字段 */
	selection: readonly AuthoringSelection[];
}

/** 构造对话式创作的系统提示 */
export function buildChatSystemPrompt(
	context: AuthoringContext,
	input: ChatPromptInput,
): string {
	return [
		`你是企业表单引擎里的表单设计助手，通过对话帮用户创建与调整表单。当前表单定义如下（这是唯一事实来源）：\n${JSON.stringify(
			input.schema,
		)}`,
		`DSL 契约（JSON Schema）：\n${context.contract}`,
		renderEnvironment(context),
		renderTemplates(context),
		DESIGN_RULES,
		`补丁协议：\n${describeFormOperations()}`,
		renderSelection(input.selection),
		`当表单为空或用户要求「创建一个 XXX 表单」时，用 add_field 逐个补充字段（必要时 set_form 设置标题），不要要求用户先手工建字段。`,
		OUTPUT_DISCIPLINE,
	]
		.filter(Boolean)
		.join("\n\n");
}

/**
 * 校验失败后的回灌消息：把结构化问题清单交回模型定向修复
 * 只回灌定位与原因，不回灌整份契约（契约已在系统提示中），以节省 token
 */
export function buildChatRepairUserMessage(
	issues: string,
	previousOutput: string,
): string {
	return `你上一次的回复未通过校验，问题如下：
${issues}

上一次的回复：
${previousOutput}

请修正上述问题，按相同格式重新输出：先给简短说明，再输出一个完整的 \`\`\`json 补丁块（{"operations":[...]}），不要输出整份 DSL，也不要输出任何其它代码块。`;
}
