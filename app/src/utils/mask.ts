/**
 * 敏感信息展示脱敏（同构纯函数）
 *
 * 用于**日志与客户端侧**的输出面：库里的接收地址保留原值，管理端界面按原值展示
 * （运维要核对收件人，遮蔽反而逼人翻库）。日志文件与前台页面的读取面更广，才需要遮蔽。
 */

/**
 * 邮箱脱敏：保留首字符与域名，遮蔽本地部分
 * `alice@test.com` → `a***@test.com`
 */
export function maskEmail(email: string): string {
	const at = email.lastIndexOf("@");
	if (at <= 0) return maskGeneric(email);
	const local = email.slice(0, at);
	const domain = email.slice(at);
	const head = local.slice(0, 1);
	return `${head}${"*".repeat(Math.max(local.length - 1, 1))}${domain}`;
}

/**
 * 手机号脱敏：保留前 3 位与后 4 位
 * `13800138000` → `138****8000`
 */
export function maskPhone(phone: string): string {
	const digits = phone.replace(/\D/g, "");
	if (digits.length < 8) return maskGeneric(phone);
	return `${digits.slice(0, 3)}${"*".repeat(digits.length - 7)}${digits.slice(-4)}`;
}

/** 通用兜底：保留首尾各一个字符 */
function maskGeneric(value: string): string {
	if (value.length <= 2) return "*".repeat(value.length);
	return `${value.slice(0, 1)}${"*".repeat(value.length - 2)}${value.slice(-1)}`;
}

/** 按接收人类型选择脱敏方式 */
export function maskAddress(
	address: string,
	kind: "email" | "sms" | "unknown" = "unknown",
): string {
	// 端点类接收人在投递记录里是 `channel:{code}`，本就不含敏感信息，不遮蔽
	if (address.startsWith("channel:")) return address;
	if (kind === "email" || address.includes("@")) return maskEmail(address);
	if (kind === "sms" || /^[+\d][\d-]{5,}$/.test(address))
		return maskPhone(address);
	return maskGeneric(address);
}
