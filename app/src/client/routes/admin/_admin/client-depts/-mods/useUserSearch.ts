/**
 * 用户搜索 hook：部门负责人选择与「添加成员」共用同一套防抖搜索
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

/** 关键词防抖搜索用户；过期响应丢弃，避免慢请求覆盖新结果 */
export function useUserSearch() {
	const [options, setOptions] = useState<UserSearchOption[]>([]);
	const [loading, setLoading] = useState(false);
	const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const requestIdRef = useRef(0);

	const search = useCallback((keyword: string) => {
		if (timerRef.current) clearTimeout(timerRef.current);
		timerRef.current = setTimeout(async () => {
			const requestId = ++requestIdRef.current;
			setLoading(true);
			const [result] = await sfnUnwrap(
				searchUsersSFn({
					data: { keyword: keyword.trim() || undefined, page: 1, pageSize: 20 },
				}),
				{ error: "搜索用户失败" },
			);
			if (requestId !== requestIdRef.current) return;
			setLoading(false);
			if (result) setOptions(result);
		}, SEARCH_DEBOUNCE_MS);
	}, []);

	useEffect(
		() => () => {
			if (timerRef.current) clearTimeout(timerRef.current);
		},
		[],
	);

	return { options, loading, search };
}
