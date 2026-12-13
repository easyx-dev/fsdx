/**
 * AI 对话调试台 e2e：变更前确认 / 自动确认 / 图片消息
 *
 * 端点 `/api/ai-chat-stream` 用固定 AG-UI 事件流回放模拟模型输出，不依赖真实厂商；
 * 图片上传走真实文件存储（root 账号具备 FILE_UPLOAD 权限）。
 */

import { expect, goto, test } from "../fixtures";

/** 1x1 透明 PNG */
const PNG_1PX = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
	"base64",
);

/** 构造「正文 + JSON 变更块」的 AG-UI SSE 响应（结束事件由客户端连接适配器补齐） */
function sseReply(prose: string, operations: unknown): string {
	const content = `${prose}\n\n\`\`\`json\n${JSON.stringify({ operations })}\n\`\`\``;
	const messageId = "mock-assistant";
	const events = [
		{ type: "TEXT_MESSAGE_START", messageId, role: "assistant" },
		{ type: "TEXT_MESSAGE_CONTENT", messageId, delta: content },
		{ type: "TEXT_MESSAGE_END", messageId },
	];
	return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
}

const OPERATIONS = [
	{ op: "set", key: "title", label: "审批模板标题", value: "差旅报销申请" },
	{ op: "set", key: "limit", label: "金额上限", value: "5000" },
];

const ADMIN_DEMO = "/admin/demo/ai-chat";

test.describe("AI 对话调试台", () => {
	test.beforeEach(async ({ adminPage }) => {
		await goto(adminPage, ADMIN_DEMO);
	});

	test("变更前确认：候选卡片应用后写入右侧预览", async ({ adminPage }) => {
		await adminPage.route("**/api/ai-chat-stream**", async (route) => {
			await route.fulfill({
				status: 200,
				headers: { "content-type": "text/event-stream" },
				body: sseReply("已生成模板说明。", OPERATIONS),
			});
		});

		const panel = adminPage.getByTestId("ai-chat-panel");
		await panel
			.getByPlaceholder(/描述要生成或修改的内容/)
			.fill("生成差旅报销模板");
		await panel.getByRole("button", { name: /发\s*送/ }).click();

		// 正文剥离 JSON 块，候选卡片出现
		await expect(panel.getByText("已生成模板说明。")).toBeVisible();
		await expect(panel.getByText(/待应用的变更/)).toBeVisible();
		expect(await panel.getByText(/"operations"/).count()).toBe(0);

		// 右侧预览在应用前为空
		await expect(adminPage.getByText("暂无变更")).toBeVisible();

		await panel.getByRole("button", { name: /应用变更/ }).click();
		await expect(adminPage.getByText("审批模板标题")).toBeVisible();
		await expect(adminPage.getByText("差旅报销申请")).toBeVisible();
		await expect(panel.getByText("已应用到右侧预览")).toBeVisible();
	});

	test("自动确认：回复完成即应用，不出现候选卡片", async ({ adminPage }) => {
		await adminPage.route("**/api/ai-chat-stream**", async (route) => {
			await route.fulfill({
				status: 200,
				headers: { "content-type": "text/event-stream" },
				body: sseReply("已自动调整上限。", OPERATIONS),
			});
		});

		await adminPage.getByTestId("ai-chat-mode-toggle").click();
		await adminPage.getByTestId("ai-chat-menu-item-mode-auto").click();

		const panel = adminPage.getByTestId("ai-chat-panel");
		await panel
			.getByPlaceholder(/描述要生成或修改的内容/)
			.fill("把金额上限改为 5000");
		await panel.getByRole("button", { name: /发\s*送/ }).click();

		await expect(panel.getByText("已自动调整上限。")).toBeVisible();
		await expect(panel.getByText(/待应用的变更/)).toHaveCount(0);
		await expect(
			adminPage.getByText("金额上限", { exact: true }),
		).toBeVisible();
		await expect(panel.getByText("已自动应用")).toBeVisible();
	});

	test("快捷指令：+ 按钮与 / 唤起，提示词填入输入框", async ({ adminPage }) => {
		const panel = adminPage.getByTestId("ai-chat-panel");
		const textarea = panel.getByPlaceholder(/描述要生成或修改的内容/);

		// + 按钮唤起，点击提示词项追加到输入框
		await panel.getByTestId("ai-chat-commands").click();
		await adminPage.getByTestId("ai-chat-menu-item-limit").click();
		await expect(textarea).toHaveValue(/金额上限改为 5000/);

		// 输入 / 同样唤起，且触发字符不留在输入框
		await textarea.fill("");
		await textarea.type("/");
		await expect(
			adminPage.getByTestId("ai-chat-menu-item-upload"),
		).toBeVisible();
		await expect(textarea).toHaveValue("");
	});

	test("图片消息：上传后随请求发送多模态 parts", async ({ adminPage }) => {
		let requestBody: unknown;
		await adminPage.route("**/api/ai-chat-stream**", async (route) => {
			requestBody = route.request().postDataJSON();
			await route.fulfill({
				status: 200,
				headers: { "content-type": "text/event-stream" },
				body: sseReply("已收到图片。", OPERATIONS),
			});
		});

		const panel = adminPage.getByTestId("ai-chat-panel");
		// 快捷指令菜单：默认含图片上传 / 从图片库选择
		await panel.getByTestId("ai-chat-commands").click();
		await expect(
			adminPage.getByTestId("ai-chat-menu-item-upload"),
		).toBeVisible();
		await expect(
			adminPage.getByTestId("ai-chat-menu-item-library"),
		).toBeVisible();

		const chooserPromise = adminPage.waitForEvent("filechooser");
		await adminPage.getByTestId("ai-chat-menu-item-upload").click();
		const chooser = await chooserPromise;
		await chooser.setFiles({
			name: "demo.png",
			mimeType: "image/png",
			buffer: PNG_1PX,
		});
		// 上传完成后输入区上方出现待发送缩略图
		await expect(panel.locator('img[alt="待发送图片"]')).toBeVisible();

		await panel.getByPlaceholder(/描述要生成或修改的内容/).fill("看图生成模板");
		await panel.getByRole("button", { name: /发\s*送/ }).click();

		await expect(panel.getByText("已收到图片。")).toBeVisible();
		// 用户气泡展示附件缩略图
		await expect(
			panel.getByTestId("ai-chat-messages").locator("img"),
		).toBeVisible();

		// 图片经 AG-UI 请求体的 forwardedProps 伴随本轮发送
		const forwardedProps = (
			requestBody as {
				forwardedProps?: { attachments?: Array<{ dataUrl?: string }> };
			}
		).forwardedProps;
		expect(forwardedProps?.attachments?.[0]?.dataUrl).toContain(
			"data:image/png;base64,",
		);
	});

	test("思考过程可折叠且限高滚动", async ({ adminPage }) => {
		const thinking = Array.from(
			{ length: 40 },
			(_, index) => `第 ${index + 1} 步：拆解需求并核对字段。`,
		).join("\n");
		await adminPage.route("**/api/ai-chat-stream**", async (route) => {
			const messageId = "mock-thinking";
			const body = [
				{ type: "TEXT_MESSAGE_START", messageId, role: "assistant" },
				{ type: "REASONING_MESSAGE_CONTENT", messageId, delta: thinking },
				{ type: "TEXT_MESSAGE_CONTENT", messageId, delta: "已给出方案。" },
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

		const panel = adminPage.getByTestId("ai-chat-panel");
		await panel
			.getByPlaceholder(/描述要生成或修改的内容/)
			.fill("先想一想再回答");
		await panel.getByRole("button", { name: /发\s*送/ }).click();

		await expect(panel.getByText("已给出方案。")).toBeVisible();
		const thinkingBox = panel.getByTestId("ai-chat-thinking");
		await expect(thinkingBox).toBeVisible();
		// 超过最大高度后容器内部滚动，不把消息区撑长
		const metrics = await thinkingBox.evaluate((element) => ({
			overflow: getComputedStyle(element).overflowY,
			background: getComputedStyle(element).backgroundColor,
			client: element.clientHeight,
			scroll: element.scrollHeight,
			top: element.scrollTop,
		}));
		expect(metrics.overflow).toBe("auto");
		expect(metrics.client).toBeLessThanOrEqual(200);
		expect(metrics.scroll).toBeGreaterThan(metrics.client);
		// 思考块自带底色（助手气泡本身不再加背景）
		expect(metrics.background).not.toBe("rgba(0, 0, 0, 0)");
		// 内容增长后自动贴底
		expect(metrics.scroll - metrics.client - metrics.top).toBeLessThanOrEqual(
			1,
		);

		// 折叠后思考内容隐藏、按钮文案切换
		await panel.getByRole("button", { name: /收起思考/ }).click();
		await expect(panel.getByTestId("ai-chat-thinking")).toHaveCount(0);
		await expect(panel.getByRole("button", { name: /展开思考/ })).toBeVisible();
	});
});
