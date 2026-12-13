/**
 * AI 契约：由 zod 定义派生流程图结构的 JSON Schema
 *
 * 模型只看「结构约束」，语义规则（环、可达、字段引用）由校验回灌给出，
 * 避免把长文案塞进契约里挤占上下文。
 */

import { z } from "zod";
import { approvalFlowConfigSchema } from "./flow.schema";

const FALLBACK_CONTRACT =
	'{"type":"object","required":["version","nodes","edges"],"properties":{"version":{"const":1},"nodes":{"type":"array"},"edges":{"type":"array"}}}';

/** 派生流程图契约（失败时回退到最小描述，保证 prompt 永远可构造） */
export function describeApprovalFlowContract(): string {
	try {
		return JSON.stringify(
			z.toJSONSchema(approvalFlowConfigSchema, {
				io: "input",
				unrepresentable: "any",
			}),
		);
	} catch {
		return FALLBACK_CONTRACT;
	}
}
