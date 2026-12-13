/**
 * 门户「表单管理」端到端：建表单 → 设计 → 权限/打印/自动化 → 导入 → 数据 → 发布
 *
 * 管理能力由客户端角色权限码授权（e2e 种子把 client01 绑定到 client-super-admin）；
 * 页面入口按权限显示，SFn 侧 clientPermGuard 仍是唯一权威。
 */

import type { Page } from "@playwright/test";
import { expect, test, uniqueName } from "../fixtures";

/** 从当前 URL 取表单定义 id（.../form-engine/<uuid>/design） */
function formIdFromUrl(page: Page): string {
	const match = page.url().match(/\/form-engine\/([0-9a-f-]{36})\//);
	if (!match) throw new Error("URL 中未找到表单 id");
	return match[1];
}

/** 点击「设计」进入设计页（同窗口，standalone 全屏，无门户公共 header） */
async function openDesign(page: Page, rowName: string | RegExp): Promise<Page> {
	await page
		.getByRole("row", { name: rowName })
		.getByRole("link", { name: /设\s*计/ })
		.click();
	await page.waitForURL(/\/design$/);
	return page;
}

/** 在员工表单中心点击指定表单的「填写」 */
async function openFormFromCenter(page: Page, name: string) {
	await page.goto("/portal");
	const card = page.locator(".ant-card").filter({ hasText: name }).first();
	await card.getByRole("button", { name: /填\s*写/ }).click();
	await page.waitForURL(/\/portal\/form-engine\//);
}

/** 在设计器 header 点发布并确认 Popconfirm */
async function publishFromDesign(design: Page) {
	await design.getByRole("button", { name: /发\s*布/ }).click();
	const popover = design.locator(".ant-popover").filter({
		hasText: "发布后员工立即可见",
	});
	await popover.getByRole("button", { name: /发\s*布/ }).click();
	await expect(design.getByText(/已发布 v\d+/)).toBeVisible();
}

test.describe("门户表单管理", () => {
	test("创建 → 设计 → 发布 → 员工表单中心可见", async ({
		clientPage: page,
	}) => {
		const formName = uniqueName("门户表单");
		const formCode = `portal_${Date.now().toString(36)}`;

		await page.goto("/portal");
		await page.getByRole("menuitem", { name: /表单管理/ }).click();
		await page.waitForURL("**/portal/manage/form-engine");
		await expect(page.getByRole("heading", { name: "表单管理" })).toBeVisible();

		// 新建
		await page.getByRole("button", { name: /新建表单/ }).click();
		await page.getByPlaceholder("例如 travel_expense").fill(formCode);
		await page.getByPlaceholder("例如 差旅报销单").fill(formName);
		await page.getByRole("button", { name: /确\s*定|OK/ }).click();
		await expect(page.getByText("表单已创建")).toBeVisible();

		// 进入设计器（独立窗口）加一个金额字段并保存
		const design = await openDesign(page, new RegExp(formName));
		const formId = formIdFromUrl(design);
		await expect(design.getByPlaceholder("搜索组件")).toBeVisible();

		// 顶栏表单名可就地编辑（单行输入，宽度随文本，保存后提示）
		await design.getByRole("button", { name: "编辑表单名称" }).click();
		const titleInput = design.getByRole("textbox").first();
		await titleInput.fill(`${formName}改`);
		await titleInput.press("Enter");
		await expect(design.getByText("表单名称已更新")).toBeVisible();

		// 原始 JSON 抽屉：展示当前 schema，可复制
		await design.getByRole("button", { name: "查看原始数据" }).click();
		const jsonDrawer = design
			.getByRole("dialog")
			.filter({ hasText: "表单原始数据" });
		await expect(jsonDrawer.locator("pre")).toContainText('"fields"');
		await design.keyboard.press("Escape");

		// 设备切换只影响画布预览宽度与 span 解析
		await design.getByText("手机", { exact: true }).click();
		const mobileFrame = design.locator('[data-device="mobile"]');
		await expect(mobileFrame).toBeVisible();
		const mobileBox = await mobileFrame.boundingBox();
		expect(mobileBox?.width ?? 0).toBeLessThanOrEqual(400);
		await design.getByText("桌面", { exact: true }).click();
		await expect(design.locator('[data-device="desktop"]')).toBeVisible();

		// 预览直接切画布（无弹窗），仍可配合设备切换
		await design.getByText("预览", { exact: true }).click();
		await expect(design.locator(".ant-form")).toBeVisible();
		await design.getByText("手机", { exact: true }).click();
		await expect(design.locator('[data-device="mobile"]')).toBeVisible();
		await design.getByText("设计", { exact: true }).click();
		await design.getByText("桌面", { exact: true }).click();

		await design.getByRole("button", { name: /金\s*额/ }).click();
		await design.getByRole("button", { name: /附\s*件/ }).click();

		// 画布多选（Ctrl 追加）→「加入对话」→ AI 面板出现选中 chips 与空态
		const frame = design.locator('[data-device="desktop"]');
		// 用字段 key 定位卡片（类型名同时出现在 label 与类型 Tag，会命中多个节点）
		await frame.getByText("money_copy", { exact: true }).click();
		// Meta（Cmd）+ 点击追加；macOS 的 Ctrl+点击会被浏览器当作右键，不能用于多选
		await frame
			.getByText("upload_copy", { exact: true })
			.click({ modifiers: ["Meta"] });
		await expect(design.getByText(/已选 2 个字段/)).toBeVisible();
		// 「加入对话」与卡片的复制/删除同组，悬停卡片即可操作整组选中字段
		await frame.getByText("upload_copy", { exact: true }).hover();
		await frame.getByRole("button", { name: "加入对话", exact: true }).click();
		const aiPanel = design.getByTestId("ai-chat-panel");
		await expect(aiPanel).toBeVisible();
		await expect(aiPanel.getByText("AI 表单助手")).toBeVisible();
		await expect(aiPanel.getByText("金额", { exact: true })).toBeVisible();
		await expect(aiPanel.getByText("附件", { exact: true })).toBeVisible();

		await design.getByRole("button", { name: /保\s*存/ }).click();
		await expect(design.getByText("草稿已保存")).toBeVisible();

		// 返回按钮回列表（standalone 设计页无公共顶栏，靠 header 返回）
		await design.getByRole("button", { name: "返回表单管理" }).click();
		await page.waitForURL("**/portal/manage/form-engine");
		await expect(page.getByRole("heading", { name: "表单管理" })).toBeVisible();
		// SPA 回退可能命中进入设计器前的 loader 缓存，刷新拿最新列表
		await page.reload();

		// 发布：切换开关
		const publishRow = page.getByRole("row", { name: new RegExp(formName) });
		await publishRow.getByRole("switch").click();
		await expect(page.getByText("已发布")).toBeVisible();

		// 员工表单中心出现该表单
		await page.goto("/portal");
		await expect(page.getByText(formName)).toBeVisible();
		void formId;
	});

	test("草稿不影响已发布表单，发布与版本切换后才生效", async ({
		clientPage: page,
	}) => {
		const formName = uniqueName("草稿表单");
		const formCode = `draft_${Date.now().toString(36)}`;

		await page.goto("/portal/manage/form-engine");
		await page.getByRole("button", { name: /新建表单/ }).click();
		await page.getByPlaceholder("例如 travel_expense").fill(formCode);
		await page.getByPlaceholder("例如 差旅报销单").fill(formName);
		await page.getByRole("button", { name: /确\s*定|OK/ }).click();
		await expect(page.getByText("表单已创建")).toBeVisible();

		// 首次发布 v1（仅初始标题字段）
		let design = await openDesign(page, new RegExp(formName));
		await publishFromDesign(design);
		await expect(design.getByText("v1", { exact: true })).toBeVisible();

		// 记录填写页地址，并确认当前只有标题字段
		await design.getByRole("button", { name: "返回表单管理" }).click();
		await page.waitForURL("**/portal/manage/form-engine");
		await openFormFromCenter(page, formName);
		const fillUrl = page.url();
		await expect(page.getByRole("heading", { name: formName })).toBeVisible();

		// 增加一个字段但只保存草稿：填写页仍用发布版，不出现新字段
		await page.goto("/portal/manage/form-engine");
		design = await openDesign(page, new RegExp(formName));
		await design.getByRole("button", { name: /多行文本/ }).click();
		await design.getByRole("button", { name: /保\s*存/ }).click();
		await expect(design.getByText("草稿已保存")).toBeVisible();
		await expect(design.getByText(/将发布为 v2/)).toBeVisible();

		await page.goto(fillUrl);
		await page.reload();
		await expect(
			page.locator(".ant-form-item").filter({ hasText: "多行文本" }),
		).toHaveCount(0);

		// 发布草稿 → v2，新字段才出现在填写页
		await page.goto("/portal/manage/form-engine");
		design = await openDesign(page, new RegExp(formName));
		await publishFromDesign(design);
		await expect(design.getByText("v2", { exact: true })).toBeVisible();
		await page.goto(fillUrl);
		await page.reload();
		await expect(
			page.locator(".ant-form-item").filter({ hasText: "多行文本" }),
		).toHaveCount(1);

		// 版本切换到 v1：载入为草稿（不立刻改线上），发布后成为 v3
		await page.goto("/portal/manage/form-engine");
		design = await openDesign(page, new RegExp(formName));
		await design.getByRole("button", { name: /配\s*置/ }).click();
		await design.getByRole("menuitem", { name: "版本切换" }).click();
		const dialog = design
			.getByRole("dialog")
			.filter({ hasText: "版本切换" })
			.first();
		await expect(dialog).toBeVisible();
		await dialog.getByRole("button", { name: "切换到此版本" }).click();
		await expect(design.getByText(/已载入 v1 为草稿/)).toBeVisible();
		await expect(design.getByText(/将发布为 v3/)).toBeVisible();

		// 切换只写入草稿：填写页仍是 v2 内容
		await page.goto(fillUrl);
		await page.reload();
		await expect(
			page.locator(".ant-form-item").filter({ hasText: "多行文本" }),
		).toHaveCount(1);

		// 发布 v3（基于 v1 的草稿）后新字段消失
		await page.goto("/portal/manage/form-engine");
		design = await openDesign(page, new RegExp(formName));
		await publishFromDesign(design);
		await expect(design.getByText("v3", { exact: true })).toBeVisible();
		await page.goto(fillUrl);
		await page.reload();
		await expect(
			page.locator(".ant-form-item").filter({ hasText: "多行文本" }),
		).toHaveCount(0);
	});

	test("权限 / 打印模板 / 自动化 / 导入 / 数据管理", async ({
		clientPage: page,
	}) => {
		const formName = uniqueName("配置表单");
		const formCode = `cfg_${Date.now().toString(36)}`;

		// 建表单（保持未发布，配置流程不需要员工可见）
		await page.goto("/portal/manage/form-engine");
		await page.getByRole("button", { name: /新建表单/ }).click();
		await page.getByPlaceholder("例如 travel_expense").fill(formCode);
		await page.getByPlaceholder("例如 差旅报销单").fill(formName);
		await page.getByRole("button", { name: /确\s*定|OK/ }).click();
		await expect(page.getByText("表单已创建")).toBeVisible();

		// 从设计页（独立窗口）拿 id
		const design = await openDesign(page, new RegExp(formName));
		const formId = formIdFromUrl(design);

		// 字段级权限：保存默认（全部可写）
		await page.goto(`/portal/manage/form-engine/${formId}/permissions`);
		await expect(page.getByText("字段级权限")).toBeVisible();
		await page.getByRole("button", { name: /保存字段权限/ }).click();
		await expect(page.getByText("字段权限已保存")).toBeVisible();
		// 数据权限：保存默认（全部数据）
		await page.getByText("数据权限", { exact: true }).click();
		await page.getByRole("button", { name: /保存数据权限/ }).click();
		await expect(page.getByText("数据权限已保存")).toBeVisible();

		// 打印模板
		await page.goto(`/portal/manage/form-engine/${formId}/print-templates`);
		await page.getByRole("button", { name: /新建模板/ }).click();
		await page.getByPlaceholder("例如 报销单（默认）").fill(uniqueName("模板"));
		await page.getByRole("button", { name: /确\s*定|OK/ }).click();
		await expect(page.getByText("模板已保存")).toBeVisible();

		// 自动化
		await page.goto(`/portal/manage/form-engine/${formId}/automations`);
		await page.getByRole("button", { name: /新建自动化/ }).click();
		await page.getByPlaceholder("自动化名称").fill(uniqueName("自动"));
		await page.getByRole("button", { name: /确\s*定|OK/ }).click();
		await expect(page.getByText("自动化已保存")).toBeVisible();

		// 导入 CSV（标题列自动映射）
		const importedTitle = uniqueName("导入数据");
		await page.goto(`/portal/manage/form-engine/${formId}/import`);
		await page.setInputFiles('input[type="file"]', {
			name: "import.csv",
			mimeType: "text/csv",
			buffer: Buffer.from(`标题\n${importedTitle}\n`, "utf-8"),
		});
		await expect(page.getByText(/已解析 1 行/)).toBeVisible();
		await page.getByRole("button", { name: /校验并预览/ }).click();
		await expect(page.getByText(/可导入 1 行/)).toBeVisible();
		await page.getByRole("button", { name: /确认导入 1 行/ }).click();
		await expect(page.getByText(/导入完成：成功 1 行/)).toBeVisible();

		// 数据管理页看到导入记录
		await page.goto(`/portal/manage/form-engine/${formId}/data`);
		await expect(page.getByRole("cell", { name: importedTitle })).toBeVisible();
	});

	test("中性主色下下拉选中项文字与背景可区分", async ({ clientPage: page }) => {
		await page.goto("/portal/manage/form-engine");
		const design = await openDesign(page, /请假单/);

		// 选中引用字段：属性分组默认全部展开，引用源下拉无需再点开折叠
		await design.getByText("工作交接人").first().click();
		const panel = design.locator('[data-testid="designer-side-panel"]');
		// 引用源下拉在默认展开的「引用配置」分节内（用 testid 定位，避免命中「插入字段」等前置下拉）
		const referenceSource = panel.getByTestId("field-reference-source");
		await expect(referenceSource).toBeVisible();
		// 侧栏固定满高，字段面板在 Tab 内容区内部滚动（Tab 头不随内容滚走）
		const overflowY = await panel
			.getByTestId("designer-side-scroll-field")
			.evaluate((element) => getComputedStyle(element).overflowY);
		expect(overflowY).toBe("auto");
		await referenceSource.click();

		const selected = design.locator(".ant-select-item-option-selected").first();
		await expect(selected).toBeVisible();
		// 选中项文字必须与选中底可区分（品牌主色派生选中态换色后仍须成立）
		const styles = await selected.evaluate((element) => {
			const computed = getComputedStyle(element);
			return { color: computed.color, background: computed.backgroundColor };
		});
		expect(styles.color).not.toBe(styles.background);

		// 预览注入引用运行时：引用字段渲染为可搜索下拉，而不是降级的「—」
		await design.getByText("预览", { exact: true }).click();
		await expect(
			design.locator(".ant-form").getByRole("combobox").first(),
		).toBeVisible();
	});

	test("暗色模式下主按钮文字与背景可区分", async ({ clientPage: page }) => {
		await page.goto("/portal/manage/form-engine");
		await page.evaluate(() => localStorage.setItem("client-theme", "dark"));
		await page.reload();
		await expect(page.locator("html")).toHaveAttribute(
			"data-theme",
			"client-purple-dark",
		);

		await page
			.getByRole("row", { name: /请假单/ })
			.getByRole("link", { name: /设\s*计/ })
			.click();
		await page.waitForURL(/\/design$/);

		const save = page.getByRole("button", { name: /保\s*存/ });
		const styles = await save.evaluate((element) => {
			const computed = getComputedStyle(element);
			return { color: computed.color, background: computed.backgroundColor };
		});
		expect(
			contrastRatio(styles.color, styles.background),
		).toBeGreaterThanOrEqual(4.5);
	});

	test("AI 对话流式补丁 → 应用 → 保存", async ({ clientPage: page }) => {
		const formName = uniqueName("AI表单");
		const formCode = `ai_${Date.now().toString(36)}`;

		await page.goto("/portal/manage/form-engine");
		await page.getByRole("button", { name: /新建表单/ }).click();
		await page.getByPlaceholder("例如 travel_expense").fill(formCode);
		await page.getByPlaceholder("例如 差旅报销单").fill(formName);
		await page.getByRole("button", { name: /确\s*定|OK/ }).click();
		await expect(page.getByText("表单已创建")).toBeVisible();

		const design = await openDesign(page, new RegExp(formName));

		// 拦截 AI 端点：用固定 SSE 回放「正文 + 补丁」，不依赖真实厂商
		const patch = {
			operations: [
				{
					op: "add_field",
					field: { key: "remark", type: "textarea", label: "备注" },
				},
			],
		};
		// 同一条回复里带一个结构非法的旧补丁 + 修正后的合法补丁：
		// 客户端必须跳过坏块、取最后一个合法补丁（历史修复轮次会残留在同一气泡里）
		const invalidPatch = { operations: [{ op: "set_form", title: "旧标题" }] };
		// 长正文用于验证消息区内部滚动（而不是把面板撑出视口）
		const filler = Array.from(
			{ length: 24 },
			(_, index) => `第 ${index + 1} 行说明：字段与布局会按指令调整。`,
		).join("\n");
		const reply = [
			"已按需求处理。",
			"```json",
			JSON.stringify(invalidPatch),
			"```",
			"（校验未通过，正在自动修正）",
			"已新增备注字段。",
			filler,
			"```json",
			JSON.stringify(patch),
			"```",
		].join("\n");
		await design.route("**/api/form-engine/ai-chat", async (route) => {
			const messageId = "mock-form-assistant";
			const body = [
				{ type: "TEXT_MESSAGE_START", messageId, role: "assistant" },
				{ type: "TEXT_MESSAGE_CONTENT", messageId, delta: reply },
				{ type: "TEXT_MESSAGE_END", messageId },
			]
				.map((event) => `data: ${JSON.stringify(event)}\n\n`)
				.join("");
			await route.fulfill({
				status: 200,
				headers: { "content-type": "text/event-stream" },
				body,
			});
		});

		await design.getByRole("tab", { name: "AI" }).click();
		const aiPanel = design.getByTestId("ai-chat-panel");
		await expect(aiPanel.getByText("AI 表单助手")).toBeVisible();

		// 对话区自身滚动、输入区常驻面板底部（不随外层面板滚动）
		const messageList = aiPanel.getByTestId("ai-chat-messages");
		expect(
			await messageList.evaluate((el) => getComputedStyle(el).overflowY),
		).toBe("auto");
		const panelBox = await aiPanel.boundingBox();
		const composerBox = await aiPanel
			.getByTestId("ai-chat-composer")
			.boundingBox();
		expect(panelBox && composerBox).toBeTruthy();
		if (panelBox && composerBox) {
			expect(
				Math.abs(
					panelBox.y + panelBox.height - (composerBox.y + composerBox.height),
				),
			).toBeLessThan(2);
		}

		await aiPanel
			.getByPlaceholder(/描述要创建或调整的表单/)
			.fill("加一个备注字段");
		await aiPanel.getByRole("button", { name: /发\s*送/ }).click();

		// 流式正文 + 候选补丁卡片；修正过程（前一轮说明）也保留在气泡里
		await expect(aiPanel.getByText("已新增备注字段。")).toBeVisible();
		await expect(aiPanel.getByText("已按需求处理。")).toBeVisible();
		await expect(aiPanel.getByText(/待应用的改动/)).toBeVisible();

		// 长内容必须落在消息区内部滚动，面板不被撑出视口；输入区仍贴底
		const metrics = await messageList.evaluate((element) => ({
			overflow: getComputedStyle(element).overflowY,
			client: element.clientHeight,
			scroll: element.scrollHeight,
		}));
		expect(metrics.overflow).toBe("auto");
		expect(metrics.scroll).toBeGreaterThan(metrics.client);
		const viewport = design.viewportSize();
		const panelAfter = await aiPanel.boundingBox();
		const composerAfter = await aiPanel
			.getByTestId("ai-chat-composer")
			.boundingBox();
		expect(panelAfter && composerAfter && viewport).toBeTruthy();
		if (panelAfter && composerAfter && viewport) {
			expect(panelAfter.y + panelAfter.height).toBeLessThanOrEqual(
				viewport.height + 1,
			);
			expect(
				Math.abs(
					panelAfter.y +
						panelAfter.height -
						(composerAfter.y + composerAfter.height),
				),
			).toBeLessThan(2);
		}
		await aiPanel.getByRole("button", { name: /应用改动/ }).click();
		await expect(design.getByText("已应用到画布，保存后生效")).toBeVisible();
		await expect(
			design
				.locator('[data-device="desktop"]')
				.getByText("remark", { exact: true }),
		).toBeVisible();

		await design.getByRole("button", { name: /保\s*存/ }).click();
		await expect(design.getByText("草稿已保存")).toBeVisible();
	});

	test("AI 历史会话与新建会话", async ({ clientPage: page }) => {
		const formName = uniqueName("AI会话");
		const formCode = `ai_${Date.now().toString(36)}`;

		await page.goto("/portal/manage/form-engine");
		await page.getByRole("button", { name: /新建表单/ }).click();
		await page.getByPlaceholder("例如 travel_expense").fill(formCode);
		await page.getByPlaceholder("例如 差旅报销单").fill(formName);
		await page.getByRole("button", { name: /确\s*定|OK/ }).click();
		await expect(page.getByText("表单已创建")).toBeVisible();

		const design = await openDesign(page, new RegExp(formName));

		// 两次对话返回不同正文，用于断言会话切换后消息互不串台
		let calls = 0;
		await design.route("**/api/form-engine/ai-chat", async (route) => {
			calls += 1;
			const messageId = `mock-form-assistant-${calls}`;
			const content = calls === 1 ? "第一条回复" : "第二条回复";
			const body = [
				{ type: "TEXT_MESSAGE_START", messageId, role: "assistant" },
				{ type: "TEXT_MESSAGE_CONTENT", messageId, delta: content },
				{ type: "TEXT_MESSAGE_END", messageId },
			]
				.map((event) => `data: ${JSON.stringify(event)}\n\n`)
				.join("");
			await route.fulfill({
				status: 200,
				headers: { "content-type": "text/event-stream" },
				body,
			});
		});

		await design.getByRole("tab", { name: "AI" }).click();
		const aiPanel = design.getByTestId("ai-chat-panel");
		const send = async (text: string) => {
			await aiPanel.getByPlaceholder(/描述要创建或调整的表单/).fill(text);
			await aiPanel.getByRole("button", { name: /发\s*送/ }).click();
		};

		// 快捷指令菜单项带图标（预设三项均可辨识）
		await aiPanel.getByTestId("ai-chat-commands").click();
		await expect(
			design.getByTestId("ai-chat-menu-item-preset-travel").locator(".anticon"),
		).toBeVisible();
		await expect(
			design
				.getByTestId("ai-chat-menu-item-preset-required")
				.locator(".anticon"),
		).toBeVisible();
		await design.keyboard.press("Escape");

		await send("第一个问题");
		await expect(aiPanel.getByText("第一条回复")).toBeVisible();

		// 新建会话：旧对话保留在历史里，面板回到空态
		await aiPanel.getByTestId("ai-chat-new-session").click();
		await expect(aiPanel.getByText("AI 表单助手")).toBeVisible();

		await send("第二个问题");
		await expect(aiPanel.getByText("第二条回复")).toBeVisible();

		// 历史列表：两条会话按标题展示（标题取首条指令）
		await aiPanel.getByTestId("ai-chat-history").click();
		await expect(
			design.getByRole("button", { name: /^第一个问题/ }),
		).toBeVisible();
		await expect(
			design.getByRole("button", { name: /^第二个问题/ }),
		).toBeVisible();

		// 切回第一条会话，消息与当前会话互不串台
		await design.getByRole("button", { name: /^第一个问题/ }).click();
		await expect(aiPanel.getByText("第一条回复")).toBeVisible();
		await expect(aiPanel.getByText("第二条回复")).toHaveCount(0);
	});

	test("思考过程随会话落库，刷新后仍可回看", async ({ clientPage: page }) => {
		const formName = uniqueName("思考会话");
		const formCode = `think_${Date.now().toString(36)}`;

		await page.goto("/portal/manage/form-engine");
		await page.getByRole("button", { name: /新建表单/ }).click();
		await page.getByPlaceholder("例如 travel_expense").fill(formCode);
		await page.getByPlaceholder("例如 差旅报销单").fill(formName);
		await page.getByRole("button", { name: /确\s*定|OK/ }).click();
		await expect(page.getByText("表单已创建")).toBeVisible();

		const design = await openDesign(page, new RegExp(formName));
		await design.route("**/api/form-engine/ai-chat", async (route) => {
			const messageId = "mock-form-thinking";
			const body = [
				{ type: "TEXT_MESSAGE_START", messageId, role: "assistant" },
				{
					type: "REASONING_MESSAGE_CONTENT",
					messageId,
					delta: "先确认字段含义，再决定改动。",
				},
				{ type: "TEXT_MESSAGE_CONTENT", messageId, delta: "已了解这个表单。" },
				{ type: "TEXT_MESSAGE_END", messageId },
			]
				.map((event) => `data: ${JSON.stringify(event)}\n\n`)
				.join("");
			await route.fulfill({
				status: 200,
				headers: { "content-type": "text/event-stream" },
				body,
			});
		});

		await design.getByRole("tab", { name: "AI" }).click();
		const aiPanel = design.getByTestId("ai-chat-panel");
		await aiPanel
			.getByPlaceholder(/描述要创建或调整的表单/)
			.fill("先分析一下这个表单");
		await aiPanel.getByRole("button", { name: /发\s*送/ }).click();

		await expect(aiPanel.getByText("已了解这个表单。")).toBeVisible();
		await expect(aiPanel.getByTestId("ai-chat-thinking")).toBeVisible();

		// 等历史列表出现该会话，确认对话已落库，再刷新页面
		await aiPanel.getByTestId("ai-chat-history").click();
		await expect(
			design.getByRole("button", { name: /^先分析一下这个表单/ }),
		).toBeVisible();
		await design.keyboard.press("Escape");

		await design.reload();
		await expect(design.getByTestId("designer-side-panel")).toBeVisible();
		await design.getByRole("tab", { name: "AI" }).click();
		const restored = design.getByTestId("ai-chat-panel");
		await expect(restored.getByText("已了解这个表单。")).toBeVisible();
		// 思考内容从消息 meta 还原为 thinking part，刷新后仍在气泡里
		await expect(restored.getByTestId("ai-chat-thinking")).toBeVisible();
		await expect(
			restored.getByText("先确认字段含义，再决定改动。"),
		).toBeVisible();
	});

	test("右栏字段按类型门控 + 规则卡片操作", async ({ clientPage: page }) => {
		await page.goto("/portal/manage/form-engine");
		const design = await openDesign(page, /请假单/);
		const panel = design.locator('[data-testid="designer-side-panel"]');
		const frame = design.locator('[data-device="desktop"]');

		// 数值字段：出现校验规则（数值范围）与统计声明，不出现数据源与长度限制
		await frame.getByText("days", { exact: true }).click();
		await expect(panel.getByText("校验规则", { exact: true })).toBeVisible();
		await expect(panel.getByText("数值范围", { exact: true })).toBeVisible();
		await expect(panel.getByText("长度限制", { exact: true })).toHaveCount(0);
		await expect(panel.getByText("数据源", { exact: true })).toHaveCount(0);
		await expect(panel.getByText("统计声明", { exact: true })).toBeVisible();
		await expect(panel.getByText("默认值", { exact: true })).toBeVisible();

		// 规则 Tab：空态 → 新增 → 目标与动作摘要 → 复制 → 删除
		await panel.getByRole("tab", { name: /^规则/ }).click();
		await expect(panel.getByText("还没有联动规则")).toBeVisible();
		await panel.getByRole("button", { name: /添加规则/ }).click();
		await expect(panel.getByText("#1", { exact: true })).toBeVisible();
		await expect(panel.getByText("未设置动作")).toBeVisible();

		await panel.getByTestId("rule-when-0").fill("days > 2");
		await panel.getByTestId("rule-target-0").click();
		await design
			.locator(".ant-select-item-option")
			.filter({ hasText: "请假事由 · reason" })
			.click();
		await panel.getByRole("switch", { name: "必填" }).click();
		// 折叠后卡片头仍能看出这条规则做什么
		const ruleHeader = panel.locator('button[aria-label="规则 1"]');
		await expect(ruleHeader.getByText("必填")).toBeVisible();

		await panel.getByRole("button", { name: "复制规则" }).click();
		await expect(panel.locator('button[aria-label="规则 2"]')).toBeVisible();
		await panel.getByRole("button", { name: "删除规则" }).first().click();
		await expect(panel.locator('button[aria-label="规则 2"]')).toHaveCount(0);
	});

	test("右栏表单设置：分节与单据编号示例", async ({ clientPage: page }) => {
		await page.goto("/portal/manage/form-engine");
		const design = await openDesign(page, /费用报销单/);
		const panel = design.locator('[data-testid="designer-side-panel"]');
		await panel.getByRole("tab", { name: "设置" }).click();

		// 四节默认展开，关联字段的候选展示「名称 · key」
		await expect(panel.getByText("关联字段", { exact: true })).toBeVisible();
		await expect(panel.getByText("单据编号", { exact: true })).toBeVisible();
		await expect(
			panel.getByText("报销人 · applicant", { exact: true }),
		).toBeVisible();
		// 编号示例与实际取号同口径：前缀 + 日期段 + 补零流水
		await expect(panel.getByTestId("serial-preview")).toHaveText(
			/^BX-\d{6}0001$/,
		);
	});
});

/** 相对亮度对比度（WCAG）：用于锁定「文字压同色底」类回归 */
function contrastRatio(foreground: string, background: string): number {
	const luminance = (color: string) => {
		const channels = (color.match(/[\d.]+/g) ?? [])
			.slice(0, 3)
			.map((value) => Number(value) / 255)
			.map((value) =>
				value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
			);
		return (
			0.2126 * (channels[0] ?? 0) +
			0.7152 * (channels[1] ?? 0) +
			0.0722 * (channels[2] ?? 0)
		);
	};
	const first = luminance(foreground);
	const second = luminance(background);
	const lighter = Math.max(first, second);
	const darker = Math.min(first, second);
	return (lighter + 0.05) / (darker + 0.05);
}
