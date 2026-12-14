/**
 * 前台埋点上报入口：把「用户做了什么」翻译成事件 + 属性
 *
 * 分类原则（新增交互前先按它选，避免事件表膨胀）：
 * - **不改变业务状态的点击**（导航、卡片、分页、复制链接）→ `Click`，靠 `target` 区分动作；
 * - **改变业务状态的互动**（关注、已读、启停、发送）→ `Interact`，必须带结果；
 * - **需要独立统计口径**的动作（浏览、搜索、登录、注册）才单独成事件，直接 `track()`；
 * - 服务端上报的事件不经过本模块（没有浏览器上下文）。
 *
 * 名称与属性键见 `#/constants/track.constants`（该模块与服务端共用的同一份清单），
 * 客户端只引这一层即可，不必两处 import。
 */
import { track } from "#/client/track/track";
import {
	TRACK_EVENTS,
	TRACK_PROPERTIES,
	type TrackSource,
	type TrackTarget,
} from "#/constants/track.constants";

/** 交互结果：仅在动作可能失败时有意义 */
export type TrackResult = "success" | "failed";

/** 点击上报入参 */
export interface TrackClickInput {
	/** 交互目标 */
	target: TrackTarget;
	/** 来源区域 */
	source: TrackSource;
	/** 同一目标下的细分标识（如导航项名称），用于区分同 target 的不同项 */
	label?: string | null;
}

/** 状态变更互动入参 */
export interface TrackInteractInput {
	/** 交互目标 */
	target: TrackTarget;
	/** 来源区域 */
	source: TrackSource;
	/** 变更结果：互动本身有成败，必填 */
	result: TrackResult;
	/** 同一目标下的细分标识 */
	label?: string | null;
}

/** 组装公共属性（空值不占位，避免属性表里出现一堆空串） */
function buildProps(input: {
	target: TrackTarget;
	source: TrackSource;
	label?: string | null;
	result?: TrackResult;
}): Record<string, unknown> {
	const props: Record<string, unknown> = {
		[TRACK_PROPERTIES.target]: input.target,
		[TRACK_PROPERTIES.source]: input.source,
	};
	if (input.label) props[TRACK_PROPERTIES.label] = input.label;
	if (input.result) props[TRACK_PROPERTIES.result] = input.result;
	return props;
}

/** 上报一次点击（不改变业务状态） */
export function trackClick(input: TrackClickInput): void {
	track(TRACK_EVENTS.click, buildProps(input));
}

/** 上报一次状态变更互动 */
export function trackInteract(input: TrackInteractInput): void {
	track(TRACK_EVENTS.interact, buildProps(input));
}
