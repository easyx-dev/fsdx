/**
 * 审批人规则编辑器：用户 / 角色 / 部门负责人 / 上级 / 字段负责人 / 本人 / 外部
 *
 * 用户与角色检索由宿主的 directory 注入；解析结果在属性面板里通过「解析预览」查看。
 */

import { Button, Card, Input, Radio, Select, Space, Typography } from "antd";
import { useEffect, useState } from "react";
import {
	APPROVER_RULE_LABELS,
	type ApproverRule,
	type ApproverRuleType,
	type FlowFieldDescriptor,
} from "../schema";
import type {
	ApprovalDirectory,
	ApprovalRoleOption,
	ApprovalUserOption,
} from "./types";

const RULE_TYPES = Object.keys(APPROVER_RULE_LABELS) as ApproverRuleType[];

export interface ApproverEditorProps {
	rules: readonly ApproverRule[];
	onChange: (rules: ApproverRule[]) => void;
	directory: ApprovalDirectory;
	fields: readonly FlowFieldDescriptor[];
	disabled?: boolean;
	/** 规则类型下拉（抄送节点同样复用） */
	label?: string;
}

/** 新建规则默认值 */
function createRule(type: ApproverRuleType): ApproverRule {
	switch (type) {
		case "user":
			return { type, userIds: [] };
		case "role":
			return { type, roleIds: [] };
		case "dept_leader":
			return { type, dept: "submitter" };
		case "field":
			return { type, fieldKey: "" };
		case "submitter_leader":
		case "submitter":
		case "external":
			return { type };
	}
}

export function ApproverEditor({
	rules,
	onChange,
	directory,
	fields,
	disabled,
	label = "审批人",
}: ApproverEditorProps) {
	const [userOptions, setUserOptions] = useState<ApprovalUserOption[]>([]);
	const [roleOptions, setRoleOptions] = useState<ApprovalRoleOption[]>([]);

	useEffect(() => {
		void directory
			.listRoles()
			.then(setRoleOptions)
			.catch(() => setRoleOptions([]));
		void directory
			.searchUsers()
			.then(setUserOptions)
			.catch(() => setUserOptions([]));
	}, [directory]);

	const update = (index: number, next: ApproverRule): void => {
		onChange(rules.map((rule, current) => (current === index ? next : rule)));
	};

	return (
		<div className="flex flex-col gap-2">
			<Typography.Text strong>{label}</Typography.Text>
			{rules.map((rule, index) => (
				<Card
					key={`${rule.type}-${index}`}
					size="small"
					className="!shadow-none"
				>
					<Space direction="vertical" size={8} className="w-full">
						<Space size={6} wrap>
							<Select
								size="small"
								value={rule.type}
								disabled={disabled}
								style={{ width: 130 }}
								options={RULE_TYPES.map((type) => ({
									value: type,
									label: APPROVER_RULE_LABELS[type],
								}))}
								onChange={(type: ApproverRuleType) =>
									update(index, createRule(type))
								}
							/>
							<Button
								size="small"
								type="link"
								danger
								disabled={disabled}
								onClick={() =>
									onChange(rules.filter((_, current) => current !== index))
								}
							>
								移除
							</Button>
						</Space>

						{rule.type === "user" ? (
							<Select
								mode="multiple"
								size="small"
								placeholder="搜索用户"
								style={{ width: "100%" }}
								disabled={disabled}
								value={[...rule.userIds]}
								showSearch
								filterOption={false}
								onSearch={(keyword) => {
									void directory
										.searchUsers(keyword || undefined)
										.then(setUserOptions);
								}}
								options={userOptions.map((user) => ({
									value: user.id,
									label: user.deptNames?.length
										? `${user.username}（${user.deptNames.join("/")}）`
										: user.username,
								}))}
								onChange={(userIds: string[]) =>
									update(index, { type: "user", userIds })
								}
							/>
						) : null}

						{rule.type === "role" ? (
							<Select
								mode="multiple"
								size="small"
								placeholder="选择角色"
								style={{ width: "100%" }}
								disabled={disabled}
								value={[...rule.roleIds]}
								options={roleOptions.map((role) => ({
									value: role.id,
									label: role.name,
								}))}
								onChange={(roleIds: string[]) =>
									update(index, { type: "role", roleIds })
								}
							/>
						) : null}

						{rule.type === "dept_leader" ? (
							<Space direction="vertical" size={4} className="w-full">
								<Radio.Group
									size="small"
									disabled={disabled}
									value={rule.dept}
									onChange={(event) =>
										update(index, {
											type: "dept_leader",
											dept: event.target.value as "submitter" | "field",
											fieldKey: rule.fieldKey,
										})
									}
								>
									<Radio value="submitter">发起人部门</Radio>
									<Radio value="field">表单字段部门</Radio>
								</Radio.Group>
								{rule.dept === "field" ? (
									<Select
										size="small"
										style={{ width: "100%" }}
										placeholder="选择部门字段"
										disabled={disabled}
										value={rule.fieldKey}
										options={fields.map((field) => ({
											value: field.key,
											label: field.label,
										}))}
										onChange={(fieldKey: string) =>
											update(index, {
												type: "dept_leader",
												dept: "field",
												fieldKey,
											})
										}
									/>
								) : null}
							</Space>
						) : null}

						{rule.type === "field" ? (
							<Select
								size="small"
								style={{ width: "100%" }}
								placeholder="选择引用用户字段"
								disabled={disabled}
								value={rule.fieldKey || undefined}
								options={fields.map((field) => ({
									value: field.key,
									label: field.label,
								}))}
								onChange={(fieldKey: string) =>
									update(index, { type: "field", fieldKey })
								}
							/>
						) : null}

						{rule.type === "external" ? (
							<Input
								size="small"
								disabled
								value="外部审批人由调用方在创建审批时指定"
							/>
						) : null}
						{rule.type === "submitter_leader" ? (
							<Typography.Text type="secondary" className="text-[12px]">
								取发起人的直属上级（管理端用户资料维护）
							</Typography.Text>
						) : null}
						{rule.type === "submitter" ? (
							<Typography.Text type="secondary" className="text-[12px]">
								发起人本人；节点策略 selfPolicy 决定自动通过或保留
							</Typography.Text>
						) : null}
					</Space>
				</Card>
			))}
			<Button
				size="small"
				type="dashed"
				disabled={disabled}
				onClick={() => onChange([...rules, createRule("user")])}
			>
				添加规则
			</Button>
		</div>
	);
}
