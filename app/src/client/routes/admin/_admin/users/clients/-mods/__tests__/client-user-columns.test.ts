/**
 * 客户端用户列表「邮箱验证」列测试：StatusTag 取值表的键映射
 *
 * `StatusTag` 按 `options[String(value)]` 查表（见 `@fsdx/ui-spa/table`），键写错不会报错、
 * 只会静默渲染空标签，故这里断言列内实际传入的那份取值表——它由页头筛选共用的
 * `EMAIL_VERIFIED_OPTIONS` 派生而来，映射一旦错位即失败。
 */
import { describe, expect, it } from "vitest";
import type { ClientUserColumnsOptions } from "../clientUserColumns";
import { clientUserColumns } from "../clientUserColumns";

/** 列工厂只读选项拼装列定义，桩只需可无痛读任意属性 */
function stubOptions(): ClientUserColumnsOptions {
	const stub = () => undefined;
	return new Proxy(stub, {
		get: () => stubOptions(),
		apply: () => undefined,
	}) as unknown as ClientUserColumnsOptions;
}

/** 取「邮箱验证」列渲染出的 StatusTag 元素（带出它实际使用的取值表） */
function emailVerifiedTagOptions(): Record<string, { label: string }> {
	const column = clientUserColumns(stubOptions()).find(
		(item) => item.key === "emailVerified",
	) as
		| { render?: (value: boolean) => { props: Record<string, unknown> } }
		| undefined;
	if (!column?.render) throw new Error("未找到「邮箱验证」列或其 render");

	const element = column.render(true) as {
		props: { options: Record<string, { label: string }> };
	};
	return element.props.options;
}

describe("邮箱验证列", () => {
	it("按布尔值的字符串键命中标签文案", () => {
		const options = emailVerifiedTagOptions();

		expect(options.true?.label).toBe("已验证");
		expect(options.false?.label).toBe("未验证");
	});
});
