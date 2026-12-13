/**
 * 员工门户（/portal）端到端：登录态、填写提交、我的数据、详情打印、待办、草稿续填
 *
 * 门户是客户端渲染的 SPA，所有交互都走真实点击；权限与数据可见性由服务端下发的
 * fieldAccess / 可见性判定保证，这里只断言用户可见结果。
 */

import type { Page } from "@playwright/test";
import { expect, test, uniqueName } from "../fixtures";
import { CLIENT_USER } from "../helpers/db";

/** 找到指定表单的卡片并点击「填写」 */
async function openForm(page: Page, name: string) {
	const card = page.locator(".ant-card").filter({ hasText: name }).first();
	await card.getByRole("button", { name: /填\s*写/ }).click();
}

/** 在填写页按字段标签定位表单项 */
function formItem(page: Page, label: string) {
	return page.locator(".ant-form-item").filter({ hasText: label }).first();
}

test.describe("员工门户", () => {
	test("未登录访问门户跳转登录页，客户端账号可登录", async ({ page }) => {
		await page.goto("/portal");
		await page.waitForURL(/\/portal\/login/);
		await expect(page.getByRole("heading", { name: "登录" })).toBeVisible();

		await page.getByLabel("用户名").fill(CLIENT_USER.username);
		await page.getByLabel("密码").fill(CLIENT_USER.password);
		// 登录页是独立窗口（无门户 Layout，故无 main 地标），按表单提交按钮定位
		await page.locator("form button[type='submit']").click();

		await page.waitForURL("**/portal");
		await expect(page.getByText("表单中心").first()).toBeVisible();
		await expect(page.getByText("出差申请单").first()).toBeVisible();
	});

	test("填写 → 提交 → 我的数据 → 详情打印 → 待办 → 草稿续填", async ({
		clientPage: page,
	}) => {
		const destination = uniqueName("上海出差");

		// 1) 门户表单中心 → 填写出差申请单
		await page.goto("/portal");
		await openForm(page, "出差申请单");
		await expect(
			page.getByRole("heading", { name: "出差申请单" }),
		).toBeVisible();

		// 申请人：引用字段走门户引用搜索（clientAuthGuard）
		const applicant = formItem(page, "出差人");
		await applicant.getByRole("combobox").click();
		await page.keyboard.type(CLIENT_USER.username);
		await page
			.locator(".ant-select-item-option")
			.filter({ hasText: CLIENT_USER.username })
			.first()
			.click();

		await formItem(page, "目的地").locator("input").fill(destination);
		await page.getByText("高铁", { exact: true }).click();

		// 出差区间：RangePicker 两个输入各自填值并回车确认
		const period = formItem(page, "出差区间");
		const rangeInputs = period.locator("input");
		await rangeInputs.first().click();
		await rangeInputs.first().fill("2026-12-20");
		await page.keyboard.press("Enter");
		await rangeInputs.nth(1).fill("2026-12-22");
		await page.keyboard.press("Enter");

		await formItem(page, "天数").locator("input").fill("3");

		// 2) 提交 → 自动跳到「我的数据」
		await page.getByRole("button", { name: /提\s*交/ }).click();
		await expect(
			page.locator(".ant-message-notice").filter({ hasText: "已提交" }),
		).toHaveCount(1, { timeout: 10_000 });
		// 提交后直接进详情（审批中的单据可立刻看进度），回列表再核对
		await page.waitForURL(/\/portal\/instances\/[0-9a-f-]{36}$/);
		await page.goto("/portal/instances");
		await expect(page.getByRole("cell", { name: destination })).toBeVisible();

		// 3) 详情：只读渲染 + 打印（新窗口）
		await page
			.getByRole("row", { name: new RegExp(destination) })
			.getByRole("button", { name: /查\s*看/ })
			.click();
		await expect(
			page.getByRole("heading", { name: destination }),
		).toBeVisible();
		await expect(
			page.locator(".ant-tag").filter({ hasText: "已提交" }),
		).toBeVisible();

		const popupPromise = page.waitForEvent("popup");
		await page.getByRole("button", { name: /打印单据/ }).click();
		const popup = await popupPromise;
		await popup.waitForLoadState("domcontentloaded");
		await expect(popup.locator("body")).toContainText(destination);

		// 4) 待办：提交时按负责人（申请人）生成，且归属本人
		await page.goto("/portal/todos");
		await expect(page.getByText(destination)).toBeVisible();
		await page.getByText("标记完成").first().click();
		await expect(
			page.locator(".ant-message-notice").filter({ hasText: "已标记完成" }),
		).toHaveCount(1, { timeout: 10_000 });

		// 5) 草稿：存草稿后可在「我的数据」继续填写（值回填）
		const draftDestination = uniqueName("草稿目的地");
		await page.goto("/portal");
		await openForm(page, "出差申请单");
		await formItem(page, "目的地").locator("input").fill(draftDestination);
		await page.getByRole("button", { name: /存草稿/ }).click();
		await expect(page.getByText("草稿已保存")).toBeVisible();
		await page.waitForURL("**/portal/instances");

		const draftRow = page.getByRole("row", {
			name: new RegExp(draftDestination),
		});
		await expect(
			draftRow.locator(".ant-tag").filter({ hasText: "草稿" }),
		).toBeVisible();
		await draftRow.getByRole("button", { name: /继续填写/ }).click();
		await expect(formItem(page, "目的地").locator("input")).toHaveValue(
			draftDestination,
		);
	});

	test("报表：仪表盘实时口径与数据集只读预览", async ({ clientPage: page }) => {
		await page.goto("/portal/reports");
		await expect(page.getByRole("heading", { name: "报表" })).toBeVisible();

		// 预置仪表盘「报销概览」默认选中：按当前用户数据范围实时计算
		await page.getByRole("button", { name: /加\s*载/ }).click();
		await expect(page.getByText("报销总额（按部门）")).toBeVisible();
		await expect(page.getByText("报销总额合计")).toBeVisible();

		// 数据集只读预览：本次运行没有报销数据，按数据范围为空的空态
		await page.getByRole("button", { name: /预览前 50 行/ }).click();
		await expect(page.getByText("当前范围内没有数据")).toBeVisible();
	});

	test("填写页在手机宽度下字段纵向堆叠", async ({ clientPage: page }) => {
		await page.setViewportSize({ width: 375, height: 812 });
		await page.goto("/portal");
		await openForm(page, "出差申请单");
		await expect(
			page.getByRole("heading", { name: "出差申请单" }),
		).toBeVisible();

		const destination = formItem(page, "目的地");
		const days = formItem(page, "天数");
		const destinationBox = await destination.boundingBox();
		const daysBox = await days.boundingBox();
		expect(destinationBox).not.toBeNull();
		expect(daysBox).not.toBeNull();
		if (!destinationBox || !daysBox) return;
		// 手机宽度下平板/桌面并排的字段改为整行堆叠
		expect(daysBox.y).toBeGreaterThan(destinationBox.y + 10);
		expect(Math.abs(daysBox.x - destinationBox.x)).toBeLessThan(8);
		expect(destinationBox.width).toBeLessThanOrEqual(375);
	});
});
