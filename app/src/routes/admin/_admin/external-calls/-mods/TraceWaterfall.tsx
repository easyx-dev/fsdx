/**
 * 调用链瀑布图：把链内各步骤按时间轴排开，一眼看出「谁慢、谁失败」
 *
 * 不引入图表库：步骤按开始时刻排序后，用相对最晚结束点的百分比宽度画条，
 * 失败步骤用语义色标出——这类图表的诉求是「对齐与对比」，条形图库反而更重且难对齐。
 */
import { Empty, Tag, Tooltip } from "antd";
import dayjs from "dayjs";
import { callStatusMeta, errorKindMeta } from "#/constants/external-call-meta";
import type { ExternalCallRecord } from "#/services/external-call/external-call.server";

interface TraceWaterfallProps {
	calls: ExternalCallRecord[];
	/** 点击某一步（跳到该调用详情） */
	onSelect?: (call: ExternalCallRecord) => void;
}

/** 单条步骤的时间区间 */
interface BarSegment {
	call: ExternalCallRecord;
	/** 相对链起点的偏移（毫秒） */
	offsetMs: number;
	/** 自身耗时（毫秒），缺失时按 0 处理 */
	durationMs: number;
	/** 左偏移百分比 */
	left: number;
	/** 宽度百分比（留最小可见宽度） */
	width: number;
}

/** 把调用记录换算成时间轴上的相对位置 */
function toSegments(calls: ExternalCallRecord[]): BarSegment[] {
	const timed = calls.map((call) => {
		const startedAt = call.startedAt ?? call.createdAt;
		return {
			call,
			startedAt: startedAt ? dayjs(startedAt).valueOf() : 0,
			durationMs: call.durationMs ?? 0,
		};
	});
	if (timed.length === 0) return [];
	const base = Math.min(...timed.map((item) => item.startedAt));
	const end = Math.max(
		...timed.map((item) => item.startedAt + item.durationMs),
		base + 1,
	);
	const span = Math.max(1, end - base);
	return timed.map((item) => ({
		call: item.call,
		offsetMs: item.startedAt - base,
		durationMs: item.durationMs,
		left: ((item.startedAt - base) / span) * 100,
		// 最窄 2%：瞬时失败（耗时 0）也要能看见并点中
		width: Math.max(2, (item.durationMs / span) * 100),
	}));
}

/** 状态色调 → 条形颜色（走语义令牌，暗色自适应） */
function barColor(call: ExternalCallRecord): string {
	const tone = callStatusMeta(call.status).tone;
	if (tone === "success") return "var(--s-success, #2e7d32)";
	if (tone === "warning") return "var(--s-warning, #ed6c02)";
	if (tone === "danger") return "var(--s-danger, #c62828)";
	if (tone === "info") return "var(--s-primary, #795548)";
	return "var(--s-foreground-tertiary, #9e9e9e)";
}

export function TraceWaterfall({ calls, onSelect }: TraceWaterfallProps) {
	const segments = toSegments(calls);
	if (segments.length === 0) {
		return <Empty description="该链路没有调用步骤" />;
	}
	const totalMs = Math.max(
		...segments.map((segment) => segment.offsetMs + segment.durationMs),
	);

	return (
		<div className="flex flex-col gap-2">
			<div className="flex justify-between text-xs text-foreground-tertiary">
				<span>链内步骤（按开始时刻对齐）</span>
				<span>总跨度 {totalMs} ms</span>
			</div>
			{segments.map((segment) => {
				const meta = callStatusMeta(segment.call.status);
				const kind = errorKindMeta(segment.call.errorKind);
				return (
					<div key={segment.call.id} className="flex items-center gap-3">
						<div
							className="w-[300px] shrink-0 truncate text-sm"
							title={`${segment.call.system} / ${segment.call.operation}`}
						>
							<span className="text-foreground-tertiary">
								#{segment.call.stepIndex ?? 0}
							</span>{" "}
							{segment.call.operation}
						</div>
						<div className="relative h-6 flex-1 bg-background-secondary">
							<Tooltip
								title={
									<span>
										{segment.call.system} · {segment.call.operation}
										<br />
										状态：{meta.label}
										{kind ? `（${kind.label}）` : ""}
										<br />
										开始 +{segment.offsetMs} ms · 耗时 {segment.durationMs} ms
										{segment.call.httpStatus
											? ` · HTTP ${segment.call.httpStatus}`
											: ""}
									</span>
								}
							>
								<button
									type="button"
									onClick={() => onSelect?.(segment.call)}
									style={{
										position: "absolute",
										left: `${segment.left}%`,
										width: `${segment.width}%`,
										top: 4,
										bottom: 4,
										background: barColor(segment.call),
										border: "none",
										cursor: onSelect ? "pointer" : "default",
										borderRadius: 0,
									}}
								/>
							</Tooltip>
						</div>
						<div className="w-[150px] shrink-0 text-right text-xs text-foreground-secondary">
							<Tag
								color={meta.tone === "danger" ? "error" : meta.tone}
								style={{ marginInlineEnd: 4 }}
							>
								{meta.label}
							</Tag>
							{segment.durationMs} ms
						</div>
					</div>
				);
			})}
		</div>
	);
}
