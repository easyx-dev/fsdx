/**
 * 打印模板渲染：模板文档 → HTML（纯函数，与后端无关）
 *
 * 设计取舍：
 * - 只产出 HTML，打印由浏览器 window.print() + 打印样式完成——不引入服务端 PDF 所需的
 *   chromium/原生依赖，部署面零变化；模板数据结构（Tiptap 文档 JSON）与渲染方式解耦，
 *   将来若要接服务端 PDF，只需把同一份 HTML 交给 PDF 引擎，模板不用改。
 * - 模板文档为 Tiptap 文档 JSON 的子集；自定义节点 `variable` 取字段值、
 *   表格行 `repeatFor` 按子表单展开。只实现打印真正需要的节点，避免全量 Tiptap 渲染器。
 * - 所有文本与属性值都经 HTML 转义，防止模板内容注入标签。
 */

import type { FieldType } from "./form.constants";
import type { JsonValue } from "./form.types";

/** 打印模板节点（Tiptap 文档 JSON 的最小可用子集） */
export interface PrintNode {
	type: string;
	text?: string;
	attrs?: Record<string, JsonValue>;
	marks?: Array<{ type: string }>;
	content?: PrintNode[];
}

/** 渲染选项 */
export interface PrintRenderOptions {
	/** 表单数据 */
	values: Readonly<Record<string, unknown>>;
	/** refId → 显示标签（纯函数无法取数，标签由调用方预解析后传入） */
	refLabels?: Readonly<Record<string, string>>;
	/** 字段 key → 字段名（variable 节点需要 withLabel 时使用） */
	fieldLabels?: Readonly<Record<string, string>>;
	/** 字段 key → 字段类型（决定引用字段走 refLabels、数组如何拼接） */
	fieldTypes?: Readonly<Record<string, FieldType>>;
	/** 空值占位符 */
	emptyText?: string;
}

const DEFAULT_EMPTY_TEXT = "—";

/** HTML 转义 */
function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

/** 值格式化为展示文本：引用字段查标签，数组以顿号连接 */
function formatValue(
	key: string,
	value: unknown,
	options: PrintRenderOptions,
): string {
	const empty = options.emptyText ?? DEFAULT_EMPTY_TEXT;
	if (value === null || value === undefined || value === "") return empty;
	const isReference = options.fieldTypes?.[key] === "reference";
	const toLabel = (item: unknown): string => {
		const text = typeof item === "string" ? item : String(item ?? "");
		if (!isReference) return text;
		return options.refLabels?.[text] ?? text;
	};
	if (Array.isArray(value)) {
		const parts = value.map(toLabel).filter(Boolean);
		return parts.length > 0 ? parts.join("、") : empty;
	}
	if (typeof value === "boolean") return value ? "是" : "否";
	return toLabel(value);
}

/** 文本节点的 mark 包装 */
function wrapMarks(text: string, marks?: PrintNode["marks"]): string {
	if (!marks?.length) return text;
	let html = text;
	for (const mark of marks) {
		switch (mark.type) {
			case "bold":
			case "strong":
				html = `<strong>${html}</strong>`;
				break;
			case "italic":
			case "em":
				html = `<em>${html}</em>`;
				break;
			case "underline":
				html = `<u>${html}</u>`;
				break;
			case "strike":
				html = `<s>${html}</s>`;
				break;
			case "code":
				html = `<code>${html}</code>`;
				break;
		}
	}
	return html;
}

/** 渲染单个节点 */
function renderNode(
	node: PrintNode,
	options: PrintRenderOptions,
	scope: Readonly<Record<string, unknown>>,
): string {
	switch (node.type) {
		case "doc":
			return (node.content ?? [])
				.map((child) => renderNode(child, options, scope))
				.join("");
		case "paragraph":
			return `<p>${renderChildren(node, options, scope)}</p>`;
		case "heading": {
			const level = Number(node.attrs?.level ?? 1);
			const tag = `h${Math.min(6, Math.max(1, level))}`;
			return `<${tag}>${renderChildren(node, options, scope)}</${tag}>`;
		}
		case "text":
			return wrapMarks(escapeHtml(node.text ?? ""), node.marks);
		case "hardBreak":
			return "<br/>";
		case "horizontalRule":
			return "<hr/>";
		case "pageBreak":
			return '<div class="print-page-break"></div>';
		case "bulletList":
			return `<ul>${renderChildren(node, options, scope)}</ul>`;
		case "orderedList":
			return `<ol>${renderChildren(node, options, scope)}</ol>`;
		case "listItem":
			return `<li>${renderChildren(node, options, scope)}</li>`;
		case "blockquote":
			return `<blockquote>${renderChildren(node, options, scope)}</blockquote>`;
		case "image": {
			const src = String(node.attrs?.src ?? "");
			const alt = escapeHtml(String(node.attrs?.alt ?? ""));
			if (!src) return "";
			return `<img src="${escapeHtml(src)}" alt="${alt}" class="print-image"/>`;
		}
		case "variable": {
			const key = String(node.attrs?.key ?? "");
			if (!key) return "";
			const text = escapeHtml(formatValue(key, scope[key], options));
			const withLabel = node.attrs?.withLabel === true;
			if (!withLabel) return text;
			const label = escapeHtml(options.fieldLabels?.[key] ?? key);
			return `${label}：${text}`;
		}
		case "rawHtml": {
			// 模板编辑器的自由排版模式：作者书写 HTML + {{fieldKey}} 占位符
			const html = String(node.attrs?.html ?? "");
			return html.replace(
				/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g,
				(_match, key: string) =>
					escapeHtml(formatValue(key, scope[key], options)),
			);
		}
		case "table":
			return `<table class="print-table">${renderChildren(node, options, scope)}</table>`;
		case "tableRow":
			return renderTableRow(node, options, scope);
		case "tableCell":
			return `<td>${renderChildren(node, options, scope)}</td>`;
		case "tableHeader":
			return `<th>${renderChildren(node, options, scope)}</th>`;
		default:
			// 未识别的节点不静默丢失内容，按段落兜底
			return node.content
				? `<p>${renderChildren(node, options, scope)}</p>`
				: "";
	}
}

/** 表格行：支持按子表单集合重复（attrs.repeatFor） */
function renderTableRow(
	node: PrintNode,
	options: PrintRenderOptions,
	scope: Readonly<Record<string, unknown>>,
): string {
	const repeatFor = node.attrs?.repeatFor;
	if (typeof repeatFor !== "string") {
		return `<tr>${renderChildren(node, options, scope)}</tr>`;
	}
	const rows = Array.isArray(scope[repeatFor])
		? (scope[repeatFor] as Array<Record<string, unknown>>)
		: [];
	if (rows.length === 0) {
		// 空集合渲染一行占位，避免表格缺失行导致版式塌陷
		return `<tr>${renderChildren(node, options, { ...scope, __emptyRow: true })}</tr>`;
	}
	return rows
		.map(
			(row) =>
				`<tr>${renderChildren(node, options, { ...scope, ...row })}</tr>`,
		)
		.join("");
}

function renderChildren(
	node: PrintNode,
	options: PrintRenderOptions,
	scope: Readonly<Record<string, unknown>>,
): string {
	return (node.content ?? [])
		.map((child) => renderNode(child, options, scope))
		.join("");
}

/** 渲染模板文档为 HTML 片段 */
export function renderPrintTemplate(
	doc: PrintNode,
	options: PrintRenderOptions,
): string {
	return renderNode(doc, options, options.values);
}

/** 纸张尺寸 */
export type PrintPaperSize = "A4" | "A5" | "A3";

/** 完整文档选项 */
export interface PrintDocumentOptions extends PrintRenderOptions {
	title?: string;
	paperSize?: PrintPaperSize;
	/** 页边距（CSS 长度，如 15mm） */
	margin?: string;
}

const PAPER_SIZES: Record<PrintPaperSize, string> = {
	A4: "A4 portrait",
	A5: "A5 portrait",
	A3: "A3 portrait",
};

/**
 * 包装为可直接打印的完整 HTML 文档
 * 打印样式内置在模板里而不是依赖宿主页面的样式，保证打印内容与屏幕样式互不干扰
 */
export function renderPrintDocument(
	doc: PrintNode,
	options: PrintDocumentOptions,
): string {
	const body = renderPrintTemplate(doc, options);
	const paper = PAPER_SIZES[options.paperSize ?? "A4"];
	const margin = options.margin ?? "15mm";
	const title = escapeHtml(options.title ?? "表单打印");
	return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${title}</title>
<style>
	@page { size: ${paper}; margin: ${margin}; }
	* { box-sizing: border-box; }
	body { margin: 0; font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; font-size: 12pt; line-height: 1.6; color: #000; }
	h1 { font-size: 18pt; } h2 { font-size: 16pt; } h3 { font-size: 14pt; }
	h1, h2, h3 { margin: 0.6em 0 0.4em; }
	p { margin: 0.4em 0; }
	table.print-table { width: 100%; border-collapse: collapse; margin: 0.6em 0; }
	table.print-table th, table.print-table td { border: 1px solid #000; padding: 4pt 6pt; vertical-align: top; }
	table.print-table th { background: #f2f2f2; font-weight: 600; }
	img.print-image { max-width: 100%; }
	blockquote { margin: 0.6em 0; padding-left: 0.8em; border-left: 2pt solid #999; }
	.print-page-break { break-after: page; page-break-after: always; }
	@media print { .print-page-break { break-after: page; } }
</style>
</head>
<body>${body}</body>
</html>`;
}
