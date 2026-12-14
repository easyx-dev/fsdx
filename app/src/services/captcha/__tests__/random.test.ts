/**
 * 随机生成工具测试：闭区间取整、Fisher–Yates 洗牌、灰度色值
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { greyColor, int, shuffle } from "../random";

/** 令 Math.random 依次返回固定序列，便于断言边界值 */
function stubRandom(...values: number[]): void {
	let i = 0;
	vi.spyOn(Math, "random").mockImplementation(
		() => values[Math.min(i++, values.length - 1)],
	);
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("int", () => {
	it("Math.random 为 0 时取到区间下限", () => {
		stubRandom(0);
		expect(int(3, 9)).toBe(3);
	});

	it("Math.random 逼近 1 时取到区间上限（闭区间）", () => {
		stubRandom(0.999999999);
		expect(int(3, 9)).toBe(9);
	});

	it("上下限相等时恒定返回该值", () => {
		stubRandom(0);
		expect(int(5, 5)).toBe(5);
		stubRandom(0.99);
		expect(int(5, 5)).toBe(5);
	});

	it("负数区间同样闭区间取值", () => {
		stubRandom(0);
		expect(int(-4, -2)).toBe(-4);
		stubRandom(0.999999999);
		expect(int(-4, -2)).toBe(-2);
	});

	it("多次取值的分布覆盖区间内全部整数", () => {
		const seen = new Set<number>();
		for (let i = 0; i < 2000; i++) seen.add(int(0, 4));
		expect([...seen].sort()).toEqual([0, 1, 2, 3, 4]);
	});

	it("取值不会越过上下限", () => {
		for (let i = 0; i < 500; i++) {
			const v = int(10, 20);
			expect(v).toBeGreaterThanOrEqual(10);
			expect(v).toBeLessThanOrEqual(20);
			expect(Number.isInteger(v)).toBe(true);
		}
	});
});

describe("shuffle", () => {
	it("保留全部元素且不重复（长度不变）", () => {
		stubRandom(0.5);
		const result = shuffle(["a", "b", "c", "d", "e"]);
		expect(result).toHaveLength(5);
		expect([...result].sort()).toEqual(["a", "b", "c", "d", "e"]);
	});

	it("原地打乱并返回同一数组引用", () => {
		const items = [1, 2, 3, 4];
		expect(shuffle(items)).toBe(items);
	});

	it("空数组返回空数组", () => {
		expect(shuffle([] as number[])).toEqual([]);
	});

	it("单元素数组保持不变", () => {
		expect(shuffle(["only"])).toEqual(["only"]);
	});

	it("Math.random 为 0 时按 Fisher–Yates 依次与首元素交换", () => {
		// i=3: j=0 → [4,2,3,1]；i=2: j=0 → [3,2,4,1]；i=1: j=0 → [2,3,4,1]
		stubRandom(0);
		expect(shuffle([1, 2, 3, 4])).toEqual([2, 3, 4, 1]);
	});

	it("多次打乱能产生不同顺序（非恒等排列）", () => {
		const source = [1, 2, 3, 4, 5, 6];
		const orders = new Set<string>();
		for (let i = 0; i < 200; i++) {
			orders.add(shuffle([...source]).join(","));
		}
		expect(orders.size).toBeGreaterThan(1);
	});
});

describe("greyColor", () => {
	it("返回 #rrggbb 缩写形式的灰度色（三位同位十六进制）", () => {
		const color = greyColor();
		expect(color).toMatch(/^#[0-9a-f]{3}$/);
		expect(color[1]).toBe(color[2]);
		expect(color[2]).toBe(color[3]);
	});

	it("默认取 1~9 的十六进制字符", () => {
		stubRandom(0);
		expect(greyColor()).toBe("#111");
		stubRandom(0.999999999);
		expect(greyColor()).toBe("#999");
	});

	it("自定义区间时可取到十六进制字母", () => {
		stubRandom(0);
		expect(greyColor(10, 15)).toBe("#aaa");
		stubRandom(0.999999999);
		expect(greyColor(10, 15)).toBe("#fff");
	});

	it("灰度值始终落在给定区间内", () => {
		for (let i = 0; i < 300; i++) {
			const value = Number.parseInt(greyColor(3, 7).slice(1, 2), 16);
			expect(value).toBeGreaterThanOrEqual(3);
			expect(value).toBeLessThanOrEqual(7);
		}
	});
});
