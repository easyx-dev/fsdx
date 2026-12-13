/**
 * 表单域的宿主常量
 */

/**
 * 已注册的引用源标识
 * 与 form-reference.server.ts 的实现一一对应；lint 用它拒绝编造的引用源。
 * 新增引用源时必须同时在此登记，否则设计器保存会被 lint 拦下。
 */
export const KNOWN_REFERENCE_SOURCES = ["user", "dept", "org", "form"] as const;

/** 表单设计器场景：AI 会话落 ai_conversation 时按此场景隔离 */
export const FORM_DESIGN_SCENE = "form-engine.design";

/** 表单定义主体类型：会话归属对象是表单定义 id */
export const FORM_DEFINITION_SUBJECT = "form-definition";
