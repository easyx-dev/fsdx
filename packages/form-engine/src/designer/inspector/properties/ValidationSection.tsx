/**
 * 字段校验规则：长度 / 数值上下界 / 正则 / 自定义错误文案
 *
 * 只有适用的分组才出现（文本类给长度与正则、数值类给上下界），
 * 避免在非文本字段上给出一组永远不生效的配置。
 */
import { Input, InputNumber, Typography } from "antd";
import type {
	FormField,
	FormFieldValidators,
} from "../../../schema/form.types";
import { validatorGroups } from "../../panel-model";
import { SettingRow } from "../InspectorLayout";

export interface ValidationSectionProps {
	field: FormField;
	onPatchValidators: (patch: Partial<FormFieldValidators>) => void;
}

/** 正则合法性：非法模式在运行时会让校验永远失败，输入时就提示 */
function patternError(pattern: string | undefined): string | undefined {
	if (!pattern?.trim()) return undefined;
	try {
		new RegExp(pattern);
		return undefined;
	} catch {
		return "正则无法编译";
	}
}

export function ValidationSection(props: ValidationSectionProps) {
	const { field } = props;
	const validators = field.validators ?? {};
	const groups = validatorGroups(field.type);
	const patternIssue = patternError(validators.pattern);

	return (
		<div>
			{groups.length ? (
				<SettingRow label="长度限制">
					<div
						style={{
							display: "grid",
							gridTemplateColumns: "1fr 1fr",
							gap: 8,
						}}
					>
						<InputNumber
							style={{ width: "100%" }}
							placeholder="最小长度"
							min={0}
							value={validators.minLength}
							onChange={(value) =>
								props.onPatchValidators({ minLength: value ?? undefined })
							}
						/>
						<InputNumber
							style={{ width: "100%" }}
							placeholder="最大长度"
							min={0}
							value={validators.maxLength}
							onChange={(value) =>
								props.onPatchValidators({ maxLength: value ?? undefined })
							}
						/>
					</div>
				</SettingRow>
			) : null}

			{groups.range ? (
				<SettingRow label="数值范围">
					<div
						style={{
							display: "grid",
							gridTemplateColumns: "1fr 1fr",
							gap: 8,
						}}
					>
						<InputNumber
							style={{ width: "100%" }}
							placeholder="最小值"
							value={validators.min}
							onChange={(value) =>
								props.onPatchValidators({ min: value ?? undefined })
							}
						/>
						<InputNumber
							style={{ width: "100%" }}
							placeholder="最大值"
							value={validators.max}
							onChange={(value) =>
								props.onPatchValidators({ max: value ?? undefined })
							}
						/>
					</div>
				</SettingRow>
			) : null}

			{groups.length ? (
				<SettingRow label="正则">
					<Input
						value={validators.pattern ?? ""}
						placeholder="例如 ^\d{6}$"
						status={patternIssue ? "error" : undefined}
						onChange={(event) =>
							props.onPatchValidators({
								pattern: event.target.value || undefined,
							})
						}
					/>
					{patternIssue ? (
						<Typography.Text type="danger" style={{ fontSize: 12 }}>
							{patternIssue}
						</Typography.Text>
					) : null}
				</SettingRow>
			) : null}

			<SettingRow label="错误文案" hint="留空则使用引擎默认提示">
				<Input
					value={validators.message ?? ""}
					placeholder="校验不通过时展示的文案"
					onChange={(event) =>
						props.onPatchValidators({
							message: event.target.value || undefined,
						})
					}
				/>
			</SettingRow>
		</div>
	);
}
