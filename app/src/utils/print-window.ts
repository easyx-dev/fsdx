/**
 * 浏览器打印：把服务端渲染好的 HTML 写入新窗口并调起打印
 *
 * 打印内容与权限裁剪都在服务端完成，这里只负责窗口与调用；
 * 返回 false 表示弹窗被浏览器拦截（调用方给出可操作提示）。
 * 仅在客户端调用：window 访问位于函数体内，模块本身可安全进入服务端模块图。
 */
export function openPrintWindow(html: string): boolean {
	const win = window.open("", "_blank");
	if (!win) return false;
	win.document.open();
	win.document.write(html);
	win.document.close();
	win.focus();
	// 等样式与字体落位后再调起打印，避免首帧空白
	window.setTimeout(() => win.print(), 300);
	return true;
}
