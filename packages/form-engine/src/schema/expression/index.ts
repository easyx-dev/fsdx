/**
 * 表达式层门面：实现已下沉到 @fsdx/lib/expression
 *
 * 保留本文件是为了让包内外既有的 `./expression` / `../schema/expression` 引用零改动，
 * 同时让纯逻辑（无 React / 无 env / 无单例）回到依赖图底层，供表单与审批共用同一套 DSL。
 */

export * from "@fsdx/lib/expression";
