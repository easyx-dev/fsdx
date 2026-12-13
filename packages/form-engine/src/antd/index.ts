/**
 * @fsdx/form-engine/antd —— antd 视图层
 *
 * 单一视图层：管理端（SPA）与将来的 OA 前台（SSR，同样基于 antd）共用同一套组件，
 * 因此视图层必须 SSR-safe：不在模块顶层访问 window、首屏逻辑不依赖 useLayoutEffect。
 * 前台 SSR 接入 antd 的方式（StyleProvider + cssinjs createCache/extractStyle）由宿主负责，
 * 详见本包 README。
 */

export {
	type FormFileAdapter,
	FormRendererContext,
	type FormRendererContextValue,
	resolveFieldAccess,
	useFormRendererContext,
} from "./context";
export {
	CalendarView,
	DATA_VIEW_TYPES,
	type DataViewProps,
	type DataViewType,
	displayValue,
	fieldLabelOf,
	GalleryView,
	KanbanView,
	viewRequirement,
} from "./DataViews";
export { buildFormDataColumns, type DataColumnOptions } from "./dataColumns";
export {
	FieldControl,
	type FieldControlProps,
	renderReadOnlyText,
} from "./FieldControl";
export {
	FormSchemaRenderer,
	type FormSchemaRendererProps,
} from "./FormSchemaRenderer";
export {
	buildFilterFields,
	buildQueryFilters,
	type FilterValues,
	mergeFiltersIntoQuery,
	QueryFilterBar,
	type QueryFilterBarProps,
} from "./QueryFilterBar";
export { ReferenceSelect, type ReferenceSelectProps } from "./ReferenceSelect";
export { type TodoDisplayItem, TodoList, type TodoListProps } from "./TodoList";
