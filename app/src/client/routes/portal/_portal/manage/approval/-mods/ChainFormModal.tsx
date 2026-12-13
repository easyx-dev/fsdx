/**
 * 编排规则编辑弹窗：触发条件、目标表单与字段映射
 *
 * 表单实例与提交动作仍由路由页持有，本组件只负责弹窗内的字段布局，
 * 便于路由页专注列表与加载。
 */

import { MinusCircleOutlined, PlusOutlined } from "@ant-design/icons";
import type { FormInstance } from "antd";
import {
	Button,
	Form,
	Input,
	Modal,
	Select,
	Space,
	Switch,
	Typography,
} from "antd";

/** 编排规则的编辑态：与 SFn 入参对齐（id 为空表示新建） */
export interface ChainForm {
	id?: string;
	name: string;
	description?: string;
	sourceSubjectType: string;
	sourceSubjectId?: string;
	triggerResult:
		| "approved"
		| "rejected"
		| "returned"
		| "withdrawn"
		| "canceled"
		| "any";
	targetSubjectType: string;
	targetSubjectId?: string;
	bindingKey?: string;
	isEnabled: boolean;
	action: { mappings: Array<{ from: string; to: string }> };
}

/** 触发终态选项：列表与弹窗共用同一份文案 */
export const CHAIN_TRIGGER_OPTIONS = [
	{ value: "approved", label: "通过后" },
	{ value: "rejected", label: "驳回后" },
	{ value: "returned", label: "退回后" },
	{ value: "withdrawn", label: "撤回后" },
	{ value: "canceled", label: "终止后" },
	{ value: "any", label: "任一终态" },
] as const;

export interface ChainFormModalProps {
	open: boolean;
	saving: boolean;
	form: FormInstance<ChainForm>;
	/** 可作为目标的可选表单 */
	forms: ReadonlyArray<{ id: string; name: string }>;
	onCancel: () => void;
	onSubmit: () => void;
}

export function ChainFormModal({
	open,
	saving,
	form,
	forms,
	onCancel,
	onSubmit,
}: ChainFormModalProps) {
	return (
		<Modal
			open={open}
			title={form.getFieldValue("id") ? "编辑编排规则" : "新建编排规则"}
			width={640}
			confirmLoading={saving}
			onCancel={onCancel}
			onOk={onSubmit}
		>
			<Form form={form} layout="vertical">
				<Form.Item name="id" hidden>
					<Input />
				</Form.Item>
				<Form.Item
					name="name"
					label="规则名称"
					rules={[{ required: true, message: "请填写规则名称" }]}
				>
					<Input maxLength={100} />
				</Form.Item>
				<Space size={12} className="w-full">
					<Form.Item name="sourceSubjectType" label="源主体类型" required>
						<Select
							style={{ width: 200 }}
							options={[{ value: "form_instance", label: "表单" }]}
						/>
					</Form.Item>
					<Form.Item name="triggerResult" label="触发终态" required>
						<Select
							style={{ width: 160 }}
							options={[...CHAIN_TRIGGER_OPTIONS]}
						/>
					</Form.Item>
				</Space>
				<Form.Item
					name="targetSubjectType"
					label="目标主体类型"
					extra="当前只有表单支持被编排创建单据"
					required
				>
					<Select options={[{ value: "form_instance", label: "表单" }]} />
				</Form.Item>
				<Form.Item
					name="targetSubjectId"
					label="目标表单"
					rules={[{ required: true, message: "请选择目标表单" }]}
				>
					<Select
						showSearch
						optionFilterProp="label"
						options={forms.map((item) => ({
							value: item.id,
							label: item.name,
						}))}
					/>
				</Form.Item>
				<Form.Item name="bindingKey" label="审批绑定 key（可选）">
					<Input placeholder="留空按目标表单自身的绑定发起" maxLength={200} />
				</Form.Item>
				<Form.Item name="isEnabled" label="启用" valuePropName="checked">
					<Switch />
				</Form.Item>

				<Typography.Text strong>字段映射</Typography.Text>
				<Form.List name={["action", "mappings"]}>
					{(fields, { add, remove }) => (
						<Space direction="vertical" size={8} className="w-full">
							{fields.map((field) => (
								<Space key={field.key} size={8} align="baseline">
									<Form.Item
										name={[field.name, "from"]}
										rules={[{ required: true, message: "源字段" }]}
										noStyle
									>
										<Input placeholder="源字段 key" style={{ width: 220 }} />
									</Form.Item>
									<Typography.Text>→</Typography.Text>
									<Form.Item
										name={[field.name, "to"]}
										rules={[{ required: true, message: "目标字段" }]}
										noStyle
									>
										<Input placeholder="目标字段 key" style={{ width: 220 }} />
									</Form.Item>
									<MinusCircleOutlined onClick={() => remove(field.name)} />
								</Space>
							))}
							<Button
								type="dashed"
								size="small"
								icon={<PlusOutlined />}
								onClick={() => add({ from: "", to: "" })}
							>
								添加映射
							</Button>
						</Space>
					)}
				</Form.List>
			</Form>
		</Modal>
	);
}
