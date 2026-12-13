/**
 * 字段类型图标：组件库与画布共用，按语义归并到少量图标
 */
import {
	AppstoreOutlined,
	CalendarOutlined,
	CheckSquareOutlined,
	DownSquareOutlined,
	EditOutlined,
	FieldTimeOutlined,
	FontSizeOutlined,
	FunctionOutlined,
	LinkOutlined,
	MinusOutlined,
	MoneyCollectOutlined,
	NumberOutlined,
	PictureOutlined,
	RobotOutlined,
	SearchOutlined,
	TableOutlined,
	UploadOutlined,
} from "@ant-design/icons";
import type { ReactNode } from "react";
import type { FieldType } from "../schema/form.constants";

const ICONS: Partial<Record<FieldType, ReactNode>> = {
	text: <FontSizeOutlined />,
	textarea: <EditOutlined />,
	richText: <EditOutlined />,
	number: <NumberOutlined />,
	money: <MoneyCollectOutlined />,
	date: <CalendarOutlined />,
	datetime: <FieldTimeOutlined />,
	time: <FieldTimeOutlined />,
	dateRange: <CalendarOutlined />,
	select: <DownSquareOutlined />,
	multiSelect: <CheckSquareOutlined />,
	radio: <DownSquareOutlined />,
	checkbox: <CheckSquareOutlined />,
	switch: <CheckSquareOutlined />,
	upload: <UploadOutlined />,
	image: <PictureOutlined />,
	reference: <LinkOutlined />,
	lookup: <SearchOutlined />,
	rollup: <FunctionOutlined />,
	ai: <RobotOutlined />,
	subform: <TableOutlined />,
	group: <AppstoreOutlined />,
	divider: <MinusOutlined />,
};

/** 取字段类型图标；未知类型用通用方块兜底 */
export function fieldIcon(type: FieldType): ReactNode {
	return ICONS[type] ?? <AppstoreOutlined />;
}
