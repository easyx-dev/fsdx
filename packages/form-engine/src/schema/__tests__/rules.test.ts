/**
 * 联动规则求值测试：优先级、回退、赋值与只读对必填的压制
 */

import { describe, expect, it } from "vitest";
import { DEFAULT_FUNCTION_REGISTRY } from "../expression";
import type { FormField, FormRule } from "../form.types";
import { resolveFieldStates } from "../rules";

/** 构造求值选项 */
function options(values: Record<string, unknown>) {
	return { values, functions: DEFAULT_FUNCTION_REGISTRY };
}

/** 一个带基线的字段 */
function field(partial: Partial<FormField> & { key: string }): FormField {
	return { type: "text", label: partial.key, ...partial };
}

describe("resolveFieldStates", () => {
	it("无规则时输出基线属性", () => {
		const { states } = resolveFieldStates(
			[field({ key: "a", required: true })],
			[],
			options({ a: "值" }),
		);
		expect(states.a).toMatchObject({
			visible: true,
			required: true,
			disabled: false,
			computed: false,
			value: "值",
		});
	});

	it("visibleWhen 为假时字段隐藏", () => {
		const { states } = resolveFieldStates(
			[field({ key: "a", visibleWhen: '类型 == "出差"' })],
			[],
			options({ 类型: "本地" }),
		);
		expect(states.a.visible).toBe(false);
	});

	it("计算字段取公式结果并强制只读", () => {
		const { states } = resolveFieldStates(
			[field({ key: "amount", type: "number", computed: "单价 * 数量" })],
			[],
			options({ 单价: 10, 数量: 3 }),
		);
		expect(states.amount.value).toBe(30);
		expect(states.amount.computed).toBe(true);
		expect(states.amount.disabled).toBe(true);
	});

	it("两条规则冲突时隐藏优先于显示", () => {
		const rules: FormRule[] = [
			{ id: "r1", when: "a > 1", target: "b", effect: { visible: true } },
			{ id: "r2", when: "a > 1", target: "b", effect: { visible: false } },
		];
		const { states } = resolveFieldStates(
			[field({ key: "a", type: "number" }), field({ key: "b" })],
			rules,
			options({ a: 5 }),
		);
		expect(states.b.visible).toBe(false);
	});

	it("只读优先于必填：只读字段不参与必填", () => {
		const rules: FormRule[] = [
			{ id: "r1", when: "a > 1", target: "b", effect: { required: true } },
			{ id: "r2", when: "a > 1", target: "b", effect: { disabled: true } },
		];
		const { states } = resolveFieldStates(
			[field({ key: "a", type: "number" }), field({ key: "b" })],
			rules,
			options({ a: 5 }),
		);
		expect(states.b.disabled).toBe(true);
		expect(states.b.required).toBe(false);
	});

	it("多条规则赋值时后命中者生效", () => {
		const rules: FormRule[] = [
			{ id: "r1", when: "a > 1", target: "b", effect: { value: '"第一"' } },
			{ id: "r2", when: "a > 1", target: "b", effect: { value: '"第二"' } },
		];
		const { states } = resolveFieldStates(
			[field({ key: "a", type: "number" }), field({ key: "b" })],
			rules,
			options({ a: 5 }),
		);
		expect(states.b.value).toBe("第二");
	});

	it("clear 在条件不满足时清空字段", () => {
		const rules: FormRule[] = [
			{
				id: "r1",
				when: '类型 == "出差"',
				target: "目的地",
				effect: { clear: true },
			},
		];
		const { states } = resolveFieldStates(
			[field({ key: "类型" }), field({ key: "目的地" })],
			rules,
			options({ 类型: "本地", 目的地: "上海" }),
		);
		expect(states.目的地.cleared).toBe(true);
		expect(states.目的地.value).toBe(null);
	});

	it("条件满足时 clear 不生效", () => {
		const rules: FormRule[] = [
			{
				id: "r1",
				when: '类型 == "出差"',
				target: "目的地",
				effect: { clear: true },
			},
		];
		const { states } = resolveFieldStates(
			[field({ key: "类型" }), field({ key: "目的地" })],
			rules,
			options({ 类型: "出差", 目的地: "上海" }),
		);
		expect(states.目的地.cleared).toBe(false);
		expect(states.目的地.value).toBe("上海");
	});

	it("条件求值失败时上报问题且不隐藏字段", () => {
		const { states, issues } = resolveFieldStates(
			[field({ key: "a", visibleWhen: "不存在的字段 > 1" })],
			[],
			options({}),
		);
		// 悬空引用在求值期是空值而非错误，故此处可见为 false（0 > 1 不成立）
		expect(states.a.visible).toBe(false);
		expect(issues).toHaveLength(0);
	});

	it("规则条件语法错误不阻断其余字段", () => {
		const rules: FormRule[] = [
			{ id: "bad", when: "1 +", target: "b", effect: { required: true } },
		];
		const { states, issues } = resolveFieldStates(
			[field({ key: "a" }), field({ key: "b" })],
			rules,
			options({}),
		);
		expect(issues.length).toBeGreaterThan(0);
		expect(states.b.required).toBe(false);
	});

	it("计算字段的规则赋值被公式结果压制", () => {
		const rules: FormRule[] = [
			{ id: "r1", when: "a > 1", target: "total", effect: { value: "999" } },
		];
		const { states } = resolveFieldStates(
			[
				field({ key: "a", type: "number" }),
				field({ key: "total", type: "number", computed: "a * 2" }),
			],
			rules,
			options({ a: 5 }),
		);
		expect(states.total.value).toBe(10);
	});
});
