/**
 * 策略编辑抽屉：按「组」编辑渠道阶梯（组内并行、组间降级）
 *
 * 阶梯是本模块唯一的编排语义，表单必须让「第几组」一眼可见——因此每组一个卡片块，
 * 组顺序即降级顺序，组内多选渠道。
 */

import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import {
	Alert,
	Button,
	Card,
	Drawer,
	Form,
	Input,
	InputNumber,
	Select,
	Space,
	Switch,
	Tag,
	Typography,
} from "antd";
import { useEffect } from "react";
import type { PushPolicyListItem } from "#/services/push/push-config.server";

/** 渠道下拉项 */
export interface ChannelOption {
	id: string;
	name: string;
	code: string;
	type: string;
	enabled: boolean;
}

interface PolicyFormDrawerProps {
	open: boolean;
	saving: boolean;
	editing: PushPolicyListItem | null;
	channels: ChannelOption[];
	templates: { code: string; name: string }[];
	form: ReturnType<typeof Form.useForm>[0];
	onOk: () => void;
	onClose: () => void;
}

/** 渠道下拉标签：停用渠道划线标注，运维一眼看出「这条策略此刻发不出去」 */
function channelOptionLabel(channel: ChannelOption) {
	return channel.enabled ? channel.name : `${channel.name}（已停用）`;
}

export function PolicyFormDrawer({
	open,
	saving,
	editing,
	channels,
	templates,
	form,
	onOk,
	onClose,
}: PolicyFormDrawerProps) {
	useEffect(() => {
		if (!open) return;
		if (!editing) {
			form.resetFields();
			form.setFieldsValue({
				enabled: true,
				alertOnFailure: true,
				silenceWindowSeconds: 0,
				stages: [{ channelIds: [] }],
			});
		}
	}, [open, editing, form]);

	const isOpsPolicy = editing?.code === "ops-default";

	return (
		<Drawer
			title={editing ? `编辑策略「${editing.name}」` : "新建推送策略"}
			open={open}
			onClose={onClose}
			width={720}
			extra={
				<Space>
					<Button onClick={onClose}>取消</Button>
					<Button type="primary" loading={saving} onClick={onOk}>
						保存
					</Button>
				</Space>
			}
			destroyOnHidden
		>
			{isOpsPolicy && (
				<Alert
					type="info"
					showIcon
					style={{ marginBottom: 16 }}
					message="运维策略的失败告警固定关闭"
					description="该策略用于发送运维告警本身，开启失败告警会造成递归。如需接收运维告警，请在系统配置中填写收件邮箱，或在本策略里加一个群机器人渠道。"
				/>
			)}
			<Form form={form} layout="vertical">
				{!editing && (
					<Form.Item
						name="code"
						label="场景标识"
						rules={[
							{ required: true, message: "请填写场景标识" },
							{
								pattern: /^[a-z0-9][a-z0-9-]*$/,
								message: "只允许小写字母、数字与中划线",
							},
						]}
						extra="调用方以此标识选中策略，保存后不可修改"
					>
						<Input placeholder="如 notification-default" maxLength={50} />
					</Form.Item>
				)}
				<Form.Item
					name="name"
					label="名称"
					rules={[{ required: true, message: "请填写名称" }]}
				>
					<Input maxLength={100} />
				</Form.Item>

				<Typography.Text type="secondary">
					渠道阶梯：同一组内的渠道并行投递，**任一组成功即停止**；本组全部失败才降级到下一组。
				</Typography.Text>

				<Form.List name="stages">
					{(fields, { add, remove }) => (
						<div style={{ marginTop: 12 }}>
							{fields.map((field, index) => (
								<Card
									key={field.key}
									size="small"
									style={{ marginBottom: 12 }}
									title={
										<Space>
											<Tag>第 {index + 1} 组</Tag>
											<span style={{ fontWeight: 400, fontSize: 12 }}>
												{index === 0 ? "主通道" : "降级通道"}
											</span>
										</Space>
									}
									extra={
										fields.length > 1 && (
											<Button
												type="text"
												danger
												size="small"
												icon={<DeleteOutlined />}
												onClick={() => remove(field.name)}
											>
												移除
											</Button>
										)
									}
								>
									<Form.Item name={[field.name, "label"]} label="组名">
										<Input placeholder="如 主通道 / 备用" />
									</Form.Item>
									<Form.Item
										name={[field.name, "channelIds"]}
										label="组内渠道"
										rules={[{ required: true, message: "请选择至少一个渠道" }]}
									>
										<Select
											mode="multiple"
											placeholder="组内并行投递"
											options={channels.map((c) => ({
												value: c.id,
												label: channelOptionLabel(c),
											}))}
										/>
									</Form.Item>
								</Card>
							))}
							<Button
								type="dashed"
								block
								icon={<PlusOutlined />}
								onClick={() => add({ channelIds: [] })}
							>
								增加一组降级通道
							</Button>
						</div>
					)}
				</Form.List>

				<Form.Item
					name="templateCode"
					label="默认模板"
					extra="留空表示由调用方直接传标题与正文"
					style={{ marginTop: 16 }}
				>
					<Select
						allowClear
						placeholder="选择模板"
						options={templates.map((t) => ({
							value: t.code,
							label: `${t.name}（${t.code}）`,
						}))}
					/>
				</Form.Item>
				<Form.Item
					name="alertOnFailure"
					label="失败告警"
					valuePropName="checked"
					extra="渠道投递转入终态失败时触发运维通知"
				>
					<Switch disabled={isOpsPolicy} />
				</Form.Item>
				<Form.Item
					name="silenceWindowSeconds"
					label="静默窗口（秒）"
					extra="同一事件在此窗口内只投递首条，0 表示不抑制；运维场景建议保留 300"
				>
					<InputNumber min={0} max={86400} style={{ width: "100%" }} />
				</Form.Item>
				<Form.Item name="enabled" label="启用" valuePropName="checked">
					<Switch />
				</Form.Item>
				<Form.Item name="description" label="说明">
					<Input.TextArea rows={2} maxLength={500} />
				</Form.Item>
			</Form>
		</Drawer>
	);
}
