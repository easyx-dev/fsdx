/**
 * 客户端用户资料批量解析（页面级）：把一页记录里的 userId 换成可读资料
 *
 * 用于「只存 userId 的只读数据」页（埋点查询、审计日志等）配合 `UserRefCell` 渲染。
 * 依赖用拼接后的字符串而非数组引用：调用方每次渲染都可能构造新数组，按引用比对会无限请求。
 */
import { useEffect, useRef, useState } from "react";
import { getClientUserBriefsSFn } from "#/services/client-user/client-user.functions";
import type { ClientUserBrief } from "#/services/client-user/client-user.server";
import { sfnUnwrap } from "#/utils/sfn-error";

/** 单次解析上限：与 SFn schema 的 ids 长度上限一致 */
const MAX_IDS = 100;

export function useClientUserBriefs(
	ids: Array<string | null | undefined>,
): Record<string, ClientUserBrief> {
	const [briefs, setBriefs] = useState<Record<string, ClientUserBrief>>({});
	/** 请求序号：快速翻页时旧响应可能后到，用它丢弃过期结果 */
	const seqRef = useRef(0);

	const key = [...new Set(ids.filter((id): id is string => !!id))]
		.slice(0, MAX_IDS)
		.join(",");

	useEffect(() => {
		if (!key) {
			setBriefs({});
			return;
		}
		const seq = ++seqRef.current;
		// 解析失败只影响展示（回退短 id），不打断页面，故静默
		void sfnUnwrap(getClientUserBriefsSFn({ data: { ids: key.split(",") } }), {
			silent: true,
		}).then(([data]) => {
			if (seq === seqRef.current && data) setBriefs(data);
		});
	}, [key]);

	return briefs;
}
