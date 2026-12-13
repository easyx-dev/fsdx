/**
 * 节点类型菜单：画布「+」与右键菜单共用同一套可添加类型
 */

import {
	BranchesOutlined,
	ClockCircleOutlined,
	SendOutlined,
	StopOutlined,
	ThunderboltOutlined,
	UserOutlined,
} from "@ant-design/icons";
import type { MenuProps } from "antd";
import type { ReactNode } from "react";
import type { FlowNodeKind } from "../schema";

/** 可添加的节点类型（开始节点唯一，不出现在菜单里） */
export const ADD_KINDS: ReadonlyArray<{
	kind: FlowNodeKind;
	label: string;
	icon: ReactNode;
}> = [
	{ kind: "approve", label: "审批节点", icon: <UserOutlined /> },
	{ kind: "cc", label: "抄送节点", icon: <SendOutlined /> },
	{ kind: "auto", label: "自动通过", icon: <ThunderboltOutlined /> },
	{ kind: "gateway", label: "网关", icon: <BranchesOutlined /> },
	{ kind: "delay", label: "延时节点", icon: <ClockCircleOutlined /> },
	{ kind: "end", label: "结束节点", icon: <StopOutlined /> },
];

const ADD_MENU_KEYS = new Set(ADD_KINDS.map((item) => item.kind));

/** 菜单键格式 `action:kind`，便于同一套节点类型子菜单复用 */
export function addKindItems(prefix: string): MenuProps["items"] {
	return ADD_KINDS.map((item) => ({
		key: `${prefix}:${item.kind}`,
		label: item.label,
		icon: item.icon,
	}));
}

export function kindFromKey(key: string): FlowNodeKind | null {
	const kind = key.split(":")[1];
	return kind && ADD_MENU_KEYS.has(kind as FlowNodeKind)
		? (kind as FlowNodeKind)
		: null;
}
