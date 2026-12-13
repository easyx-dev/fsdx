/**
 * 批量导入：CSV / XLSX → 列映射 → 逐行校验预览 → 分批写入
 *
 * 校验复用服务端复校验（与手工提交同一套规则），失败行逐条列明。
 */
import { flattenFields } from "@fsdx/form-engine/schema";
import { message } from "@fsdx/ui-spa/antd-static";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	Alert,
	Button,
	Card,
	Select,
	Space,
	Table,
	Tag,
	Typography,
	Upload,
} from "antd";
import { useState } from "react";
import { PortalPage } from "#/client/components/portal";
import { getManageFormSFn } from "#/client/sfns/form-engine-manage.functions";
import {
	commitManageImportSFn,
	parseManageSheetSFn,
	previewManageImportSFn,
} from "#/client/sfns/form-engine-manage-data.functions";
import { sfnUnwrap } from "#/utils/sfn-error";
export const Route = createFileRoute(
	"/portal/_portal/manage/form-engine/$id/import",
)({
	// loader 内错误交由路由 errorComponent 兜底
	loader: async ({ params }) => getManageFormSFn({ data: { id: params.id } }),
	component: ManageImportPage,
});

interface Sheet {
	headers: string[];
	rows: Array<Array<string | number | boolean | null>>;
}

/** File → base64（XLSX 走二进制） */
function toBase64(file: File): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => {
			const result = String(reader.result ?? "");
			resolve(result.includes(",") ? result.split(",")[1] : result);
		};
		reader.onerror = () => reject(new Error("读取文件失败"));
		reader.readAsDataURL(file);
	});
}

function ManageImportPage() {
	const { definition } = Route.useLoaderData();
	const fields = flattenFields(definition.schema.fields).filter(
		(field) =>
			field.type !== "subform" &&
			field.type !== "group" &&
			field.type !== "divider",
	);
	const [sheet, setSheet] = useState<Sheet | null>(null);
	const [mapping, setMapping] = useState<Record<string, string>>({});
	const [preview, setPreview] = useState<{
		validCount: number;
		errors: Array<{ row: number; fieldKey: string; message: string }>;
		sample: Array<Record<string, unknown>>;
	} | null>(null);
	const [busy, setBusy] = useState(false);

	const handleFile = async (file: File) => {
		setBusy(true);
		const format = file.name.endsWith(".xlsx") ? "xlsx" : "csv";
		const [parsed, err] = await sfnUnwrap(
			parseManageSheetSFn({
				data:
					format === "xlsx"
						? { format, base64: await toBase64(file) }
						: { format, text: await file.text() },
			}),
			{ error: "解析文件失败" },
		);
		setBusy(false);
		if (err || !parsed) return;
		setSheet(parsed as Sheet);
		setPreview(null);
		// 首列映射：名称/编码命中字段文案或 key
		const next: Record<string, string> = {};
		for (const header of parsed.headers) {
			const hit = fields.find(
				(field) => field.label === header || field.key === header,
			);
			if (hit) next[header] = hit.key;
		}
		setMapping(next);
	};

	const runPreview = async () => {
		if (!sheet) return;
		setBusy(true);
		const [result, err] = await sfnUnwrap(
			previewManageImportSFn({
				data: { definitionId: definition.id, sheet, mapping },
			}),
			{ error: "预览失败" },
		);
		setBusy(false);
		if (err || !result) return;
		setMapping(result.mapping);
		setPreview(result.preview);
	};

	const runCommit = async () => {
		if (!sheet) return;
		setBusy(true);
		const [result, err] = await sfnUnwrap(
			commitManageImportSFn({
				data: { definitionId: definition.id, sheet, mapping },
			}),
			{ error: "导入失败" },
		);
		setBusy(false);
		if (err || !result) return;
		message.success(
			`导入完成：成功 ${result.imported} 行，失败 ${result.failed} 行`,
		);
		setSheet(null);
		setPreview(null);
	};

	return (
		<PortalPage>
			<div>
				<div className="mb-4 flex items-start justify-between gap-3">
					<div>
						<Typography.Title level={4} style={{ marginBottom: 4 }}>
							批量导入 · {definition.name}
						</Typography.Title>
						<Typography.Text type="secondary">
							支持 CSV / XLSX；逐行校验，失败行不影响其它行
						</Typography.Text>
					</div>
					<Link to="/portal/manage/form-engine">
						<Button>返回列表</Button>
					</Link>
				</div>

				<Card size="small" style={{ marginBottom: 12 }}>
					<Upload
						accept=".csv,.xlsx"
						showUploadList={false}
						beforeUpload={(file) => {
							void handleFile(file);
							return false;
						}}
					>
						<Button loading={busy}>选择文件</Button>
					</Upload>
					{sheet && (
						<Typography.Text type="secondary" style={{ marginLeft: 12 }}>
							已解析 {sheet.rows.length} 行 · {sheet.headers.length} 列
						</Typography.Text>
					)}
				</Card>

				{sheet && (
					<Card size="small" title="列映射" style={{ marginBottom: 12 }}>
						<Table
							size="small"
							pagination={false}
							rowKey="header"
							dataSource={sheet.headers.map((header) => ({ header }))}
							columns={[
								{
									title: "文件表头",
									dataIndex: "header",
									key: "header",
									width: 260,
								},
								{
									title: "表单字段",
									key: "field",
									width: 260,
									render: (_: unknown, record: { header: string }) => (
										<Select
											style={{ width: 240 }}
											allowClear
											placeholder="不导入该列"
											value={mapping[record.header]}
											onChange={(value?: string) =>
												setMapping((prev) => {
													const next = { ...prev };
													if (value) next[record.header] = value;
													else delete next[record.header];
													return next;
												})
											}
											options={fields.map((field) => ({
												value: field.key,
												label: `${field.label}（${field.key}）`,
											}))}
										/>
									),
								},
							]}
						/>
						<Space style={{ marginTop: 12 }}>
							<Button
								type="primary"
								loading={busy}
								onClick={() => void runPreview()}
							>
								校验并预览
							</Button>
						</Space>
					</Card>
				)}

				{preview && (
					<Card size="small" title="预览结果">
						<Alert
							type={preview.errors.length > 0 ? "warning" : "success"}
							showIcon
							title={`可导入 ${preview.validCount} 行，失败 ${preview.errors.length} 处`}
							style={{ marginBottom: 8 }}
						/>
						{preview.errors.length > 0 && (
							<Table
								size="small"
								pagination={false}
								rowKey={(record) => `${record.row}-${record.fieldKey}`}
								dataSource={preview.errors}
								columns={[
									{ title: "行", dataIndex: "row", key: "row", width: 80 },
									{
										title: "字段",
										dataIndex: "fieldKey",
										key: "fieldKey",
										width: 160,
									},
									{ title: "问题", dataIndex: "message", key: "message" },
								]}
								style={{ marginBottom: 8 }}
							/>
						)}
						{preview.sample.length > 0 && (
							<>
								<Typography.Text type="secondary">
									前 5 行解析示例
								</Typography.Text>
								<Table
									size="small"
									pagination={false}
									rowKey={(record) => JSON.stringify(record)}
									dataSource={preview.sample}
									columns={Object.keys(preview.sample[0] ?? {}).map((key) => ({
										title: key,
										dataIndex: key,
										key,
										width: 160,
										ellipsis: true,
										render: (value: unknown) =>
											value === null || value === undefined
												? "—"
												: String(value),
									}))}
								/>
							</>
						)}
						<Space style={{ marginTop: 12 }}>
							<Tag>{preview.validCount} 行待导入</Tag>
							<Button
								type="primary"
								disabled={preview.validCount === 0}
								loading={busy}
								onClick={() => void runCommit()}
							>
								确认导入 {preview.validCount} 行
							</Button>
						</Space>
					</Card>
				)}
			</div>
		</PortalPage>
	);
}
