/**
 * 测试专用 Drizzle 条件断言工具：把 SQL 条件对象递归展开为可断言的文本
 *
 * `db.select().from().where(cond)` 的 `cond` 是不透明的 drizzle SQL 对象，
 * 无法直接比对；本工具递归走入 `queryChunks` / `value`，收集其中的字符串片段并拼接，
 * 供「筛选条件是否真的进了 where」这类语义断言使用（对列名与绑定值都可能命中）。
 * 仅在测试文件内使用，禁止被生产代码引用。
 */

/**
 * 递归提取 drizzle SQL 对象的 SQL 文本（小写）
 *
 * 两处必要的收敛：
 * - **跳过 `table` 反向引用**：drizzle 的列对象带 `table` 指向整张表，顺带会走出该表全部列名，
 *   未参与筛选的列也会出现在文本里（负向断言随之失效）。
 * - **WeakSet 防环**：SQL 对象之间互相指回，朴素递归会栈溢出。
 */
export function extractSqlText(value: unknown): string {
	const out: string[] = [];
	const seen = new WeakSet<object>();
	const walk = (node: unknown): void => {
		if (Array.isArray(node)) {
			for (const item of node) walk(item);
			return;
		}
		if (node === null || typeof node !== "object") {
			if (typeof node === "string") out.push(node);
			return;
		}
		if (seen.has(node)) return;
		seen.add(node);
		const obj = node as Record<string, unknown>;
		if (Array.isArray(obj.queryChunks)) {
			for (const chunk of obj.queryChunks) walk(chunk);
			return;
		}
		if (Array.isArray(obj.value)) {
			for (const v of obj.value) walk(v);
			return;
		}
		for (const [key, v] of Object.entries(obj)) {
			if (key === "table") continue;
			walk(v);
		}
	};
	walk(value);
	return out.join("").toLowerCase();
}
