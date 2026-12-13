/**
 * 语义校验器（lint）：AI 生成与人工配置之后的最后一道护栏
 *
 * 与 form.schema.ts 的分工：结构层只保证「形状合法」，这里检查「语义成立」——
 * 悬空引用、循环依赖、引用源是否存在、聚合与字段类型是否匹配、跨表单循环引用等。
 * 这些问题在渲染期才暴露会非常难排查（尤其 AI 生成场景），因此必须在保存前拦下。
 *
 * 输出结构化 { path, code, message, severity }：
 * - 保存前用它拦截（error 阻断，warning 提示）
 * - AI 生成失败时把整份清单回灌给模型做定向修复
 */

import { collectFieldRefs, parseExpression } from "./expression";
import {
	AGGREGATIONS,
	type Aggregation,
	isAggregationAllowed,
	isDerivedFieldType,
	isStructFieldType,
} from "./form.constants";
import type { FormField, FormSchema } from "./form.types";
import { flattenFields } from "./normalize";

/** 严重级别：error 阻断保存，warning 仅提示 */
export type LintSeverity = "error" | "warning";

/** 校验问题 */
export interface LintIssue {
	/** 定位路径，如 `fields[0].computed`、`rules[1].when` */
	path: string;
	code: string;
	message: string;
	severity: LintSeverity;
}

/** lint 所需的宿主信息 */
export interface LintOptions {
	/** 宿主已注册的引用源 key；缺省时跳过引用源校验 */
	knownReferenceSources?: readonly string[];
	/** 按表单编码取 schema；用于 form 引用、跨表循环与聚合类型校验 */
	resolveFormSchema?: (formCode: string) => FormSchema | undefined;
	/** 当前表单自身的编码（跨表循环检测用） */
	formCode?: string;
}

interface FieldEntry {
	field: FormField;
	path: string;
}

/** 深度优先遍历字段树并记录路径 */
function walkFields(
	fields: readonly FormField[],
	pathPrefix: string,
	out: FieldEntry[] = [],
): FieldEntry[] {
	fields.forEach((field, index) => {
		const path = `${pathPrefix}[${index}]`;
		out.push({ field, path });
		if (field.children?.length) {
			walkFields(field.children, `${path}.children`, out);
		}
	});
	return out;
}

/** 检测计算字段之间的循环依赖（A 依赖 B、B 依赖 A） */
function detectComputedCycles(entries: readonly FieldEntry[]): LintIssue[] {
	const computedKeys = new Set(
		entries
			.filter((entry) => entry.field.computed)
			.map((entry) => entry.field.key),
	);
	// key → 它依赖的、同样为计算字段的 key
	const graph = new Map<string, Set<string>>();
	for (const { field } of entries) {
		if (!field.computed) continue;
		const parsed = parseExpression(field.computed);
		if (!parsed.ok) continue;
		const refs = collectFieldRefs(parsed.node);
		const deps = new Set(
			[...refs].filter((key) => key !== field.key && computedKeys.has(key)),
		);
		graph.set(field.key, deps);
	}

	const issues: LintIssue[] = [];
	const visiting = new Set<string>();
	const done = new Set<string>();

	const visit = (key: string, trail: string[]): void => {
		if (done.has(key)) return;
		if (visiting.has(key)) {
			const cycle = [...trail.slice(trail.indexOf(key)), key];
			issues.push({
				path: "fields",
				code: "cyclic_dependency",
				message: `计算字段存在循环依赖：${cycle.join(" → ")}`,
				severity: "error",
			});
			return;
		}
		visiting.add(key);
		for (const dep of graph.get(key) ?? []) visit(dep, [...trail, key]);
		visiting.delete(key);
		done.add(key);
	};

	for (const key of graph.keys()) visit(key, []);
	return issues;
}

/** 校验引用字段的配置与聚合字段类型 */
function lintReferenceFields(
	entries: readonly FieldEntry[],
	keySet: ReadonlySet<string>,
	options: LintOptions,
): LintIssue[] {
	const issues: LintIssue[] = [];
	const knownSources = options.knownReferenceSources;

	for (const { field, path } of entries) {
		if (!field.reference) continue;
		const { source, formCode } = field.reference;

		if (knownSources && !knownSources.includes(source)) {
			issues.push({
				path: `${path}.reference.source`,
				code: "unknown_reference_source",
				message: `未知的引用源「${source}」，可用：${knownSources.join(" / ")}`,
				severity: "error",
			});
		}
		if (source === "form" && !formCode) {
			issues.push({
				path: `${path}.reference.formCode`,
				code: "missing_form_code",
				message: "引用其它表单时必须指定目标表单编码",
				severity: "error",
			});
		}
		if (
			formCode &&
			options.resolveFormSchema &&
			!options.resolveFormSchema(formCode)
		) {
			issues.push({
				path: `${path}.reference.formCode`,
				code: "unknown_form_code",
				message: `目标表单「${formCode}」不存在`,
				severity: "error",
			});
		}
		if (field.reference.filter) {
			const parsed = parseExpression(field.reference.filter);
			if (!parsed.ok) {
				issues.push({
					path: `${path}.reference.filter`,
					code: "expr_syntax",
					message: parsed.error,
					severity: "error",
				});
			}
		}
	}

	// 派生字段：viaField 必须指向本表单内的引用字段；rollup 的聚合须与目标字段类型匹配
	for (const { field, path } of entries) {
		if (!isDerivedFieldType(field.type)) continue;
		const config = field.lookup ?? field.rollup;
		if (!config) continue;
		if (!keySet.has(config.viaField)) {
			issues.push({
				path: `${path}.${field.type}.viaField`,
				code: "dangling_ref",
				message: `关联跳板字段「${config.viaField}」不存在`,
				severity: "error",
			});
			continue;
		}
		const via = entries.find((entry) => entry.field.key === config.viaField);
		if (via && !via.field.reference) {
			issues.push({
				path: `${path}.${field.type}.viaField`,
				code: "aggregation_mismatch",
				message: `字段「${config.viaField}」不是引用字段，无法作为关联跳板`,
				severity: "error",
			});
		}
		if (field.rollup && !AGGREGATIONS.includes(field.rollup.agg)) {
			issues.push({
				path: `${path}.rollup.agg`,
				code: "aggregation_mismatch",
				message: `不支持的聚合方式「${field.rollup.agg}」`,
				severity: "error",
			});
		}
	}

	return issues;
}

/** 校验单个字段上的语义问题 */
function lintFieldDetails(entries: readonly FieldEntry[]): LintIssue[] {
	const issues: LintIssue[] = [];
	for (const { field, path } of entries) {
		if (field.computed && !field.disabled) {
			issues.push({
				path: `${path}.computed`,
				code: "computed_editable",
				message: `字段「${field.label}」配了公式但未置为只读，用户输入会被计算值覆盖`,
				severity: "warning",
			});
		}
		if (
			(field.type === "group" || field.type === "subform") &&
			!field.children?.length
		) {
			issues.push({
				path: `${path}.children`,
				code: "empty_container",
				message: `「${field.label}」内没有任何字段`,
				severity: "warning",
			});
		}
		if (
			isStructFieldType(field.type) &&
			field.type === "divider" &&
			field.required
		) {
			issues.push({
				path: `${path}.required`,
				code: "aggregation_mismatch",
				message: "分割线不承载数据，不能设为必填",
				severity: "warning",
			});
		}
		// 统计声明中的聚合方式必须被字段类型支持
		if (field.analytics?.measure) {
			const aggregation: Aggregation = field.analytics.measure;
			if (!isAggregationAllowed(field.type, aggregation)) {
				issues.push({
					path: `${path}.analytics.measure`,
					code: "aggregation_mismatch",
					message: `字段类型「${field.type}」不支持聚合「${aggregation}」`,
					severity: "error",
				});
			}
		}
	}
	return issues;
}

/** 校验表达式中的悬空引用：所有表达式引用必须落在本作用域内的字段 */
function lintDanglingRefs(
	entries: readonly FieldEntry[],
	rules: FormSchema["rules"],
): LintIssue[] {
	const issues: LintIssue[] = [];
	const topKeys = new Set(
		entries
			.filter((entry) => !entry.path.includes(".children"))
			.map((entry) => entry.field.key),
	);

	const check = (
		text: string | undefined,
		path: string,
		scope: ReadonlySet<string>,
	) => {
		if (text === undefined) return;
		const parsed = parseExpression(text);
		if (!parsed.ok) {
			issues.push({
				path,
				code: "expr_syntax",
				message: parsed.error,
				severity: "error",
			});
			return;
		}
		for (const ref of collectFieldRefs(parsed.node)) {
			if (!scope.has(ref)) {
				issues.push({
					path,
					code: "dangling_ref",
					message: `表达式引用了不存在的字段「${ref}」`,
					severity: "error",
				});
			}
		}
	};

	// 顶层与子表单各自为独立作用域
	const scopeByPrefix = new Map<string, Set<string>>();
	for (const { field, path } of entries) {
		const prefix = path.includes(".children")
			? path.slice(0, path.indexOf(".children"))
			: "";
		const scope = scopeByPrefix.get(prefix) ?? new Set<string>();
		scope.add(field.key);
		scopeByPrefix.set(prefix, scope);
	}

	for (const { field, path } of entries) {
		const prefix = path.includes(".children")
			? path.slice(0, path.indexOf(".children"))
			: "";
		const scope = scopeByPrefix.get(prefix) ?? topKeys;
		check(field.visibleWhen, `${path}.visibleWhen`, scope);
		check(field.computed, `${path}.computed`, scope);
	}

	(rules ?? []).forEach((rule, index) => {
		check(rule.when, `rules[${index}].when`, topKeys);
		check(rule.effect.value, `rules[${index}].effect.value`, topKeys);
		check(
			rule.effect.optionsFrom,
			`rules[${index}].effect.optionsFrom`,
			topKeys,
		);
	});

	return issues;
}

/** 校验联动规则：同一目标的多条规则可能同时命中时给出提示 */
function lintRuleConflicts(rules: FormSchema["rules"]): LintIssue[] {
	const issues: LintIssue[] = [];
	const byTarget = new Map<string, string[]>();
	(rules ?? []).forEach((rule) => {
		const list = byTarget.get(rule.target) ?? [];
		list.push(rule.id);
		byTarget.set(rule.target, list);
	});
	for (const [target, ids] of byTarget) {
		if (ids.length < 2) continue;
		issues.push({
			path: "rules",
			code: "rule_conflict",
			message: `字段「${target}」有 ${ids.length} 条规则（${ids.join("、")}）可能同时命中，按 隐藏>只读>必填>赋值 的固定优先级合成，请确认符合预期`,
			severity: "warning",
		});
	}
	return issues;
}

/** 校验跨表单引用是否形成环（A 引用 B、B 引用 A） */
function lintCrossFormCycles(options: LintOptions): LintIssue[] {
	const resolve = options.resolveFormSchema;
	const root = options.formCode;
	if (!resolve || !root) return [];

	const visited = new Set<string>();
	const trail: string[] = [];
	let issue: LintIssue | undefined;

	const visit = (code: string): void => {
		if (issue) return;
		if (visited.has(code)) return;
		if (trail.includes(code)) {
			issue = {
				path: "fields",
				code: "cross_form_cycle",
				message: `表单引用形成环：${[...trail.slice(trail.indexOf(code)), code].join(" → ")}`,
				severity: "error",
			};
			return;
		}
		const target = resolve(code);
		if (!target) return;
		trail.push(code);
		for (const entry of flattenFields(target.fields)) {
			const formCode = entry.reference?.formCode;
			if (formCode) visit(formCode);
		}
		trail.pop();
		visited.add(code);
	};

	visit(root);
	return issue ? [issue] : [];
}

/**
 * 对表单定义执行完整语义校验
 * 返回按严重级别排序的问题清单（error 在前）
 */
export function lintFormSchema(
	schema: FormSchema,
	options: LintOptions = {},
): LintIssue[] {
	const entries = walkFields(schema.fields, "fields");
	const keySet = new Set(entries.map((entry) => entry.field.key));

	const issues = [
		...lintDanglingRefs(entries, schema.rules),
		...detectComputedCycles(entries),
		...lintReferenceFields(entries, keySet, options),
		...lintFieldDetails(entries),
		...lintRuleConflicts(schema.rules),
		...lintCrossFormCycles(options),
	];

	return issues.sort((left, right) =>
		left.severity === right.severity ? 0 : left.severity === "error" ? -1 : 1,
	);
}

/** 是否阻断保存（存在 error 级问题） */
export function hasBlockingIssue(issues: readonly LintIssue[]): boolean {
	return issues.some((issue) => issue.severity === "error");
}

/** 面向 AI 回灌的紧凑清单：只保留定位与原因，避免浪费 token */
export function formatIssuesForAi(issues: readonly LintIssue[]): string {
	if (issues.length === 0) return "无问题";
	return issues
		.map(
			(issue) =>
				`- [${issue.severity}] ${issue.path} (${issue.code}): ${issue.message}`,
		)
		.join("\n");
}
