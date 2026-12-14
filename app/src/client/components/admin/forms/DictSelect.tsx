/**
 * 字典选项 Select 组件
 * 根据 dictSlug 从 zustand store 获取字典选项，渲染 antd Select
 *
 * `ValueType` 默认 `string`；用页头筛选等需要收窄取值域的场景可显式传入
 * （如 `<DictSelect<UserStatus> dictSlug="user_status" />`），使 `value` / `onChange` 受类型约束。
 */
import type { SelectProps } from "antd";
import { Button, Divider, Flex, Select } from "antd";
import type { ReactNode } from "react";
import { useMemo } from "react";
import {
	NO_OPTIONS,
	useAdminDictStore,
} from "#/client/components/admin/stores/admin-dict-store";

interface DictSelectProps<ValueType = string>
	extends Omit<SelectProps<ValueType>, "options"> {
	/** 字典标识 */
	dictSlug: string;
	/** 排除的选项值（如创建模式下排除 "archived"） */
	excludeValues?: string[];
}

export function DictSelect<ValueType = string>({
	dictSlug,
	excludeValues,
	...rest
}: DictSelectProps<ValueType>) {
	const allOptions = useAdminDictStore((s) => s.dicts[dictSlug] ?? NO_OPTIONS);
	const refresh = useAdminDictStore((s) => s.refresh);
	const loading = useAdminDictStore((s) => s.loading);

	const options = useMemo(() => {
		if (!excludeValues?.length) return allOptions;
		const excludeSet = new Set(excludeValues);
		return allOptions.filter((o) => !excludeSet.has(o.value));
	}, [allOptions, excludeValues]);

	return (
		<Select<ValueType>
			{...rest}
			// 字典值在 store 里类型为 string；取值域由调用方按自身字典收窄（见组件头注释）
			options={options as SelectProps<ValueType>["options"]}
			loading={loading}
			popupRender={(menu: ReactNode) => {
				return (
					<>
						{menu}
						<Divider size="small" />
						<Flex justify="flex-end">
							<Button
								type="primary"
								size="small"
								onClick={() => {
									refresh();
								}}
							>
								刷新
							</Button>
						</Flex>
					</>
				);
			}}
		/>
	);
}
