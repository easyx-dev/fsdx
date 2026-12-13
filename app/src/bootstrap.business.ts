/**
 * 业务线启动接线入口
 *
 * 基座只暴露扩展点（`registerBootstrapStep()` / `registerTaskGroup()`），
 * 由本入口把各业务模块的登记函数串起来；`bootstrap.ts` 只需 side-effect 引用本文件。
 */
import { registerApprovalBootstrap } from "#/services/approval/approval.bootstrap.server";
import { registerFormEngineBootstrap } from "#/services/form-engine/form-engine.bootstrap.server";

registerFormEngineBootstrap();
registerApprovalBootstrap();
