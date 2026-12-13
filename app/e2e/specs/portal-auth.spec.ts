/**
 * 员工门户认证 e2e：登录 / 注册 / 找回密码
 *
 * 业务线没有前台 SSR 站点，三个流程都收敛到门户内的 antd 页面（/portal/login 等）；
 * 验证码经直插 captcha_code 绕开图片验证码弹窗与 SMTP 邮件链路。
 */

import { expect } from "@playwright/test";
import { goto, test, uniqueName } from "../fixtures";
import { CLIENT_USER, seedCaptcha, seedClientUser } from "../helpers/db";

test.describe("门户登录", () => {
	test("字段失焦时显示校验错误", async ({ page }) => {
		await goto(page, "/portal/login");
		const username = page.getByLabel("用户名", { exact: true });
		await username.fill("x");
		await username.fill("");
		await username.blur();
		await expect(page.getByText("请输入用户名")).toBeVisible();

		const password = page.getByLabel("密码", { exact: true });
		await password.fill("x");
		await password.fill("");
		await password.blur();
		await expect(page.getByText("请输入密码")).toBeVisible();
	});

	test("错误凭据提示登录失败", async ({ page }) => {
		await goto(page, "/portal/login");
		await page.getByLabel("用户名", { exact: true }).fill(CLIENT_USER.username);
		await page.getByLabel("密码", { exact: true }).fill("wrong-password");
		await page.locator("form button[type='submit']").click();
		await expect(page.getByText("用户名或密码错误")).toBeVisible();
	});

	test("正确凭据登录成功并落到门户首页", async ({ page }) => {
		await goto(page, "/portal/login");
		await page.getByLabel("用户名", { exact: true }).fill(CLIENT_USER.username);
		await page.getByLabel("密码", { exact: true }).fill(CLIENT_USER.password);
		await page.locator("form button[type='submit']").click();
		await page.waitForURL((url) => url.pathname === "/portal");
		await expect(
			page.getByRole("button", { name: new RegExp(CLIENT_USER.username) }),
		).toBeVisible();
	});

	test("已登录访问登录页重定向门户首页", async ({ clientPage }) => {
		await goto(clientPage, "/portal/login");
		await clientPage.waitForURL((url) => url.pathname === "/portal");
	});

	test("提供注册与忘记密码入口", async ({ page }) => {
		await goto(page, "/portal/login");
		await expect(page.getByRole("link", { name: "注册账号" })).toBeVisible();
		await expect(page.getByRole("link", { name: "忘记密码" })).toBeVisible();
	});
});

test.describe("门户注册", () => {
	test("字段校验错误正确提示", async ({ page }) => {
		await goto(page, "/portal/register");
		const email = page.getByLabel("邮箱", { exact: true });
		await email.fill("invalid");
		await email.blur();
		await expect(page.getByText("邮箱格式不正确")).toBeVisible();

		const password = page.getByLabel("密码", { exact: true });
		await password.fill("123");
		await password.blur();
		await expect(page.getByText("密码至少 6 位")).toBeVisible();

		const captcha = page.getByPlaceholder("邮箱验证码");
		await captcha.fill("123");
		await captcha.blur();
		await expect(page.getByText("验证码为 6 位")).toBeVisible();
	});

	test("验证码错误时提示过期", async ({ page }) => {
		await goto(page, "/portal/register");
		await page.getByLabel("用户名", { exact: true }).fill(uniqueName("reg_"));
		await page
			.getByLabel("邮箱", { exact: true })
			.fill(`${uniqueName("reg")}@fsdx.dev`);
		await page.getByLabel("密码", { exact: true }).fill("Passw0rd!");
		await page.getByPlaceholder("邮箱验证码").fill("000000");
		await page.locator("form button[type='submit']").click();
		await expect(page.getByText("验证码错误或已过期")).toBeVisible();
	});

	test("使用已存在用户名时提示已存在", async ({ page }) => {
		const email = `${uniqueName("dup")}@fsdx.dev`;
		await seedCaptcha(email);
		await goto(page, "/portal/register");
		await page.getByLabel("用户名", { exact: true }).fill(CLIENT_USER.username);
		await page.getByLabel("邮箱", { exact: true }).fill(email);
		await page.getByLabel("密码", { exact: true }).fill("Passw0rd!");
		await page.getByPlaceholder("邮箱验证码").fill("123456");
		await page.locator("form button[type='submit']").click();
		await expect(page.getByText("用户名或邮箱已存在")).toBeVisible();
	});

	test("成功注册后跳转登录页且新账号可登录", async ({ page }) => {
		const username = uniqueName("newuser_");
		const email = `${uniqueName("newuser")}@fsdx.dev`;
		const password = "Passw0rd!";
		await seedCaptcha(email);

		await goto(page, "/portal/register");
		await page.getByLabel("用户名", { exact: true }).fill(username);
		await page.getByLabel("邮箱", { exact: true }).fill(email);
		await page.getByLabel("密码", { exact: true }).fill(password);
		await page.getByPlaceholder("邮箱验证码").fill("123456");
		await page.locator("form button[type='submit']").click();
		await expect(page.getByText("注册成功，请登录")).toBeVisible();
		await page.waitForURL((url) => url.pathname === "/portal/login");

		await page.getByLabel("用户名", { exact: true }).fill(username);
		await page.getByLabel("密码", { exact: true }).fill(password);
		await page.locator("form button[type='submit']").click();
		await page.waitForURL((url) => url.pathname === "/portal");
		await expect(
			page.getByRole("button", { name: new RegExp(username) }),
		).toBeVisible();
	});

	test("已登录访问注册页重定向门户首页", async ({ clientPage }) => {
		await goto(clientPage, "/portal/register");
		await clientPage.waitForURL((url) => url.pathname === "/portal");
	});
});

test.describe("门户忘记密码", () => {
	test("字段校验错误正确提示", async ({ page }) => {
		await goto(page, "/portal/forgot-password");
		const email = page.getByLabel("邮箱", { exact: true });
		await email.fill("invalid");
		await email.blur();
		await expect(page.getByText("邮箱格式不正确")).toBeVisible();

		const password = page.getByLabel("新密码", { exact: true });
		await password.fill("123");
		await password.blur();
		await expect(page.getByText("密码至少 6 位")).toBeVisible();
	});

	test("验证码错误时提示过期", async ({ page }) => {
		await goto(page, "/portal/forgot-password");
		await page
			.getByLabel("邮箱", { exact: true })
			.fill(`${uniqueName("pwd")}@fsdx.dev`);
		await page.getByPlaceholder("邮箱验证码").fill("000000");
		await page.getByLabel("新密码", { exact: true }).fill("NewPass123!");
		await page.getByLabel("确认新密码", { exact: true }).fill("NewPass123!");
		await page.locator("form button[type='submit']").click();
		await expect(page.getByText("验证码错误或已过期")).toBeVisible();
	});

	test("未注册邮箱提示未注册", async ({ page }) => {
		const email = `${uniqueName("pwd")}@fsdx.dev`;
		await seedCaptcha(email);
		await goto(page, "/portal/forgot-password");
		await page.getByLabel("邮箱", { exact: true }).fill(email);
		await page.getByPlaceholder("邮箱验证码").fill("123456");
		await page.getByLabel("新密码", { exact: true }).fill("NewPass123!");
		await page.getByLabel("确认新密码", { exact: true }).fill("NewPass123!");
		await page.locator("form button[type='submit']").click();
		await expect(page.getByText("该邮箱未注册")).toBeVisible();
	});

	test("成功重置后可用新密码登录", async ({ page }) => {
		const username = uniqueName("reset_");
		const email = `${username}@fsdx.dev`;
		const oldPassword = "OldPass123!";
		const newPassword = "NewPass456!";
		await seedClientUser(username, email, oldPassword);
		await seedCaptcha(email);

		await goto(page, "/portal/forgot-password");
		await page.getByLabel("邮箱", { exact: true }).fill(email);
		await page.getByPlaceholder("邮箱验证码").fill("123456");
		await page.getByLabel("新密码", { exact: true }).fill(newPassword);
		await page.getByLabel("确认新密码", { exact: true }).fill(newPassword);
		await page.locator("form button[type='submit']").click();
		await expect(page.getByText("密码已重置，请使用新密码登录")).toBeVisible();
		await page.waitForURL((url) => url.pathname === "/portal/login");

		await page.getByLabel("用户名", { exact: true }).fill(username);
		await page.getByLabel("密码", { exact: true }).fill(newPassword);
		await page.locator("form button[type='submit']").click();
		await page.waitForURL((url) => url.pathname === "/portal");
		await expect(
			page.getByRole("button", { name: new RegExp(username) }),
		).toBeVisible();
	});
});
