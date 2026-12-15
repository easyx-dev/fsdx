/**
 * 外部调用观测调试台
 *
 * 把观测能力拆成六个可独立点击的区块：单次调用 / 多步链路 / 手动重试 / 流式收口 /
 * 脱敏与采集 / 真实外部调用。全部走假传输或既有真实链路，页面自己就能把
 * 「链路 → 步骤 → 尝试 → 重试 → 脱敏」验证一遍，不依赖外部服务可用性。
 */
import { message } from "@fsdx/ui-spa/antd-static";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	Alert,
	Button,
	Card,
	Col,
	Descriptions,
	Row,
	Segmented,
	Select,
	Space,
	Table,
	Tag,
} from "antd";
import { useState } from "react";
import { AdminPageContent } from "#/client/components/admin";
import { callStatusMeta, errorKindMeta } from "#/constants/external-call-meta";
import type {
	DemoCallResult,
	DemoChainResult,
	DemoSnapshotResult,
	DemoStreamResult,
} from "#/services/external-call/external-call-demo.server";
import { sfnUnwrap } from "#/utils/sfn-error";
import {
	getDemoSnapshotSFn,
	runDemoCallSFn,
	runDemoChainSFn,
	runDemoStreamSFn,
} from "./-mods/external-call.functions";

/** 单次调用可选的结果形态 */
const OUTCOME_OPTIONS = [
	{ label: "成功", value: "success" },
	{ label: "4xx", value: "http_4xx" },
	{ label: "5xx", value: "http_5xx" },
	{ label: "限流 429", value: "rate_limit" },
	{ label: "超时", value: "timeout" },
	{ label: "网络错误", value: "network" },
	{ label: "慢响应", value: "slow" },
	{ label: "大响应体", value: "large" },
];

export const Route = createFileRoute("/admin/_admin/demo/external-call")({
	component: ExternalCallDemoPage,
});

function ExternalCallDemoPage() {
	const [outcome, setOutcome] = useState<string>("success");
	const [callResult, setCallResult] = useState<DemoCallResult | null>(null);
	const [chainFailAt, setChainFailAt] = useState(0);
	const [chainFailMode, setChainFailMode] = useState<"abort" | "continue">(
		"abort",
	);
	const [chainResult, setChainResult] = useState<DemoChainResult | null>(null);
	const [streamMode, setStreamMode] = useState<"success" | "fail" | "abandon">(
		"success",
	);
	const [streamResult, setStreamResult] = useState<DemoStreamResult | null>(
		null,
	);
	const [snapshot, setSnapshot] = useState<DemoSnapshotResult | null>(null);
	const [busy, setBusy] = useState<string | null>(null);

	const runCall = async () => {
		setBusy("call");
		const [result] = await sfnUnwrap(
			runDemoCallSFn({ data: { outcome: outcome as never } }),
			{ error: "执行演示调用失败" },
		);
		setBusy(null);
		if (!result) return;
		setCallResult(result as DemoCallResult);
		message.success("已执行，可在下方回读落库结果");
	};

	const runChain = async () => {
		setBusy("chain");
		const [result] = await sfnUnwrap(
			runDemoChainSFn({
				data: { failAt: chainFailAt, failMode: chainFailMode },
			}),
			{ error: "执行演示链路失败" },
		);
		setBusy(null);
		if (!result) return;
		setChainResult(result as DemoChainResult);
	};

	const runStream = async () => {
		setBusy("stream");
		const [result] = await sfnUnwrap(
			runDemoStreamSFn({ data: { mode: streamMode } }),
			{ error: "执行流式演示失败" },
		);
		setBusy(null);
		if (!result) return;
		setStreamResult(result as DemoStreamResult);
	};

	const loadSnapshot = async (callId?: string) => {
		setBusy("snapshot");
		const [result] = await sfnUnwrap(getDemoSnapshotSFn({ data: { callId } }), {
			error: "回读落库结果失败",
		});
		setBusy(null);
		if (!result) return;
		setSnapshot(result as DemoSnapshotResult);
	};

	return (
		<AdminPageContent
			title="外部调用观测调试台"
			description="六个区块逐项验证采集、链路、重试与脱敏；全部使用假传输，不发出真实请求"
			extra={
				<Space>
					<Link to="/admin/external-calls">
						<Button>查看外部调用列表</Button>
					</Link>
					<Link to="/admin/external-calls/analytics">
						<Button>查看分析</Button>
					</Link>
				</Space>
			}
		>
			<Alert
				type="info"
				showIcon
				style={{ marginBottom: 16 }}
				message="每个区块执行后都会写一条真实的外部调用记录（system = demo.mock），因此可以在「外部调用」页看到完整链路与尝试明细。"
			/>

			<Row gutter={16}>
				<Col span={12}>
					<Card size="small" title="① 单次调用" style={{ marginBottom: 16 }}>
						<Space
							orientation="vertical"
							size="middle"
							style={{ width: "100%" }}
						>
							<Select
								value={outcome}
								options={OUTCOME_OPTIONS}
								onChange={setOutcome}
								style={{ width: "100%" }}
							/>
							<Space>
								<Button
									type="primary"
									loading={busy === "call"}
									onClick={() => void runCall()}
								>
									执行调用
								</Button>
								<Button
									loading={busy === "snapshot"}
									onClick={() => void loadSnapshot(callResult?.callId)}
								>
									回读落库结果
								</Button>
							</Space>
							{callResult && (
								<Descriptions column={2} size="small" bordered>
									<Descriptions.Item label="HTTP 状态">
										{callResult.status || "—"}
									</Descriptions.Item>
									<Descriptions.Item label="耗时">
										{callResult.durationMs} ms
									</Descriptions.Item>
									<Descriptions.Item label="callId" span={2}>
										{callResult.callId || "—"}
									</Descriptions.Item>
									<Descriptions.Item label="traceId" span={2}>
										{callResult.traceId ?? "—"}
									</Descriptions.Item>
									{callResult.error ? (
										<Descriptions.Item label="错误" span={2}>
											{callResult.errorKind}：{callResult.error}
										</Descriptions.Item>
									) : null}
								</Descriptions>
							)}
						</Space>
					</Card>

					<Card size="small" title="② 多步链路" style={{ marginBottom: 16 }}>
						<Space
							orientation="vertical"
							size="middle"
							style={{ width: "100%" }}
						>
							<Space wrap>
								<span>让第</span>
								<Segmented
									options={[
										{ label: "不失败", value: 0 },
										{ label: "1", value: 1 },
										{ label: "2", value: 2 },
										{ label: "3", value: 3 },
									]}
									value={chainFailAt}
									onChange={(value) => setChainFailAt(Number(value))}
								/>
								<span>步失败，失败后</span>
								<Segmented
									options={[
										{ label: "中断（abort）", value: "abort" },
										{ label: "继续（continue）", value: "continue" },
									]}
									value={chainFailMode}
									onChange={(value) =>
										setChainFailMode(value as "abort" | "continue")
									}
								/>
							</Space>
							<Button
								type="primary"
								loading={busy === "chain"}
								onClick={() => void runChain()}
							>
								执行链路
							</Button>
							{chainResult && (
								<Space orientation="vertical" size="small">
									<Space wrap>
										{chainResult.steps.map((step) => {
											const meta = callStatusMeta(
												step.status === "failed" ? "failed" : step.status,
											);
											return (
												<Tag
													key={step.key}
													color={meta.tone === "danger" ? "error" : meta.tone}
												>
													{step.key}：{meta.label}
												</Tag>
											);
										})}
									</Space>
									<Space>
										<span className="text-xs text-foreground-tertiary">
											traceId：{chainResult.traceId ?? "—"}
										</span>
										{chainResult.traceId && (
											<Link
												to="/admin/external-calls/traces/$id"
												params={{ id: chainResult.traceId }}
											>
												查看瀑布图
											</Link>
										)}
									</Space>
								</Space>
							)}
						</Space>
					</Card>
				</Col>

				<Col span={12}>
					<Card size="small" title="③ 手动重试" style={{ marginBottom: 16 }}>
						<Space orientation="vertical" size="small">
							<Alert
								type="warning"
								showIcon
								message="操作方式：先在上方跑一个「5xx / 超时 / 网络错误」的调用，再进「外部调用」列表点该记录的「重试」。"
								description="demo.mock 已在 bootstrap 注册重放器（重放不产生副作用），因此重试会成功并把状态从「待重试」翻成「成功」，尝试时间线会记录「手动 + 操作人」。"
							/>
							<Link to="/admin/external-calls">
								<Button>去列表找失败记录</Button>
							</Link>
						</Space>
					</Card>

					<Card size="small" title="④ 流式观测" style={{ marginBottom: 16 }}>
						<Space
							orientation="vertical"
							size="middle"
							style={{ width: "100%" }}
						>
							<Segmented
								options={[
									{ label: "正常结束", value: "success" },
									{ label: "流内抛错", value: "fail" },
									{ label: "消费方放弃", value: "abandon" },
								]}
								value={streamMode}
								onChange={(value) => setStreamMode(value as typeof streamMode)}
							/>
							<Button
								type="primary"
								loading={busy === "stream"}
								onClick={() => void runStream()}
							>
								执行流式调用
							</Button>
							{streamResult && (
								<Descriptions column={1} size="small" bordered>
									<Descriptions.Item label="已消费块数">
										{streamResult.consumed}
									</Descriptions.Item>
									<Descriptions.Item label="结果">
										{streamResult.error
											? `失败：${streamResult.error}`
											: streamResult.mode === "abandon"
												? "消费方提前退出（不计失败）"
												: "自然结束（记成功）"}
									</Descriptions.Item>
									<Descriptions.Item label="traceId">
										{streamResult.traceId ?? "—"}
									</Descriptions.Item>
								</Descriptions>
							)}
						</Space>
					</Card>

					<Card
						size="small"
						title="⑤ 脱敏与采集级别"
						style={{ marginBottom: 16 }}
					>
						<Alert
							type="success"
							showIcon
							style={{ marginBottom: 12 }}
							message="点「回读落库结果」看实际存了什么：Authorization / x-api-key / token 应显示 ***，采集级别为 none 时不留快照。"
						/>
						<Space
							orientation="vertical"
							size="small"
							style={{ width: "100%" }}
						>
							<Button
								loading={busy === "snapshot"}
								onClick={() => void loadSnapshot(callResult?.callId)}
							>
								回读落库结果
							</Button>
							{snapshot?.call && (
								<>
									<Descriptions column={2} size="small" bordered>
										<Descriptions.Item label="状态">
											{snapshot.call.status}
										</Descriptions.Item>
										<Descriptions.Item label="采集级别">
											{snapshot.call.capture ?? "—"}
										</Descriptions.Item>
										<Descriptions.Item label="失败归因" span={2}>
											{errorKindMeta(snapshot.call.errorKind)?.label ?? "—"}
										</Descriptions.Item>
									</Descriptions>
									<pre
										style={{
											margin: 0,
											maxHeight: 200,
											overflow: "auto",
											whiteSpace: "pre-wrap",
											fontSize: 12,
										}}
									>
										{JSON.stringify(snapshot.call.requestSnapshot, null, 2)}
									</pre>
									<Table
										size="small"
										rowKey="attemptNo"
										pagination={false}
										dataSource={snapshot.attempts}
										columns={[
											{ title: "#", dataIndex: "attemptNo", width: 56 },
											{ title: "触发", dataIndex: "trigger", width: 72 },
											{ title: "结果", dataIndex: "status", width: 84 },
											{ title: "HTTP", dataIndex: "httpStatus", width: 72 },
											{ title: "耗时", dataIndex: "durationMs", width: 90 },
											{ title: "操作人", dataIndex: "operatorName" },
										]}
									/>
								</>
							)}
						</Space>
					</Card>

					<Card size="small" title="⑥ 真实外部调用">
						<Alert
							type="info"
							showIcon
							message="真实链路请到「AI 测试」页触发一次模型调用，或在推送页做一次「测试发送」，随后回本页或列表页查看 source=ai / source=push 的调用链。"
						/>
						<Space style={{ marginTop: 12 }}>
							<Link to="/admin/demo/ai">
								<Button>去 AI 测试</Button>
							</Link>
							<Link to="/admin/push/channels">
								<Button>去推送渠道</Button>
							</Link>
						</Space>
					</Card>
				</Col>
			</Row>
		</AdminPageContent>
	);
}
