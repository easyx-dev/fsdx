/**
 * 用户搜索 hook：部门负责人选择与「添加成员」共用同一套防抖搜索
 *
 * 除关键词搜索外另暴露 `loadInitial()`：选择器在下拉打开时先取一页默认数据，
 * 否则「点开即暂无数据」，用户会误以为无人可选（不输入关键词就看不到任何选项）。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { sfnUnwrap } from "#/utils/sfn-error";
import { searchUsersSFn } from "./client-depts.functions";

/** 搜索结果项（精简字段，够选择器展示即可） */
export interface UserSearchOption {
	id: string;
	username: string;
	email: string;
	deptNames: string[];
}

const SEARCH_DEBOUNCE_MS = 300;
/** 首屏与关键词搜索结果共用同一页大小 */
const PAGE_SIZE = 20;

/** 关键词防抖搜索用户；过期响应丢弃，避免慢请求覆盖新结果 */
export function useUserSearch() {
	const [options, setOptions] = useState<UserSearchOption[]>([]);
	const [loading, setLoading] = useState(false);
	const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const requestIdRef = useRef(0);
	/** 首屏只取一次：重复打开下拉不重复请求 */
	const initialLoadedRef = useRef(false);

	const fetchOptions = useCallback(
		async (keyword: string): Promise<boolean> => {
			const requestId = ++requestIdRef.current;
			setLoading(true);
			const [result] = await sfnUnwrap(
				searchUsersSFn({
					data: { keyword: keyword || undefined, page: 1, pageSize: PAGE_SIZE },
				}),
				{ error: "搜索用户失败" },
			);
			if (requestId !== requestIdRef.current) return false;
			setLoading(false);
			if (!result) return false;
			setOptions(result);
			return true;
		},
		[],
	);

	const search = useCallback(
		(keyword: string) => {
			if (timerRef.current) clearTimeout(timerRef.current);
			timerRef.current = setTimeout(
				() => void fetchOptions(keyword.trim()),
				SEARCH_DEBOUNCE_MS,
			);
		},
		[fetchOptions],
	);

	/** 下拉首次打开时补一页默认数据；取数失败则允许下次打开重试（错误已由 sfnUnwrap 提示） */
	const loadInitial = useCallback(() => {
		if (initialLoadedRef.current) return;
		initialLoadedRef.current = true;
		void fetchOptions("").then((ok) => {
			if (!ok) initialLoadedRef.current = false;
		});
	}, [fetchOptions]);

	useEffect(
		() => () => {
			if (timerRef.current) clearTimeout(timerRef.current);
		},
		[],
	);

	return { options, loading, search, loadInitial };
}
