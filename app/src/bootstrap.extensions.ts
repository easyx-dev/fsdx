/**
 * 启动扩展点：业务模块在 bootstrap 中追加自己的初始化步骤
 *
 * 基座只负责按顺序执行已注册的步骤，不认识任何具体业务；衍生项目在自己的
 * 服务端模块里调用 registerBootstrapStep() 注册即可（步骤在定时任务注册之前执行）。
 */
export interface BootstrapStep {
	/** 步骤名（用于日志与排障定位） */
	name: string;
	/** 初始化逻辑：抛错即视为启动失败（fail-fast，与基座预置数据同口径） */
	setup: () => void | Promise<void>;
}

const steps: BootstrapStep[] = [];

/** 注册一个启动步骤（幂等：同名步骤重复注册会被忽略） */
export function registerBootstrapStep(step: BootstrapStep): void {
	if (steps.some((item) => item.name === step.name)) return;
	steps.push(step);
}

/** 取出全部已注册步骤（按注册顺序） */
export function listBootstrapSteps(): readonly BootstrapStep[] {
	return steps;
}
