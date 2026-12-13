/**
 * 打印模板编辑器：自由排版 HTML + {{字段key}} 占位符
 *
 * 为什么是 HTML 而不是可视化套打设计器：模板渲染是后端无关的纯函数 HTML，
 * 自由排版能覆盖绝大多数单据样式（抬头、明细表、签章位），且不需要引入额外的编辑器依赖；
 * 结构化节点（段落/表格/子表单重复行）在 DSL 层仍完整支持，可作为后续套打设计器的对接点。
 */

import { Alert, Button, Collapse, Input, Space, Typography } from "antd";
import { useMemo, useState } from "react";
import type { FormSchema } from "../schema/form.types";
import { flattenFields } from "../schema/normalize";
import type { PrintNode } from "../schema/print";
import { renderPrintTemplate } from "../schema/print";

/** 从 PrintNode 中取出自由排版 HTML（向后兼容只认 rawHtml 的模板） */
export function readTemplateHtml(content: PrintNode | undefined): string {
	if (!content) return "";
	if (content.type === "rawHtml") return String(content.attrs?.html ?? "");
	const first = content.content?.find((node) => node.type === "rawHtml");
	return String(first?.attrs?.html ?? "");
}

/** 组装为可存储的 PrintNode */
export function buildTemplateContent(html: string): PrintNode {
	return { type: "doc", content: [{ type: "rawHtml", attrs: { html } }] };
}

const DEFAULT_TEMPLATE = `<h1 style="text-align:center">{{title}}</h1>
<table style="width:100%;border-collapse:collapse">
  <tbody>
    <tr><td style="border:1px solid #000;padding:4px">申请人</td><td style="border:1px solid #000;padding:4px">{{CURRENT_USER}}</td></tr>
  </tbody>
</table>
<p style="margin-top:24px">签字：__________　　日期：{{TODAY}}</p>`;

export interface PrintTemplateEditorProps {
	schema: FormSchema;
	/** 当前模板内容 */
	content?: PrintNode;
	onChange: (content: PrintNode) => void;
	readOnly?: boolean;
}

export function PrintTemplateEditor(props: PrintTemplateEditorProps) {
	const [html, setHtml] = useState(
		() => readTemplateHtml(props.content) || DEFAULT_TEMPLATE,
	);
	const fields = useMemo(
		() => flattenFields(props.schema.fields),
		[props.schema],
	);

	const preview = useMemo(() => {
		const sample: Record<string, unknown> = {};
		for (const field of fields) {
			sample[field.key] = field.label;
		}
		try {
			return renderPrintTemplate(buildTemplateContent(html), {
				values: sample,
				fieldLabels: Object.fromEntries(
					fields.map((field) => [field.key, field.label]),
				),
			});
		} catch (error) {
			return `<pre style="color:#c00">${error instanceof Error ? error.message : "预览失败"}</pre>`;
		}
	}, [html, fields]);

	return (
		<div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
			<div>
				<Space orientation="vertical" style={{ width: "100%" }} size={8}>
					<Alert
						type="info"
						showIcon
						title="用 {{字段key}} 插入字段值，可用 HTML 自行排版"
					/>
					<Collapse
						size="small"
						items={[
							{
								key: "fields",
								label: `可用字段（${fields.length}）`,
								children: (
									<div style={{ maxHeight: 160, overflow: "auto" }}>
										<Typography.Text code style={{ fontSize: 12 }}>
											{fields
												.map((field) => `{{${field.key}}} ${field.label}`)
												.join("\n")}
										</Typography.Text>
									</div>
								),
							},
						]}
					/>
					<Input.TextArea
						rows={18}
						style={{ fontFamily: "monospace", fontSize: 12 }}
						value={html}
						disabled={props.readOnly}
						onChange={(event) => {
							setHtml(event.target.value);
							props.onChange(buildTemplateContent(event.target.value));
						}}
					/>
					<Space>
						<Button
							disabled={props.readOnly}
							onClick={() => {
								setHtml(DEFAULT_TEMPLATE);
								props.onChange(buildTemplateContent(DEFAULT_TEMPLATE));
							}}
						>
							恢复默认模板
						</Button>
					</Space>
				</Space>
			</div>
			<div>
				<Typography.Text type="secondary" style={{ fontSize: 12 }}>
					预览（以字段名代替真实值）
				</Typography.Text>
				<iframe
					title="打印预览"
					srcDoc={`<html><body style="font-family:sans-serif;padding:12px">${preview}</body></html>`}
					style={{ width: "100%", height: 420, border: "1px solid #ddd" }}
				/>
			</div>
		</div>
	);
}
