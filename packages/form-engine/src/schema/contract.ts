/**
 * DSL 契约文本：由 zod 定义直接派生 JSON Schema，注入 AI 系统提示
 *
 * 为什么派生而不是手写规范文档：手写文档与实际校验器必然漂移（改了 schema 忘改文档），
 * 而注入模型的契约一旦漂移，模型就会生成「看起来对但校验不过」的输出。
 * 这里以 zod 为单一事实来源，契约文本随之自动更新。
 *
 * 注意 `io: "input"` 与 `unrepresentable: "any"`：
 * - input 侧才带必填语义（output 侧有默认值会被标记为可选）
 * - 字段树是递归结构，zod 会生成带 $defs/$ref 的引用；个别无法表达的约束降级为 any，
 *   避免整个契约生成失败
 */

import { z } from "zod";
import { formSchema } from "./form.schema";

/** 无法派生时的兜底说明（保证 prompt 仍能工作，而不是抛错让 AI 功能整体不可用） */
const FALLBACK_CONTRACT = `表单 DSL 根对象：
{ version: 1, title?, description?, titleFieldKey?, ownerFieldKey?,
  layout?: { columns?: number },
  fields: Field[], rules?: Rule[], serial?: SerialRule }
Field：{ key, type, label, description?, span?, spanTablet?, spanMobile?, required?, disabled?, placeholder?,
  defaultValue?, options?, dictKey?, validators?, reference?, lookup?, rollup?, ai?,
  analytics?, visibleWhen?, computed?, children? }
Rule：{ id, when, target, effect: { visible?, required?, disabled?, value?, clear?, optionsFrom? } }
表达式一律为文本字符串。`;

/**
 * 生成 DSL 的 JSON Schema 契约文本
 * @returns 紧凑的 JSON 字符串（直接拼进 prompt）
 */
export function describeFormSchemaContract(): string {
	try {
		const jsonSchema = z.toJSONSchema(formSchema, {
			io: "input",
			unrepresentable: "any",
		});
		return JSON.stringify(jsonSchema);
	} catch {
		return FALLBACK_CONTRACT;
	}
}
