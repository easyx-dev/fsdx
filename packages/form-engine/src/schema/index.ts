/**
 * @fsdx/form-engine/schema —— 表单引擎的纯逻辑层
 *
 * 本入口不得依赖 React / antd / 宿主运行时：服务端复校验、查询翻译、AI 输出校验
 * 与客户端渲染都从这里取值，一旦引入视图依赖就会把 React/antd 拖进服务端 bundle。
 * 该边界由 __tests__/boundary.test.ts 机械守门。
 */

export { describeFormSchemaContract } from "./contract";
export {
	buildDataScopeCondition,
	DATA_SCOPE_KINDS,
	type DataScopeActor,
	type DataScopeClause,
	type DataScopeCondition,
	type DataScopeKind,
	type DataScopeRecord,
	type DataScopeRule,
	isFullAccess,
	matchesDataScope,
} from "./data-scope";
export {
	type ChangeKind,
	diffFormData,
	type FieldChange,
	summarizeChanges,
} from "./diff";
// 表达式层整体透出：调用方需要 parse/print/evaluate 与函数库
export * from "./expression";
export {
	appendField,
	collectKeys,
	duplicateFieldAtPath,
	fieldsAtPath,
	insertFieldAtPath,
	isContainerPath,
	locateField,
	moveFieldTo,
	moveFieldWithinParent,
	removeFieldAtPath,
	replaceFieldAtPath,
	uniqueKeyFrom,
	updateFieldAtPath,
} from "./field-tree";
export {
	AGGREGATIONS,
	type Aggregation,
	AI_FIELD_TYPES,
	DERIVED_FIELD_TYPES,
	FIELD_TYPE_GROUPS,
	FIELD_TYPES,
	type FieldType,
	isAggregationAllowed,
	isAiFieldType,
	isChoiceFieldType,
	isDerivedFieldType,
	isFilterableFieldType,
	isReferenceFieldType,
	isStructFieldType,
	isValueFieldType,
	NUMERIC_FIELD_TYPES,
	REFERENCE_FIELD_TYPES,
	type ReferenceValue,
	SERIAL_RESET_PERIODS,
	type SerialResetPeriod,
	STRUCT_FIELD_TYPES,
	VALUE_FIELD_TYPES,
} from "./form.constants";
export {
	collectFieldKeys,
	exprTextSchema,
	fieldKeySchema,
	formSchema,
	parseFormSchema,
} from "./form.schema";
export type {
	ExprText,
	FieldAccess,
	FormAiConfig,
	FormField,
	FormFieldAnalytics,
	FormFieldValidators,
	FormLookupConfig,
	FormOption,
	FormReferenceConfig,
	FormRollupConfig,
	FormRule,
	FormRuleEffect,
	FormSchema,
	FormSerialRule,
	JsonValue,
} from "./form.types";
export {
	GRID_COLUMNS,
	isFullWidthType,
	type LayoutDevice,
	resolveSpan,
} from "./layout";
export {
	formatIssuesForAi,
	hasBlockingIssue,
	type LintIssue,
	type LintOptions,
	type LintSeverity,
	lintFormSchema,
} from "./lint";
export {
	collectDefaultValues,
	type FieldDisplayOptions,
	flattenFields,
	formatFieldDisplayValue,
	normalizeFieldValue,
	normalizeFormData,
	type ValueIssue,
	validateValues,
} from "./normalize";
export {
	type PrintDocumentOptions,
	type PrintNode,
	type PrintPaperSize,
	type PrintRenderOptions,
	renderPrintDocument,
	renderPrintTemplate,
} from "./print";
export {
	createEmptyQuery,
	DEFAULT_PAGE_SIZE,
	defaultAggregationFor,
	type FormQuery,
	formQuerySchema,
	getDimensionFields,
	getFilterableFields,
	getMeasureFields,
	isAggregateQuery,
	QUERY_OPERATORS,
	type QueryFilter,
	type QueryGroup,
	type QueryGroupBy,
	type QueryMeasure,
	type QueryOperator,
	type QuerySort,
	validateQueryFields,
} from "./query";
export {
	type CreateRuntimeOptions,
	createFormEngineRuntime,
	type FormEngineRuntime,
	getReferenceSource,
	listReferenceSources,
	type ReferenceSource,
	type RefFieldDef,
	type RefOption,
	type RefSearchParams,
	type RefSnapshotMap,
	type RefValidationIssue,
	toRefIdList,
} from "./reference";
export {
	type FieldState,
	getRequiredFieldKeys,
	getVisibleFieldKeys,
	type ResolveOptions,
	type ResolveResult,
	type RuleIssue,
	resolveFieldStates,
} from "./rules";
