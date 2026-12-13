# @fsdx/form-engine

自定义表单引擎：schema 驱动的表单定义、填写、查询统计与 AI 创作能力。管理端与 OA 前台共用同一套 antd 视图层。

## 定位与边界

| 项 | 约定 |
|----|------|
| 使用场景 | 员工门户 `/portal/*`（SPA，antd）承载表单、待办与报表；管理端 `/admin` 仅做运维，不再承载表单界面；OA 前台 SSR 接入见下文 |
| 单一视图层 | OA 前台也基于 antd，故不实现 shadcn 视图层；若某衍生项目坚持 shadcn 前台，可加 `./ssr` 子路径复用同一份 `./schema`，数据与逻辑零改动 |
| 数据契约 | 表单 DSL 由 zod 定义（`./schema`），既是校验源也是 AI 契约源 |
| 持久化 | 本包不读 env / DB / 日志：表结构与服务层留在宿主 app |
| 零 eval | 表达式只解析为受控 AST 后解释执行，不使用 `eval` / `new Function` |
| SSR 安全 | `./schema`、`./ai` 为纯逻辑；`./antd` 不得在模块顶层访问 `window` |

## subpath 导出

| subpath | 内容 | 关键导出 |
|---------|------|----------|
| `@fsdx/form-engine/schema` | 纯逻辑（零 React / 零 antd，机械守门） | `formSchema` / `parseFormSchema` / `lintFormSchema`、`parseExpression` / `printExpression` / `evaluateExpression`、`createFormFunctionRegistry`、`resolveFieldStates`、`normalizeFormData` / `validateValues`、`createFormEngineRuntime`、`formQuerySchema` / `getFilterableFields`、`diffFormData`、`renderPrintDocument`、`buildDataScopeCondition` / `matchesDataScope` |
| `@fsdx/form-engine/ai` | AI 创作的纯逻辑（不发起网络调用） | `buildAuthoringSystemPrompt` / `buildRevisionSystemPrompt` / `buildRepairUserMessage`、`extractJsonObject` |
| `@fsdx/form-engine/antd` | antd 视图层 | `FormSchemaRenderer`、`FieldControl`、`ReferenceSelect`、`QueryFilterBar`、`buildFormDataColumns`、`TodoList`、`FormRendererContext` |
| `@fsdx/form-engine/designer` | 设计器（拖拽画布 / 属性面板 / AI 侧栏 / 打印模板） | 见该子路径导出 |

## 表达式层

**存储与求值的分工**：公式在 DSL 中以**文本**存储（体积远小于 AST，且是 AI 最易生成的形态），求值时解析为受控 AST。解析不是 `eval`，不执行任意代码。

| 项目 | 约定 |
|------|------|
| 运算符 | `\|\|` `&&` `==` `!=` `<` `<=` `>` `>=` `&` `+` `-` `*` `/` `%`、三元 `? :`、一元 `!` `-` `+` |
| 等号写法 | 同时接受 Excel 习惯的 `=` 与 `<>`，归一为 `==` / `!=` |
| 优先级 | 对齐 Excel：比较最松 → `&` → `+ -` → `* /`（jsep 默认把 `&` 排在比较之下，已重设） |
| 字段引用 | **使用字段 key**（ASCII），不使用中文 label——label 会变、可能重名；编辑器用字段选择器插入 key |
| 字符串转义 | 单反斜杠按字面量保留（Excel 习惯），因此正则模式可直接写 `"\d"` |
| 安全白名单 | 只接受 `Literal` / `field` / `unary` / `binary` / `call` / `conditional`；**显式拒绝成员访问**（`a.b` 之类可摸原型链） |
| 错误处理 | 一律返回结构化 `{ ok:false, code, error }`，不向上抛栈——渲染期单点错误不应打断整表 |

**函数库**（约 90 个，分类：文本 / 数学 / 日期 / 逻辑 / 聚合 / 校验 / 人员 / 数组）：
核心函数原生实现以保证语义精确；`@formulajs/formulajs`（MIT）仅绑定「纯数值入参」的统计与金融函数。
未绑定其日期与区域类函数——它们返回 `Date` 对象、依赖单元格区域语义，与本引擎的 JSON 原生值模型不一致。

## 联动规则

规则以数组声明，冲突消解采用**显式优先级**而非数组顺序覆盖（顺序覆盖在多条规则同时命中时行为不可预测）：

- 显隐：任一规则要求隐藏即隐藏（隐藏 > 显示）
- 可编辑：任一规则要求只读即只读（只读 > 可编辑）
- 必填：任一规则要求必填即必填；**只读字段不参与必填**（无法编辑的字段不应阻塞提交）
- 赋值：后命中者覆盖先命中者
- `clear`：该规则条件**不满足**时清空字段（与 `when` 方向相反）

`lint` 会对「同一字段多条规则可能同时命中」给出提示。

## 引用字段与 refId 硬约束

引擎只持有**不透明字符串 `refId`**，目标表结构（标准 id / 业务码 / 联合主键 / 非数据库表）完全由宿主适配器封装。编码成单字符串后，GIN 等值筛选对单键与复合键一致成立。

宿主实现适配器时必须遵守（否则历史数据失效）：

1. **`encodeIdentity` 使用不可变标识**（uuid 或稳定业务码）。用会变的自然键（如可修改的部门编码）会让历史引用失联——提交时快照只保住「显示」，保不住「关联」。
2. **编码可逆且无歧义**：分隔符需转义，或直接 `base64url(JSON)`。
3. **唯一性与可见性由适配器负责**：软删过滤、跨组织隔离。引擎 lint 只能校验引用源是否已声明。

值存储：`data[fieldKey]` 只存 `refId`；实例提交时冻结 `ref_snapshot`（`{ refId, label }`，键支持 `items[0].assignee` 这类子表单路径），渲染优先实时解析、源数据缺失时降级快照。

`lookup` / `rollup` 字段**实时派生不落库**，经适配器 `aggregateBatch` 批量取；**仅用于展示与导出，不支持筛选排序**。

## 数据权限（横切）

`buildDataScopeCondition` 产出与 ORM 无关的条件，宿主翻译为 SQL。**以下八处必须叠加同一条件**，任一处漏掉即越权：

表单列表 · 统计 · 导出 · 待办 · 自动化 `update_record` · 打印 · **报表 dataset** · 实例详情

`self` 范围覆盖两种语义（我提交的 / 我是负责人），后者依据表单的 `ownerFieldKey`。条件为空时按拒绝处理（fail-closed）。

## 查询与索引阈值

| 筛选类型 | 索引手段 |
|---|---|
| 等值（选项 / 引用 / 布尔 / 字典） | 宿主在 `data` 列建一个 **GIN `jsonb_path_ops`**，覆盖全部动态 key |
| 范围（日期 / 数值） | GIN 无能为力：先按 `(definition_id, created_at)` 收窄再窗口内扫描 |
| 聚合 | `SUM((data->>'k')::numeric)`，并以 `data ? 'k'` 过滤 null 与类型转换失败 |

**阈值**：单表单实例量级在万行以内时上述方案足够；超过约 10 万行再上预聚合物化表（由宿主定时任务物化）。子表单字段只作筛选、不作聚合维度。

## 定义生命周期（草稿 / 发布 / 版本切换）

- **单草稿**：定义只有一份可变草稿（宿主表 `form_engine_definition_draft`）；保存草稿只要求 DSL 结构能解析，语义 lint 留给发布。
- **发布才产生版本**：发布把草稿（或画布当前内容）固化为不可变 `form_engine_definition_version`，首次发布为 v1；内容与当前发布版一致时不产生新版本。
- **版本切换**：把旧发布版本载入为草稿（记录 `baseVersion`），不直接改线上；确认后再发布，形成新的发布版本，历史版本永不被修改。
- **运行时只读发布版**：填写、报表、自动化等读最近发布 schema；已提交实例继续使用冻结的 `schemaSnapshot`。

## 布局与三端适配

- **字段宽度**：`span`（1–24）为桌面宽度；`spanTablet` / `spanMobile` 可选覆盖平板与手机，缺省平板「span ≤ 12 取 12，否则 24」、手机 24（`@fsdx/form-engine/schema` 的 `resolveSpan`）；`layout.columns` 是未指定 span 时的桌面默认值。
- **运行时**：渲染器把三端宽度映射到 antd `Col` 的 `xs/sm（手机）`、`md（平板）`、`lg/xl/xxl（桌面）`，移动端默认纵向堆叠；`previewDevice` 仅供设计器强制按某设备渲染（antd 断点监听视口，容器预览不会触发）。
- **设计器**：三栏 + 顶栏，画布按 24 栅格真实排布（设备切换桌面 100%/1080 上限、平板 768、手机 390），右栏（380）Tabs 承载字段属性/表单设置/联动规则/AI；小屏面板抽屉化（400）。三个面板共用 `inspector/` 的布局原语与 `ExprField`，字段属性按类型门控分节（门控表 `designer/panel-model.ts`），规则为可折叠卡片（摘要 Tag + 上移/下移/复制/删除），表单设置拆基本信息/关联字段/布局/单据编号并给出编号示例。

## AI 创作

**对话式补丁**：设计器 AI 面板基于 `@fsdx/ai-chat/react` 的通用工作台（底层 `@tanstack/ai-react` 的 `useChat` + `fetchServerSentEvents`），宿主端点按 AG-UI 协议收发（`RunAgentInput` 请求体 + `data: {type:...}` 事件流）。模型每轮回复「简体中文说明 + 一个 ```json 补丁块」；`extractFormPatch` 取最后一个完整块并从正文剥离。

- **补丁协议**（`@fsdx/form-engine/ai`）：`add_field` / `update_field` / `remove_field` / `move_field`（支持跨容器与指定位置）/ `set_form` / `add_rule` / `update_rule` / `remove_rule`；`applyFormOperations` 顺序应用并清理改类型后的旧配置，`summarizeFormOperations` 生成中文改动清单。
- **只产出候选**：补丁先渲染为候选卡片，用户点「应用改动」才写入画布；应用后仍由宿主跑 `parseFormSchema` + `lintFormSchema`，失败把结构化问题回灌模型重试（宿主限制次数）。保存草稿时 AI 指令记入草稿，发布时才写入发布版本（`source: "ai"` + `aiPrompt`），可回退。
- **上下文与历史**：本轮画布 schema 与选中字段路径随请求发送（设计器支持 Ctrl/Cmd/Shift 多选，点卡片动作区的「加入对话」把整组字段挂入上下文）；对话按表单持久化到宿主的通用会话存储（jsonb），重载可续聊。

## 宿主接入

### 已内置的员工门户（`/portal`，客户端渲染）

本仓库以 `/portal` 提供员工侧表单与报表视图：`ssr: false` 的 SPA 路由 + `clientAuthGuard` 的 `form-engine-portal` / `form-engine-manage` / `report-portal` SFn + 与前台一致的 `CLIENT_THEME`；覆盖表单中心、填写/草稿/提交、我的数据、详情打印、待办、只读报表（仪表盘实时口径 + 数据集预览；快照为全局聚合，不叠加客户端数据范围故门户不读），以及表单管理（定义列表 / 设计器 / 字段与数据权限 / 打印模板 / 自动化 / 导入 / 数据管理 / 统计），管理能力由客户端权限码 `form-engine:*` 授权；管理端 `/admin` 不再承载表单界面。

### OA 前台 SSR + antd（衍生项目）

本包视图层不做样式注入，前台 SSR 需宿主提供：

- `@ant-design/cssinjs` 的 `createCache` + `extractStyle`，将 antd 样式随 HTML 一起输出到 `<head>`
- `StyleProvider` 贯穿服务端与客户端，`ConfigProvider` 的主题算法在服务端同样应用
- 视图层组件不得在模块顶层访问 `window`（已作为实现约束）

## 相关文档

- 纯逻辑底座：[@fsdx/lib](../lib/README.md)
- 管理端组件库：[@fsdx/ui-spa](../ui-spa/README.md)
- 前台组件库：[@fsdx/ui-ssr](../ui-ssr/README.md)
