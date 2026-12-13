/**
 * 静态选项编辑器（下拉 / 单选 / 多选的 options）
 *
 * 每组选项两行：文案与值一行（值即落库内容，改动会让历史数据失联），
 * 第二行放禁用与排序/删除——窄栏里避免三列固定宽度互相挤压。
 */
import {
	ArrowDownOutlined,
	ArrowUpOutlined,
	DeleteOutlined,
} from "@ant-design/icons";
import { Button, Checkbox, Input, Space, Typography } from "antd";
import type { FormOption } from "../../schema/form.types";

export interface OptionsEditorProps {
	options: readonly FormOption[];
	onChange: (options: FormOption[]) => void;
}

export function OptionsEditor(props: OptionsEditorProps) {
	const replace = (index: number, patch: Partial<FormOption>) => {
		const next = [...props.options];
		next[index] = { ...next[index], ...patch };
		props.onChange(next);
	};

	const move = (index: number, delta: number) => {
		const target = index + delta;
		if (target < 0 || target >= props.options.length) return;
		const next = [...props.options];
		const [moved] = next.splice(index, 1);
		next.splice(target, 0, moved);
		props.onChange(next);
	};

	const remove = (index: number) => {
		props.onChange(props.options.filter((_option, i) => i !== index));
	};

	const append = () => {
		const index = props.options.length + 1;
		props.onChange([
			...props.options,
			{ label: `选项${index}`, value: `option_${index}` },
		]);
	};

	return (
		<div>
			{props.options.length === 0 ? (
				<Typography.Text type="secondary" style={{ fontSize: 12 }}>
					还没有选项，添加后保存即对填写人生效
				</Typography.Text>
			) : null}
			{props.options.map((option, index) => (
				<div key={index} style={{ marginBottom: 8 }}>
					<Space.Compact style={{ width: "100%" }}>
						<Input
							placeholder="文案"
							value={option.label}
							onChange={(event) =>
								replace(index, { label: event.target.value })
							}
						/>
						<Input
							placeholder="值（落库内容）"
							value={option.value}
							onChange={(event) =>
								replace(index, { value: event.target.value })
							}
						/>
					</Space.Compact>
					<div
						style={{
							display: "flex",
							alignItems: "center",
							justifyContent: "space-between",
						}}
					>
						<Checkbox
							checked={option.disabled ?? false}
							onChange={(event) =>
								replace(index, { disabled: event.target.checked || undefined })
							}
						>
							<Typography.Text style={{ fontSize: 12 }}>禁用</Typography.Text>
						</Checkbox>
						<Space size={0}>
							<Button
								type="text"
								size="small"
								icon={<ArrowUpOutlined />}
								aria-label="上移选项"
								disabled={index === 0}
								onClick={() => move(index, -1)}
							/>
							<Button
								type="text"
								size="small"
								icon={<ArrowDownOutlined />}
								aria-label="下移选项"
								disabled={index === props.options.length - 1}
								onClick={() => move(index, 1)}
							/>
							<Button
								type="text"
								size="small"
								danger
								icon={<DeleteOutlined />}
								aria-label="删除选项"
								onClick={() => remove(index)}
							/>
						</Space>
					</div>
				</div>
			))}
			<Button type="dashed" size="small" block onClick={append}>
				添加选项
			</Button>
		</div>
	);
}
