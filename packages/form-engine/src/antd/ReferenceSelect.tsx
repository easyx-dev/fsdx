/**
 * 引用字段选择器：搜索分页 + 已选回显
 *
 * 不能做成一次性拉全量的下拉——用户/部门量级不允许；
 * 因此采用「输入即搜索」+ 「挂载时按已有 refId 回显标签」两段式：
 * - 搜索走引用源适配器的 search（客户端经 SFn 实现）
 * - 回显优先用调用方预解析的 refLabels（服务端/快照已解析好），缺失时再经 resolveLabels 补齐
 *
 * 组件受控（value / onChange），与 antd Form.Item 直接兼容。
 */

import { Select, Spin } from "antd";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReferenceSource, RefOption } from "../schema/reference";
import { toRefIdList } from "../schema/reference";

/** 搜索防抖间隔 */
const SEARCH_DEBOUNCE_MS = 300;

/** 每页条数 */
const PAGE_SIZE = 20;

export interface ReferenceSelectProps {
	value?: string | string[];
	onChange?: (value: string | string[] | null) => void;
	/** 引用源适配器；缺失时降级为只读文本 */
	source?: ReferenceSource;
	/** 是否多选 */
	multiple?: boolean;
	disabled?: boolean;
	placeholder?: string;
	/** 预解析的 refId → 标签（通常来自实例快照或服务端批量解析） */
	refLabels?: Readonly<Record<string, string>>;
	/** source 为 form 时的目标表单编码 */
	formCode?: string;
}

/** 合并已知标签，避免回显闪烁 */
function labelsToOptions(
	ids: readonly string[],
	labels: Readonly<Record<string, string>>,
	extra: readonly RefOption[] = [],
): RefOption[] {
	const byId = new Map(extra.map((option) => [option.refId, option]));
	return ids.map(
		(refId) =>
			byId.get(refId) ?? {
				refId,
				label: labels[refId] ?? refId,
			},
	);
}

export function ReferenceSelect(props: ReferenceSelectProps) {
	const {
		source,
		multiple = false,
		disabled,
		placeholder,
		refLabels,
		formCode,
	} = props;
	const selectedIds = useMemo(() => toRefIdList(props.value), [props.value]);
	const [options, setOptions] = useState<RefOption[]>([]);
	const [loading, setLoading] = useState(false);
	const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	// 请求序号：丢弃过期搜索响应，避免快速输入时结果错乱
	const requestSeq = useRef(0);

	// 挂载或已选变化时补齐标签
	useEffect(() => {
		let cancelled = false;
		const known = labelsToOptions(selectedIds, refLabels ?? {});
		setOptions(known);
		const missing = selectedIds.filter((refId) => !refLabels?.[refId]);
		if (missing.length === 0 || !source?.resolveLabels) return;
		void source.resolveLabels(missing).then((resolved) => {
			if (cancelled) return;
			setOptions((prev) => {
				const byId = new Map(prev.map((option) => [option.refId, option]));
				for (const option of resolved) byId.set(option.refId, option);
				return [...byId.values()];
			});
		});
		return () => {
			cancelled = true;
		};
	}, [selectedIds, refLabels, source]);

	const handleSearch = useCallback(
		(keyword: string) => {
			// 先取出 search 引用：闭包内 props.source 可能已变化，直接访问会丢失类型收窄
			const search = source?.search;
			if (!search) return;
			if (searchTimer.current) clearTimeout(searchTimer.current);
			const trimmed = keyword.trim();
			if (!trimmed) return;
			searchTimer.current = setTimeout(() => {
				const seq = ++requestSeq.current;
				setLoading(true);
				void search({
					keyword: trimmed,
					page: 1,
					pageSize: PAGE_SIZE,
					formCode,
				})
					.then((result) => {
						if (seq !== requestSeq.current) return;
						setOptions((prev) => {
							// 保留已选项，避免搜索结果覆盖回显
							const byId = new Map(
								prev.map((option) => [option.refId, option]),
							);
							for (const option of result) byId.set(option.refId, option);
							return [...byId.values()];
						});
					})
					.finally(() => {
						if (seq === requestSeq.current) setLoading(false);
					});
			}, SEARCH_DEBOUNCE_MS);
		},
		[source, formCode],
	);

	useEffect(
		() => () => {
			if (searchTimer.current) clearTimeout(searchTimer.current);
		},
		[],
	);

	if (!source) {
		// 引用源未注册：降级为只读文本，避免整表渲染失败
		return <span>{selectedIds.join("、") || "—"}</span>;
	}

	return (
		<Select
			showSearch
			allowClear
			mode={multiple ? "multiple" : undefined}
			value={multiple ? selectedIds : (selectedIds[0] ?? undefined)}
			placeholder={placeholder ?? `搜索${source.label}`}
			disabled={disabled}
			filterOption={false}
			onSearch={handleSearch}
			notFoundContent={loading ? <Spin size="small" /> : undefined}
			options={options.map((option) => ({
				value: option.refId,
				label: option.label,
				disabled: option.disabled,
			}))}
			onChange={(next) => {
				if (multiple) {
					props.onChange?.((next as string[]) ?? []);
					return;
				}
				props.onChange?.((next as string | undefined) ?? null);
			}}
		/>
	);
}
