/**
 * 审批实例：启动、重提、撤回、终止、详情与列表
 *
 * 本文件是审批实例能力的唯一对外入口（barrel）：实现按职责拆到
 * `approval-instance-{core,progress,state,outcome,query}.server.ts`，
 * 外部一律 import 本模块，避免调用方跟着文件拆分漂移。
 */

export * from "./approval-instance-core.server";
export * from "./approval-instance-outcome.server";
export * from "./approval-instance-progress.server";
export * from "./approval-instance-query.server";
export * from "./approval-instance-state.server";
