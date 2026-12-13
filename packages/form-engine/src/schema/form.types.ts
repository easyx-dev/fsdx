/**
 * 表单 DSL 的 TypeScript 类型
 *
 * 类型与 form.schema.ts 的 zod 定义一一对应：schema 侧用 `z.ZodType<T>` 反向约束，
 * 两者漂移会直接编译报错，因此这里仍视为「zod 为单一来源」的延伸而非另一份口径。
 * 之所以手写而非 z.infer：字段树递归（子表单），z.infer 对递归类型的推断不可用。
 */

import type {
	Aggregation,
	FieldType,
	SerialResetPeriod,
} from "./form.constants";

/** 表达式一律以文本存储，求值时解析为 AST（体积远小于 AST，且是最易被 AI 生成的形态） */
export type ExprText = string;

/**
 * JSON 值：字段默认值与配置数据的取值域
 * 用具体联合而非 unknown，既表达真实约束，也让 SFn 的返回值能通过框架的可序列化校验
 */
export type JsonValue =
	| string
	| number
	| boolean
	| null
	| JsonValue[]
	| { [key: string]: JsonValue };

/** 选项（下拉/单选/多选的静态数据源） */
export interface FormOption {
	label: string;
	value: string;
	disabled?: boolean;
}

/** 字段级校验规则 */
export interface FormFieldValidators {
	/** 文本最小长度 */
	minLength?: number;
	/** 文本最大长度 */
	maxLength?: number;
	/** 数值下界 */
	min?: number;
	/** 数值上界 */
	max?: number;
	/** 正则模式（文本字段） */
	pattern?: string;
	/** 自定义错误文案覆盖默认提示 */
	message?: string;
}

/** 引用字段配置：只声明引用源与约束，解析由宿主适配器负责 */
export interface FormReferenceConfig {
	/** 引用源标识（user / dept / org / form 等，由宿主的引用源注册表解析） */
	source: string;
	/** 是否多选 */
	multiple?: boolean;
	/** source 为 form 时指向的目标表单编码 */
	formCode?: string;
	/** 附加过滤条件（表达式文本，作用域为目标记录的字段） */
	filter?: ExprText;
}

/** lookup 字段：取引用记录的某个字段值（实时派生，不落库） */
export interface FormLookupConfig {
	/** 本表单中的引用字段 key，作为关联跳板 */
	viaField: string;
	/** 目标侧要取的字段名（由引用源适配器的 listFields 声明） */
	field: string;
}

/** rollup 字段：对引用记录集合做聚合（实时派生，不落库） */
export interface FormRollupConfig extends FormLookupConfig {
	agg: Aggregation;
}

/** AI 字段：由 AI 异步生成值的派生字段 */
export interface FormAiConfig {
	/** 生成指令 */
	prompt: string;
	/** 参与生成的输入字段 key 列表 */
	inputFields?: string[];
	/** 产出形态 */
	outputType?: "text" | "select";
}

/** 字段的统计声明：缺省按类型推导，可显式覆盖 */
export interface FormFieldAnalytics {
	/** 不进统计维度 */
	hidden?: boolean;
	/** 可作为筛选条件 */
	asFilter?: boolean;
	/** 可作为分组维度 */
	asDimension?: boolean;
	/** 作为指标时的聚合方式 */
	measure?: Aggregation;
}

/** 字段级权限：由服务端按当前用户角色计算后下发，渲染器只消费不推导 */
export type FieldAccess = "read" | "write" | "hidden";

/** 表单字段（递归：subform 通过 children 嵌套） */
export interface FormField {
	/** 字段标识：稳定不可变，公式中以它引用字段 */
	key: string;
	type: FieldType;
	label: string;
	description?: string;
	/** 桌面栅格宽度（1–24）；平板/手机默认按 resolveSpan 规则收缩，可显式覆盖 */
	span?: number;
	/** 平板栅格宽度覆盖（1–24，缺省：span ≤ 12 取 12，否则整行 24） */
	spanTablet?: number;
	/** 手机栅格宽度覆盖（1–24，缺省整行 24） */
	spanMobile?: number;
	required?: boolean;
	disabled?: boolean;
	placeholder?: string;
	defaultValue?: JsonValue;
	options?: FormOption[];
	/** 字典编码：与 options 二选一，运行时从字典服务取项 */
	dictKey?: string;
	validators?: FormFieldValidators;
	reference?: FormReferenceConfig;
	lookup?: FormLookupConfig;
	rollup?: FormRollupConfig;
	ai?: FormAiConfig;
	analytics?: FormFieldAnalytics;
	/** 条件显隐（表达式文本） */
	visibleWhen?: ExprText;
	/** 计算字段：值由公式算出，不可编辑 */
	computed?: ExprText;
	/** 子表单字段 */
	children?: FormField[];
}

/** 联动规则的效果：条件命中时对目标字段施加的属性变更 */
export interface FormRuleEffect {
	visible?: boolean;
	required?: boolean;
	disabled?: boolean;
	/** 赋值表达式 */
	value?: ExprText;
	/** 条件不再满足时清空该字段 */
	clear?: boolean;
	/** 选项过滤表达式（级联） */
	optionsFrom?: ExprText;
}

/** 联动规则：when 命中即对 target 施加 effect 中的变更 */
export interface FormRule {
	/** 规则标识（便于 lint 定位与设计器展示） */
	id: string;
	when: ExprText;
	/** 目标字段 key */
	target: string;
	effect: FormRuleEffect;
}

/** 单据编号规则 */
export interface FormSerialRule {
	/** 展示编号的字段 key（只读字段） */
	fieldKey?: string;
	prefix?: string;
	/** 日期段格式（dayjs 记号，如 YYYYMM） */
	dateFormat?: string;
	/** 流水位数（不足补零） */
	digits?: number;
	reset?: SerialResetPeriod;
}

/** 表单定义（DSL 根节点） */
export interface FormSchema {
	version: 1;
	title?: string;
	description?: string;
	/** 被其它表单引用时的显示标签字段 */
	titleFieldKey?: string;
	/** 负责人字段：数据权限「本人」范围与待办生成的依据 */
	ownerFieldKey?: string;
	layout?: { columns?: number };
	fields: FormField[];
	rules?: FormRule[];
	serial?: FormSerialRule;
}
