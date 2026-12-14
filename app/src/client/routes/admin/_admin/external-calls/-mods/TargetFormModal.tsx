/**
 * 外部系统档案编辑弹窗：超时 / 重试 / 采集级别 / 告警 / 出站头的统一配置入口
 *
 * 档案是记录层唯一的策略来源，因此表单按「怎么调（超时 + 重试）」与「记什么（采集 + 告警）」
 * 两段组织，出站头两个开关单独说明风险，避免被误开。
 */
import {
	Alert,
	Divider,
	Form,
	Input,
	InputNumber,
	Modal,
	Select,
	Switch,
} from "antd";
import { useEffect } from "react";
import {
	CAPTURE_OPTIONS,
	ERROR_KIND_OPTIONS,
	TARGET_KIND_OPTIONS,
} from "#/constants/external-call-meta";
import type { ExternalTargetUpsertInput } from "#/services/external-call/external-call.schemas";
import type { ExternalTargetRow } from "./external-call.columns";

interface TargetFormModalProps {
	open: boolean;
	record: ExternalTargetRow | null;
	submitting: boolean;
	onSubmit: (values: ExternalTargetUpsertInput) => void;
	onClose: () => void;
}

/** 默认表单值（新建时） */
const DEFAULTS: ExternalTargetUpsertInput = {
	code: "",
	name: "",
	kind: "http",
	timeoutMs: 10_000,
	maxAttempts: 3,
	capture: "meta",
	alertOnFailure: true,
	silenceWindowSeconds: 0,
	injectTraceparent: false,
	injectIdempotencyKey: false,
	enabled: true,
	retryableKinds: [],
	baseSeconds: 60,
	maxSeconds: 1800,
};

export function TargetFormModal({
	open,
	record,
	submitting,
	onSubmit,
	onClose,
}: TargetFormModalProps) {
	const [form] = Form.useForm<ExternalTargetUpsertInput>();

	useEffect(() => {
		if (!open) return;
		const initial: ExternalTargetUpsertInput = record
			? {
					id: record.id,
					code: record.code,
					name: record.name,
					kind: record.kind,
					baseUrl: record.baseUrl ?? undefined,
					timeoutMs: record.timeoutMs,
					maxAttempts: record.maxAttempts,
					capture: record.capture,
					alertOnFailure: record.alertOnFailure,
					silenceWindowSeconds: record.silenceWindowSeconds,
					injectTraceparent: record.injectTraceparent,
					injectIdempotencyKey: record.injectIdempotencyKey,
					enabled: record.enabled,
					retryableKinds: record.retryPolicy?.retryableKinds ?? [],
					baseSeconds: record.retryPolicy?.baseSeconds ?? 60,
					maxSeconds: record.retryPolicy?.maxSeconds ?? 1800,
					description: record.description ?? undefined,
				}
			: DEFAULTS;
		form.setFieldsValue(initial);
	}, [open, record, form]);

	return (
		<Modal
			open={open}
			title={record ? `编辑外部系统：${record.code}` : "新建外部系统"}
			width={720}
			confirmLoading={submitting}
			onCancel={onClose}
			onOk={() => {
				void form.validateFields().then((values) => onSubmit(values));
			}}
			destroyOnHidden
		>
			<Form form={form} layout="vertical" initialValues={DEFAULTS}>
				<div className="grid grid-cols-2 gap-3">
					<Form.Item
						name="code"
						label="系统标识"
						rules={[{ required: true, message: "请填写系统标识" }]}
						tooltip="调用方以 system 传入，小写字母 / 数字 / 点 / 下划线 / 短横线"
					>
						<Input placeholder="partner.api" disabled={Boolean(record)} />
					</Form.Item>
					<Form.Item
						name="name"
						label="名称"
						rules={[{ required: true, message: "请填写名称" }]}
					>
						<Input placeholder="合作方接口" />
					</Form.Item>
					<Form.Item name="kind" label="分类">
						<Select options={TARGET_KIND_OPTIONS} />
					</Form.Item>
					<Form.Item name="baseUrl" label="地址（仅便于识别）">
						<Input placeholder="https://partner.example.com" />
					</Form.Item>
				</div>

				<Divider plain>超时与重试</Divider>
				<div className="grid grid-cols-3 gap-3">
					<Form.Item name="timeoutMs" label="超时（毫秒）">
						<InputNumber min={100} max={300_000} style={{ width: "100%" }} />
					</Form.Item>
					<Form.Item name="maxAttempts" label="最大尝试次数">
						<InputNumber min={1} max={10} style={{ width: "100%" }} />
					</Form.Item>
					<Form.Item name="capture" label="采集级别">
						<Select options={CAPTURE_OPTIONS} />
					</Form.Item>
					<Form.Item name="baseSeconds" label="退避基数（秒）">
						<InputNumber min={1} max={3600} style={{ width: "100%" }} />
					</Form.Item>
					<Form.Item name="maxSeconds" label="退避上限（秒）">
						<InputNumber min={1} max={86_400} style={{ width: "100%" }} />
					</Form.Item>
					<Form.Item name="silenceWindowSeconds" label="告警静默（秒）">
						<InputNumber min={0} max={86_400} style={{ width: "100%" }} />
					</Form.Item>
				</div>
				<Form.Item
					name="retryableKinds"
					label="可重试归因"
					tooltip="留空表示沿用全局默认（超时 / 网络 / 5xx / 限流）；只能收窄，不能放宽到非幂等归因"
				>
					<Select mode="multiple" allowClear options={ERROR_KIND_OPTIONS} />
				</Form.Item>

				<Divider plain>出站与告警</Divider>
				<div className="grid grid-cols-2 gap-3">
					<Form.Item
						name="alertOnFailure"
						label="失败告警"
						valuePropName="checked"
						tooltip="转终态时经推送发运维告警"
					>
						<Switch />
					</Form.Item>
					<Form.Item name="enabled" label="启用" valuePropName="checked">
						<Switch />
					</Form.Item>
					<Form.Item
						name="injectTraceparent"
						label="注入 traceparent"
						valuePropName="checked"
						tooltip="向支持 W3C Trace Context 的上游透传链路，便于跨系统串联"
					>
						<Switch />
					</Form.Item>
					<Form.Item
						name="injectIdempotencyKey"
						label="注入 Idempotency-Key"
						valuePropName="checked"
						tooltip="声明了幂等键的调用会把它透传给上游（上游需支持）"
					>
						<Switch />
					</Form.Item>
				</div>
				<Alert
					type="info"
					showIcon
					style={{ marginBottom: 12 }}
					message="这两个出站头默认关闭：上游若严格校验请求头，未知头可能导致请求被拒。确认上游支持后再开启。"
				/>
				<Form.Item name="description" label="说明">
					<Input.TextArea rows={2} maxLength={1000} />
				</Form.Item>
			</Form>
		</Modal>
	);
}
