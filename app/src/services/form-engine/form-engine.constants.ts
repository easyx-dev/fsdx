/**
 * 表单域的宿主常量
 */

/**
 * 已注册的引用源标识
 * 与 form-reference.server.ts 的实现一一对应；lint 用它拒绝编造的引用源。
 * 新增引用源时必须同时在此登记，否则设计器保存会被 lint 拦下。
 */
export const KNOWN_REFERENCE_SOURCES = ["user", "dept", "org", "form"] as const;
