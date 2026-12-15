# CHANGELOG

> 本项目所有重要变更记录于此文件。格式遵循 [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)，版本遵循 [Semantic Versioning](https://semver.org/spec/v2.0.0.html)。

## [Unreleased]

### Features

- **开放 API 接入令牌（OAuth2 client credentials 双轨，[infra]）**：第三方接管站内业务统一走令牌接入——用户令牌绑定站内用户并实时继承其角色权限，应用令牌无用户身份、等价系统管理员。
  - 凭证表 `api_client`（`client_id` / 明文 `client_secret`，创建与轮换时回显一次；列表可手动「查看」按需读取并记 `reveal_secret` 审计）；`GET /api/oauth/token` 换取 2 小时 Bearer，`GET /api/oauth/me` 回显身份。
  - 命名空间即契约：`/api/user/**` 仅用户令牌、`/api/app/**` 仅应用令牌（`apiTokenRouteGuard({ allow })` 声明）；业务端点一律 POST、路径不带参数、body 由 zod schema 单一来源校验；所有端点返回统一信封 `{ success, code, message, data, requestId, traceId }`（`apiOk` / `apiFail`）。
  - 观测经 `openApiObservability` 透传/生成 traceparent，在首次出站调用时惰性建立 `source=open-api` 调用链（纯查询不落空链）并回写 `traceparent`；指标 `open_api_requests_total` / `open_api_duration_seconds`；端点工厂 `defineUserApiRoute` / `defineAppApiRoute` 收在 `routes/api/-mods/open-api.ts`。
  - 管理入口分离：门户 `/portal/integrations` 自助建用户令牌，管理端 `/admin/integrations`（`api-client:manage`）建应用令牌。基座只提供骨架与端点工厂，业务端点由衍生项目按命名空间追加。可被衍生项目吸收

- **通用 AI 对话工作台 `@fsdx/ai-chat`（[infra]）**：把多会话、流式输出、图片附件与 antd 面板内聚为一个包（`types` / `server` / `react` 三桶）。客户端改用 `@tanstack/ai-react` 的 `fetchServerSentEvents`，服务端 `toServerSentEventsResponse` 承担流式转发、校验回灌与 AG-UI 事件归一/SSE 编码。
  - 通用端点 `POST /api/ai-chat-stream`（`ai:chat` 权限）；OpenAI 兼容的 `POST /api/ai-chat` 保留给富文本编辑器；`/admin/demo/ai-chat` 提供调试台。
  - 会话落 `ai_conversation`（多会话；思考内容与图片附件存消息 `meta`），服务层只做「按场景 + 主体列表 / 取 / 整份覆盖 / 软删」，不解释消息语义，场景名由调用方定义。
  - 面板样式全部走 antd token，宿主无需补 `@source`。可被衍生项目吸收

- **表达式解析与求值作为通用能力（`@fsdx/lib/expression`，[infra]）**：jsep 解析 + formulajs 函数库，提供 AST、打印、求值与受控函数白名单；纯 Date 之外的零依赖纯逻辑，可原样移植。可被衍生项目吸收

- **员工门户骨架（`/portal`，[infra]）**：`/admin` 之外的第二个 antd SPA 入口——`PortalProvider`（antd 外壳 + `CLIENT_THEME` + 错误提示）、`PortalLayout`（顶部导航 + 账号操作区）、`PortalPage` 容器与工作台首页（账号概览 + 自助入口）。复用客户端认证（`client_token` + `clientAuthGuard`），未登录统一跳前台 `/login?redirect=/portal`；业务页面与导航项由衍生项目追加。可被衍生项目吸收

- **客户端组织与部门模块（[infra]）**：为客户端用户补齐「组织 → 部门 → 归属」三级维度，管理端新增 `/admin/client-orgs` 一页维护组织架构并按组织看人调人；与 RBAC 正交——权限管「能做什么」，组织归属管「属于谁」。
  - **三级模型**：`client_org`（扁平，`code` 未删除行内唯一）→ `client_dept`（必属某组织，`parent_id` 自引用成树，`(org_id, code)` 组织内唯一，同级重名由服务层校验）→ `client_user_dept`（关联表，`(user_id, dept_id)` 唯一 + `(user_id) WHERE is_primary` 部分唯一索引，DB 层保证每人最多一个主部门）。
  - **物化路径**：`client_dept.path` 为 `/祖先id/…/自身id/`，前缀匹配即子树（无需递归 CTE）、段数即层级（不存冗余 `level`）、拖动换父只重算自身与后代路径（同事务）；拒绝移入自身 / 后代与跨组织移动（跨组织会让「用户所属组织」失去唯一含义）。
  - **组织归属不落冗余列**：用户组织恒由主部门推导，列表批量解析、筛选经子查询命中关联表，无双写无漂移；同一次归属的部门必须同组织，主部门必须属于该部门集合，且主部门标记「先清后置」以避免部分唯一索引冲突。
  - **部门归属可选**：本期不强制「用户必须有部门」（关联表可空，组织列渲染 `—`）；注销用户时一并物理清理归属行，避免部门删除被残留引用拦死。
  - **管理端三处界面（职责分离）**：`/admin/client-orgs` 组织标准列表页 CRUD（编码 / 名称 / 部门数 / 成员数 / 说明 / 操作，组织数量少故不分页）；`/admin/client-depts` 部门树管理页（左栏组织→部门树，宽 280 且分隔条可拖拽 / 键盘调整，拖拽换序 / 换父且落点由纯函数 `resolveOrgTreeDrop` 解析并单测覆盖；右栏节点详情含常显的新建下级 / 编辑 / 删除 / 管理成员，成员归属在「管理成员」抽屉内批量调整）；`/admin/users/clients` 以组织架构树作左侧筛选（「全部」为树的虚拟根节点，组织挂其下；选中部门可含下级），左栏宽 280 且可拖拽，右栏为用户表。
  - **客户端用户页**：组织架构树替代原先的组织 / 部门下拉筛选（树选中即筛选，「全部」为默认），列表保留部门（主部门 + `N`）与「最后登录」列，邮箱 / 组织 / 邮箱验证 / 角色按「详情性内容 → 行展开」收进行展开；表单内多选部门并指定主部门，编辑其他字段时未显式改主部门则保留原主部门，避免静默漂移。
  - **权限与审计**：新增管理端权限码 `client-org:view|create|edit|delete`（语义含「查看组织架构与部门成员」）；组织 / 部门变更、移动与成员归属调整全部落 `logCrud` 审计。可被衍生项目吸收
  - **列宽预算档位调整（[infra]）**：`TABLE_BUDGET.full` 的参考视口由 1600 抬到 1680（可用宽 1359 → 1439，双栏 1237 / 1217），使客户端用户表能同时容纳组织、部门与最后登录列；AGENTS / admin-design skill / 清单 / docs 的口径同步更新。代价是 1600 及以下视口该表内横向滚动——沿用「宁可窄屏滚动，也不牺牲大屏信息完整度」的既定取舍。可被衍生项目吸收

- **外部调用可观测服务重做：链路级记录 + 单步重试 + 可视化（[infra]）**：把原先只有「pino 日志 + 两个指标」的 `logExternalRequest`（默认 `LOG_LEVEL=info` 下成功调用被过滤，等于成功不可查）替换为完整可观测域——四张表（`external_target` 档案 / `external_trace` 链路 / `external_call` 步骤 / `external_call_attempt` 每次尝试）串起「一次业务动作 → 链内步骤 → 每次真正发出」，管理端可看瀑布图、能对失败的那一步单独重试。
  - **概念分层**：`external_target` 是策略档案（超时 / 最大尝试 / 可重试归因 / 采集级别 / 失败告警 / 出站头注入），**不是日志**；`trace → call → attempt` 三层日志表只增不改、不软删、90 天硬删。`external_call.last_error` 只留最后一次失败原因，失败时序与「谁点的重试」由 attempt 独立承载。
  - **采集三入口**：新增 `externalFetch()`（自带观测的出站 HTTP 客户端，新调用优先用）、`runExternalCall()`（包裹任意异步体）、`startTrace()` + `scope.call/skip/run/finish`（多步业务动作）；链上下文经独立 AsyncLocalStorage 隐式携带，`recordExternalCall()` 的事后记录也会自动挂进当前链并各自编号为步骤。`transport` 可注入，Demo 与单测因此零网络、零端口依赖。
  - **重试双模**：`handler`（业务重放器，bootstrap 用 `registerReplayHandler` 注册；push 渠道已接回既有「投递重发」）、`http`（脱敏快照原样重放，仅限幂等只读，含凭据参数的快照会被拒绝并提示改用重放器）、`none`（AI 生成类等有副作用与费用的调用不可重试）。抢占用条件 `UPDATE ... RETURNING` 保证同一条不会被并发重试两次。
  - **吸收业内成熟实践**：退避为 `max(base/4, random(0, min(cap, base×2^(n-1))))` 的 **full jitter**（防上游恢复瞬间的重试风暴）；429 / 408 纳入可重试集并**采信上游 `Retry-After`**（新增 `retry_after_seconds` 列）；`running` 带**执行租约**（`lease_expires_at`），由回收任务把进程中断的记录重置回队列——否则崩溃会让调用永久卡死；ID 与 **W3C Trace Context** 对齐（`trace_key` 32 hex / `span_id` 16 hex），档案可选注入 `traceparent` / `Idempotency-Key`；脱敏分级（`capture: none/meta/full`，失败强制至少 meta）对齐 Sentry / Datadog 的数据擦洗口径。
  - **注册表健壮性**：`metrics` 与观测注册表取值时保留已存在实例、只补缺字段——长驻进程热更新后旧全局对象缺少新指标会让埋点抛进业务路径（实测：两个 `*/2` 任务持续报错 + 告警连发 + 链路永久 `running`）；`trace.finish()` 改为「先落汇总后埋指标」并整体兜底，观测收尾失败只记 warn、不改写业务结果。
  - **指标修正**：新增 `external_calls_total{system,operation,outcome}` / `external_call_duration_seconds` / `external_call_attempts_total` / `external_call_failures_total` / `external_call_retry_queue_depth`（新增 `Gauge` 类型）/ `external_traces_total`；**`renderMetrics()` 改为遍历注册表全量输出**——此前只手写渲染 5 个指标，`push_*` 与 `notify_ops_*` 全部没进 Prometheus 输出（指标存在但抓不到）。
  - **管理端**：`/admin/external-calls`（24h 统计卡 + 状态/系统/来源/归因/关键词/链路/时间筛选 + 详情抽屉的尝试时间线 + 就地重试 + CSV 导出）、`/admin/external-calls/traces`（链路列表）与 `traces/$id`（瀑布图 + 链级「重试全部失败步骤」）、`/admin/external-calls/analytics`（`system × operation` 的量/失败率/P50·P95·P99/重试次数/归因 Top）、`/admin/external-calls/targets`（档案 CRUD）。权限码 `external-call:view|retry|export|config`，重试与档案变更落 `logCrud` 审计。
  - **Demo 调试台** `/admin/demo/external-call`：六个区块逐项验证单次调用 / 多步链路（可指定第 N 步失败与 abort·continue）/ 手动重试 / 流式收口（正常·流内抛错·消费方放弃）/ 脱敏与采集级别 / 真实调用，全部走假传输，生产环境可安全演示。
  - **既有调用点接入**：`push` 一次场景投递经 `startTrace` 记一条链路（多渠道路径天然多步，成功与失败都入库，重试 = 投递重发）；`ai` 的 `/models` 与 `chat/completions`（含代理与流式）统一改走新入口并声明不可重试。观测写库走 BatchWriter（2s / 100 条 / 上限 2000），仅链路初始行同步写以保证外键与崩溃安全；优雅关闭纳入统一刷入。可被衍生项目吸收

- **上传图片压缩转 WebP 能力（默认关闭，[infra]）**：提供上传前用客户端 wasm 引擎压缩并转 WebP 的可选能力，由调用方显式开启；服务端仍以魔数嗅探为准落库，存储协议不变。
  - **开关与入口**：新增 `compressImageForUpload(file, options)` 与包装器 `withImageCompression(upload, enabled, options)`（`app/src/components/admin/forms/upload/image-compress.ts`，可选 `quality` / `maxDimension` / `minBytes` / `strip` / `wasmUrl`）；`FileUpload` / `ImageUpload`（`#/components/admin`）新增 `compress?: boolean`，**默认 `false`**，传 `true` 开启（开口时落库内容为转码结果、原始字节不留存）。
  - **策略**：非图片、GIF、动图（动图 WebP / APNG）、SVG（矢量图不栅格化）、小于 100KB、超出引擎输入上限（50 MB / 5000 万像素，防解码吃爆内存）、以及转码后反而更大的图一律原样上传；长边超过 2560 等比缩小，质量 82（与图片编辑器默认一致）；File 名后缀同步改为 `.webp`，避免存储扩展名与实际内容不符。动图另做容器级判定（WebP `VP8X` 动画标志位 / PNG `acTL` 块）：嗅探结果看不出帧数，而引擎只产出单帧，压平后原动画不可恢复。
  - **默认不剥离元数据**：与图片编辑器默认一致（`strip: false`）—— 剥离去 GPS 同时也会丢 ICC，宽色域源（如 Display P3 照片）转 WebP 后会被浏览器按 sRGB 解释而偏色，需要时经 `strip: true` 显式开启。
  - **失败不阻断上传**：引擎经动态 import 按需加载（不进主 bundle 与 SSR 图），下载失败 / 远程 wasm 未配置 / 转码异常时告警并回退原文件。
  - **为何默认关闭（待解的秒传问题）**：秒传以 `file.sha256` 为键（`file.server.ts` 的 `uploadFile`），而压缩后该键算的是客户端加工产物：同一原图在「压缩上线前后」、「压缩 vs 未压缩（富文本媒体库 / `compress={false}`）」、以及引擎升级（wasm 编码行为变化）后会得到不同 hash，导致静默重复存储；若要默认开启，需先把秒传键改成「源文件 hash」。此外同内容多记录（如 `duplicateFile` 沿用原 `sha256`）与秒传查询无排序叠加时可能命中 `-backup` 记录，属待修项。
  - **范围**：`/admin/file-explorer` 上传与富文本媒体库不经过压缩。可被衍生项目吸收

- **系统敏感配置加密（[infra]）**：`system_config` 新增 `is_secret` 标记，敏感值以 AES-256-GCM（`node:crypto`，零新依赖，密文格式 `enc:v1:{iv}:{ct}:{tag}`）入库、读取时解密，管理端与备份全链路不泄漏原文。
  - 服务层（`shared-services/config`）：新增 `config-secret.server.ts` 加解密工具；`config.server` 写入前按 `isSecret` 加密、`getConfig` 读时解密、`getConfigList` 列表值脱敏为 `******`、`getVisibleConfigRows` 过滤敏感项、`importConfigs` 命中敏感行保留原密文；`config.presets` 支持 `isSecret`（预置 `smtp_pass` / `sms_aliyun_access_key_secret`）；导入 schema 的 value 放宽为任意字符串，允许脱敏备份回灌。
  - 管理端 `/admin/config`：敏感行展示「已配置 / 未配置」，编辑留空保留原值，`isSecret` 创建后不可改，敏感值不参与搜索；导出 JSON 不含原文（附 `secretConfigured`）。
  - **升级与恢复路径**：导入备份携带 `isSecret` 时按标记建行；预置项/导入目标行当前值为空时补上敏感标记（空值无需加密，避免启动期强制依赖主密钥）；已有明文值不自动转密文（保持非敏感，避免读取时走错解密切径）。
  - 新增环境变量 `CONFIG_ENCRYPTION_KEY`（32 字节 Base64 或 64 位十六进制，缺失时读取敏感配置报错）；迁移新增 `is_secret` 列，历史行默认明文。可被衍生项目吸收

- **管理端图片编辑：浏览器端裁切 / 缩放 / 压缩 / 无损优化（[infra]）**：文件管理页新增「编辑图片」入口，图片处理全部在浏览器完成，服务端零图片库、零原生依赖，规避原生二进制与 Docker 镜像 libc 一致性、Nitro 外部化等一串部署约束。
  - **图片处理能力来自独立 npm 包 `@easyx/image-toolkit`（单包内聚）**：根入口为同构纯逻辑（`sniff` 魔数嗅探与尺寸解析、`limits` 格式能力矩阵、`lossless` 无损策略表、`operation` 操作归一化），`./ui` 为浏览器侧（wasm 引擎 + 加载状态机 + 自研组件，除 React 外不依赖 UI 库）。引擎基于 `@imagemagick/magick-wasm@0.0.43`（版本固定：glue 与 wasm 必须严格同版），运行在自建 Worker 中，wasm 与 glue 均为惰性资源、不进主 bundle。
  - **格式能力矩阵经实测确定**（引擎 `ImageMagick 7.1.2-30 Q8 wasm32`）：可编辑 JPEG / PNG / WebP / GIF / TIFF；可输出 JPEG / PNG / WebP；AVIF 在本构建下编码产物非法且无解码 delegate，BMP / ICO / TGA 需显式指定格式才能解码，HEIC 缺解码器，SVG 为规避 XML 解析器历史外部引用风险，均不纳入。
  - **加载进度是一等公民**：自行 fetch 后以 `wasmBinary` 形式传入（把 URL 交给库会失去进度）；状态机 `idle → downloading → instantiating → ready`，`instantiating` 阶段必须暴露否则用户以为卡死；响应带 `Content-Encoding` 时 `total` 置空、UI 降级为「已下载 x MB」而非百分比（`Content-Length` 是压缩后长度，与解压后字节基准不同，直接算会让进度冲过 100%）；并发调用共享同一次加载，`useImageEngine` + `<ImageEngineGate>` 统一提供进度 / 错误 / 重试。
  - **wasm 地址可配**：新增客户端可见配置项 `image_engine_wasm_url`（分组「图片设置」），留空使用包内自带资源（开箱与内网可用，产物增加约 14 MB）；包构建期 `EASYX_IMAGE_TOOLKIT_REMOTE=1` 可剥离本地副本并强制注入地址（未注入时明确报错而非静默失败）。实测 wasm 14.14 MiB / gzip 5.34 MiB，初始化约 28 ms，瓶颈纯在下载。
  - **服务端只多一个接口**：新增 `replaceFileContent`（`services/file/file.server.ts`）与 `replaceFileContentSFn`（权限码 `file:process`，审计动作 `overwrite_image`）用于覆盖原图，另存为新文件复用既有上传链路。覆盖以**魔数嗅探**结果为准判定类型与尺寸（不信任客户端声明的 MIME），换新存储名后删除旧物理文件（`deleteFile` 只做软删除，不会清理磁盘）；**格式变化时同步原始文件名后缀**（如 `照片.png` → `照片.webp`），避免列表与下载文件名与实际内容不符。
  - **`file` 表新增 `width` / `height`**：上传时由嗅探结果顺带写入（零依赖解析 PNG / JPEG / WebP / GIF / BMP 容器头），非图片或无法解析时为 null。
  - **安全与健壮性补齐**：`createFileDownloadResponse` 统一补 `X-Content-Type-Options: nosniff`（文件内容可由管理端替换，避免伪造类型被内联渲染）；上传链路改为以嗅探结果覆盖客户端声明的 MIME；`sniff` 单测覆盖「HTML 伪装成 image/png 被拒绝」路径；物理文件缺失（存储目录被清理造成的孤儿记录）按 404 处理并记 warn 日志，不再把带绝对路径的 ENOENT 当 500 抛给客户端。
  - **编辑器界面为单视图左右分栏**：左侧大预览（**拖动对比**原图与处理结果）、右侧缩放 / 裁切 / 编码三组参数同屏可见、底部常驻体积增减与保存动作（默认**另存为新文件**，修正此前误用「覆盖原图」为默认值，风险提示收进 Tooltip）；参数变化后**自动防抖预览**（500ms、序号丢弃过期响应、保留上次结果不闪白），无需手动「生成」；裁切时预览区切换为占满画布的裁切台。提示语义分层：**Alert 只用于错误与需重试的失败态**，常规说明一律降级为面板内的一行小字，处理中 / 无变更等状态集中在底部状态栏，避免一屏堆叠多块提示色块。
  - **拖动对比的「同区域对齐」**：处理结果可能来自裁切与缩放，若把两张图都按 contain 铺开，左右显示的会是不同区域、对比失去意义。实现上让两张图处于同一像素密度（原图按 `处理后比例 × 处理后宽 / 裁切区宽` 渲染并按裁切偏移平移），分隔线两侧永远是同一块像素；裁剪必须套在「容器尺寸的 wrapper」上（`clip-path` 百分比按元素自身解析、分隔线按容器定位，直接在 img 上裁剪会让裁切边界与手柄分离）；支持拖动、点击定位与键盘（←/→/Home/End）调整。
  - **等比缩放**：新增 `resize` 子路径与 `resolveScaledSize` 纯函数（锁定原始宽高比、默认不放大、钳制上下限），UI 提供 100/75/50/25% 预设与自定义宽高联动并实时显示目标尺寸。编辑器对超过 `IMAGE_LIMITS.maxInputBytes`（50 MB）或 `maxInputPixels`（5000 万像素）的图直接提示不在浏览器内处理，避免 wasm 解码/编码吃爆内存。
  - **无损优化升级**：`optimizeLosslessly` 支持可选目标格式与可选裁切（裁切只取像素子集，保留区像素不变，仍属无损）；`isOptimizableLosslessly` 同时要求「保真等级可用 + 该格式可被编码输出」，避免 TIFF 这类「引擎具备能力但不作为输出格式」的格式在界面上被标为可优化却静默返回 null；无损路径返回 null 时给出明确提示而非无反应。同一张真实 PNG 实测：同格式无损重压缩仅 −1.9%，而**无损转 WebP 达 −40.7% 且逐像素一致**（原始 RGBA 字节比对验证）—— PNG 的 DEFLATE 对连续色调效率天生很低，换格式才是这类图的无损最优解。
  - **有损降色（TinyPNG 等价能力）**：新增 `ImageOperation.colors`，输出 PNG 时先做调色板量化（Riemersma 抖动）再编码 —— 即 TinyPNG 的主力手段（其官网明确说明用量化把 24-bit PNG 转成更小的 8-bit 索引图）。同一张图实测 256 色 −68.9%、128 色 −80.0%（TinyPNG 官网自称平均 75%）；界面明确提示「连续色调会出现色带，扁平插画几乎无感」。
  - **无变更即不处理**：设置未产生实际变更时不调用引擎、不产出「结果」，界面提示「尚未做任何修改」且保存不可用 —— 避免产出比原图更大的文件；PNG 输出一律使用最高压缩级别（只影响耗时不影响画质）。
  - **无损优化收益实测**（以 `compression-level=1` 写出的劣质源为基准，收益高度依赖源文件编码质量）：PNG −41.5%、WebP lossless −43.2%、TIFF LZW −25.7%，均经原始 RGBA 字节比对确认为逐像素无损；JPEG 无系数透传能力，质量 100 重编码仍有约 24% 像素字节差异，如实标注为「近无损」。
  - **已知取舍**：不提供手动旋转（EXIF 方向已由引擎 `autoOrient()` 处理，手动旋转会破坏「裁切矩形基于定向后原图像素坐标」的约定）；无损优化与缩放互斥（重采样会改变像素），但允许叠加裁切。
  - 单测覆盖魔数嗅探与尺寸解析、格式能力矩阵、操作归一化、裁切求交、等比缩放换算、无损策略、设置模型转换，以及引擎加载状态机 / 并发去重 / 进度映射 / `Content-Encoding` 降级 / Worker 异常与拖动对比交互；引擎侧另有**跑真实 wasm 的操作实测**（裁切 / 缩放 / 转格式 / 降色 / 无损转 WebP，断言产出能被 `sniffImage` 识别且无损路径逐像素一致）。**根入口零重量依赖**：服务端 import 根入口做嗅探，`.output/server` 中不得出现 `.wasm`（已作为回归检查点写入 AGENTS）。可被衍生项目吸收

- **管理端仪表盘重构：四域信号整合为系统态势总览（[infra]）**：`/admin` 由 4 个静态标量卡升级为「系统健康 + 访问流量 + 用户规模 + 存储占用 + 风险与资源趋势」一屏概览，数据源自既有埋点 / 系统监控 / 统计 / 操作审计服务，不新增表与依赖。
  - **聚合入口**：新增 `services/dashboard/dashboard.overview.server.ts` 按域编排 `getClientUserTotal`（未删除客户端用户数） / `getTrackAnalytics`（PageView 口径，含环比与 Top 页面） / `getSystemOverview` / `getStorageUsage` / `getSystemMetricHistory`（资源趋势，按可选指标集合裁剪采样点） / `getOperationLogAnalytics` + 新增 `operation-log.analytics` 的 `getOperationActionCounts`（高风险动作独立聚合，不受分布 TopN 截断），并新增 `getDashboardOverviewSFn`（复用 `dashboard:view` 权限）；指标口径复用既有服务，仪表盘与各分析页数字一致。存储占用取 STORAGE_DIR 实际占用（`StorageUsage.totalBytes`，含临时文件与日志），修正此前误用 `SUM(file.size)` 且 `SUM(bigint)` 经 node-postgres 返回字符串导致显示为 0 的问题。
  - **日志摘要独立懒加载**：新增 `services/dashboard/dashboard.logs.server.ts` 与 `getDashboardErrorSummarySFn`，仅在概览返回 `sections.logs` 时按需加载；窗口收敛为今日 / 近 7 日（近 30 日自动收敛），缓存 5 分钟，避免日志文件扫描阻塞首屏；`total=0`（窗口内无匹配日志文件）与「零错误」区分展示为空态，避免误报健康；SFn 支持 `force` 供手动刷新绕过缓存重扫。
  - **权限分块**：流量域 / 系统域 / 日志与审计域分别按 `track:query` / `system:monitor:view` / `log:view` 门控——未授权区块不发起查询、返回 `null` 并由前端隐藏，避免仅持 `dashboard:view` 的角色越权取数（Root 自动全通）；快捷入口按区块可用性过滤。
  - **成本控制**：各域摘要按时间范围缓存 60 秒（新增 `services/dashboard/dashboard.cache.ts`）；30 秒轮询改为只调用轻量系统快照 SFn（`getDashboardSystemSnapshotSFn`），不再重复触发埋点 / 审计 / 文件扫描等重量级聚合；时间范围收敛为 今日 / 近 7 日 / 近 30 日（单日按小时、多日按天），系统指标映射 24h / 7d（采样仅保留 7 天，卡片标注实际口径）。
  - **前端**：复用 `components/admin/analytics` 三件套（KPI 卡 / 懒加载图表 / 排行），新增健康条、系统实时面板、趋势面板、Top 页面、高频错误、高风险操作与快捷入口面板；趋势卡为单张「指标可切换」折线（PV + 请求数 / CPU / 内存 / 延迟，按权限过滤选项）；KPI 卡由 24 栅格改为 CSS Grid（支持 5 列精确均分，窄屏 1 列 → 小屏 2 列 → 大屏目标列数；3 / 4 / 6 列断点与改造前保持一致），同排等高、补充信息贴底对齐；`AnalyticsChart` 接入 `useAdminTheme`，暗色模式自动切换 G2 `dark` 主题（坐标轴 / 图例 / 网格 / 提示文字跟随主题），全部分析页生效；系统实时面板指标区垂直居中、磁盘容量行文本截断（修复长文本溢出）；趋势图例预留顶部空间避免与数据点重叠；`AnalyticsKpiItem.value` 扩展支持已格式化文本并新增 `hint` 补充说明、`formatBytes` 统一使用 `@fsdx/lib/format-bytes`；操作日志展示元数据上移 `constants/operation-log-meta.ts` 供明细页 / 分析页 / 仪表盘共用。
  - 单测覆盖时间窗口解析、权限分块、高风险动作独立聚合与占比、资源趋势指标裁剪、系统范围映射、日志窗口收敛与强制重扫、各域缓存命中。可被衍生项目吸收

- **应用内系统监控：进程资源 + 存储 / 数据库占用可视化（[infra]）**：管理端「系统管理」新增 `/admin/system/monitor`（权限码 `system:monitor:view`），无需外部监控系统即可查看程序自身运行状态与历史趋势。
  - **采样落盘（无建表）**：`services/system-metric` 每分钟采集进程 CPU / 内存 / 事件循环延迟 / 活跃资源 / 请求增量 / 依赖健康 / 数据库总量，按天写入 `{STORAGE_DIR}/metrics/YYYY-MM-DD.ndjson`（保留 7 天，每日定时任务清理），零迁移、零新依赖，采样行约 350 B/分钟。
  - **实时快照**：现读进程指标（微秒级、零 IO、零 DB 探测），前端每 5 秒轮询；依赖健康与库总量取最近一次采样，避免轮询打库；历史趋势按范围（1h / 24h / 7d）流式分桶聚合。跨 Nitro 入口 / SSR bundle 的共享状态（最新采样、事件循环延迟直方图、按需缓存）统一挂载 `globalThis`，避免模块级单例在打包后被拆分为多份。
  - **按需巡检**：STORAGE_DIR 体积（含顶层目录分解与 `fs.statfs` 文件系统容量）与数据库各表占用（`pg_relation_size` / `pg_indexes_size` / `pg_database_size`，方言隔离于 `system-metric.db-size.server.ts`）按需查询 + 内存缓存，页面手动刷新强制重算。
  - **指标模块扩展**：`shared-services/metrics` 的 `Counter` 新增只读访问器 `value()` / `total()`（`render()` 不变，向后兼容），供采样任务计算区间请求增量。
  - 复用既有 `components/admin/analytics`（懒加载图表 / KPI 卡）与管理端约定。可被衍生项目吸收

- **日志分析能力：操作日志与运行日志新增分析页（[infra]）**：管理端「日志审计」分组新增 `/admin/operation-logs/analytics` 与 `/admin/logs/analytics` 两个分析页，权限复用 `log:view`，不新增表与依赖。
  - **操作日志分析**：新增 `shared-services/operation-log/operation-log.analytics.ts` 聚合 KPI（操作总数 / 活跃操作人 / 高风险操作数 / 覆盖模块数，支持环比）、操作趋势（时间桶 × 动作或模块）、动作/模块/操作人分布 TopN；时间桶按业务时区口径，高风险动作白名单收敛于服务层，时间跨度上限 92 天，不新增 DB 字段。
  - **运行日志分析**：新增 `services/logs/log-analytics.server.ts` 流式扫描日志文件聚合级别分布、错误率趋势与错误消息聚类 TopN；受扫描行数上限（20 万行）与时间跨度（31 天）双重约束，超限截断并提示；pino 级别与消息归一化抽至 `services/logs/log-parse.ts` 纯函数（`normalizeLogLevel` / `normalizeMessage` / `iterateLogLines`），供日志查询与分析共用。
  - **管理端共享分析组件**：抽 `components/admin/analytics`（懒加载图表 `AnalyticsChart`、KPI 卡 `AnalyticsKpiCards`、排行表 `AnalyticsRanking`、系列调色板），埋点分析页同步复用并删除其局部重复实现。可被衍生项目吸收

- **推送与通知系统：出站通道统一为「渠道 + 策略阶梯 + 投递记录」（[infra]）**：此前邮件、短信、站内信附带外发散落在 `shared-services/{mail,sms,notify}` 三处，配置在系统配置表、外发目标由每个用户自填、失败只落一行日志且无记录可查。改造为三段式：`services/push`（投递引擎）+ `services/notify`（编排）+ `services/message`（站内信，不依赖 push）。可被衍生项目吸收
  - **四张表**：`push_channel`（邮件 / 短信 / 钉钉·企微·飞书机器人 / 自定义 HTTP，含凭据与协议配置）、`push_policy`（场景 → **渠道阶梯**：组内并行、组间降级）、`push_template`（本地 `{{变量}}` 模板）、`push_delivery`（单条「渠道 × 接收人」投递尝试，`batch_id` 串链路、`error_kind` 归因、终态保留 30 天）
  - **失败处置**：可重试归因（`timeout` / `network` / `http_5xx`）按 `min(60s × 2^(n-1), 30min)` 退避、默认 5 次后转 `dead`；不可重试归因（`auth` / `config` / `http_4xx`）直接终态，避免拿错凭据反复重试。抢占用带条件的 `UPDATE ... RETURNING`，并发重试不会重复发送
  - **适配器契约**：只返回结构化结果 `{ ok, errorKind, httpStatus, responseBody }`，不写库、不打指标；指标（投递数 / 耗时 / 失败归因 / 排队时长 / 运维通知结果）集中在 `push-dispatch.server.ts` 一处埋点，新增渠道不会漏埋
  - **编排与兜底**：`notify()` 先写站内信（必达）再按用户档案邮箱外发；`alertOnFailure` / `silenceWindowSeconds` / `stages` 三个策略字段都有运行时消费方（失败告警在投递转终态时按策略决定，测试发送恒不告警，静默窗口读策略配置）；短信验证码走独立的 `sms-verify-code` 场景；`notifyOps()` 带静默窗口聚合、站内信兜底（发给持有 `push:ops` 的管理员）、恒带一条端点接收人（策略里配了群机器人即收到），**永不抛错且防递归**（`ops-default` 的失败告警强制关闭）；`sf-error-logger` 的系统异常与 `scheduler` 的任务失败（新增 `setTaskErrorHandler` 注入点，接线在 bootstrap）均外流运维告警
  - **管理端四页**：`/admin/push/{channels,policies,templates,deliveries}`（权限码 `push:view` / `push:channel` / `push:policy` / `push:template` / `push:delivery` / `push:ops`）：渠道含短信多模板子表与测试发送、策略按「组」编辑阶梯并标注停用渠道、投递页带 24h 成功率与积压统计 + 批次链路详情 + 手动重发
  - **预置数据**：`default-email` / `default-sms` 渠道（凭据为空、默认停用）、`email-verify-code` / `notification-default` / `ops-default` 三条策略、验证码与运维两套邮件模板；`bootstrap` 幂等播种（不覆盖运维改动），启动时对「验证码场景无可用渠道」显式告警
  - **暴露面收口**：渠道凭据明文入库且在管理端回显原文（核对与修正凭据不必删渠道重建），暴露面靠鉴权收口——推送模块 SFn 全量经 `adminPermGuard`/`adminAuthGuard`，新增 `__tests__/push-guard.test.ts` 机械守门（不允许未加 guard 的接口、SFn 与 middleware 数量必须对齐）；接收地址在管理端按原值展示、日志与客户端侧脱敏
  - **观测边界**：投递记录存原始接收地址（重试与重发需要），**管理端界面按原值展示**（运维核对收件人）；pino 日志与客户端侧输出按新增 `utils/mask.ts` 脱敏；端点接收人记 `channel:{code}` 不落 URL

- **通知多渠道下发 + 每用户渠道配置（[infra]）**：站内信（`message` 表）为恒定义必达的主渠道，外发渠道 email / 飞书 / 企微 / 钉钉 / 通用 webhook 作为可插拔切面，由**单个全局总闸** `notify_enabled`（系统配置，默认关闭）与**每用户配置** `user_config.notify_channels`（启用 + 目标地址）双重驱动；短信渠道仅预留适配器接口（`sendChannelSms` 占位）。新增 `shared-services/notify`（webhook 按 variant 生成 payload/签名、邮件复用 mail）、`services/user-config`（通用 jsonb 配置存取）与 `user_config` 表；通知域多态引用统一命名 `user_type/user_id`，消息类型收敛至 `constants/message-types.ts`（清理死类型 `ppt`）。管理端与客户端各提供「通知渠道设置」UI。

- **事件分析升级为交互式分析工作台（[infra]）**：管理端 `/admin/track/analytics` 由静态趋势/饼图升级为交互式分析工作台——筛选区支持事件多选对比、指标切换（次数/用户数）、维度拆解（元属性白名单）、周期对比（环比/同比）、周粒度；新增事件明细排行表（次数/用户数/占比，点击下钻趋势）、用户属性与来源分布（设备类型/来源/操作系统/浏览器）、KPI 卡带周期涨跌。服务端 `getTrackAnalytics` 收敛趋势/排行/维度/KPI 聚合（空桶补零对齐、维度白名单防注入、按业务时区口径对齐），事件查询拆至 `track.events.ts`；图表经 `analytics-chart` 懒加载拆分 chunk；新增 `buildTrendConfig` 纯函数与单测。可被衍生项目吸收

- **图片编辑支持「覆盖前备份原图」（[infra]）**：`replaceFileContentSFn` 新增 `backup` 入参，覆盖原图前经 `duplicateFile` 把当前原图复制为新的永久文件（文件名在主干后追加 `-backup`，保留 MIME / 尺寸，置 permanent 避免被临时清理并复用原物理文件字节，不二次上传）；备份失败即中断覆盖，避免「原图被覆盖却无备份」。覆盖失败（含并发删除 / 写盘异常）时经新增的 `removeFile`（物理删除，区别于用户侧软删除）回滚刚创建的备份，审计也仅在整体成功后写入，不留「已回滚备份」的脏记录；备份名超长时按 `original_name` 的 `varchar(500)` 上限兜底截断。备份与覆盖分别写 `backup_image` / `overwrite_image` 审计。管理端图片编辑器底部 footer 新增「覆盖前备份原图」勾选项，并优化布局（左侧选项 + 处理体积提示、右侧带图标按钮，间距对齐）。可被衍生项目吸收

- **表格行详情支持「全部展开」（[infra]）**：antd 6.7 新增 `expandable.showExpandAll`，运行日志 / 埋点查询 / 操作日志 / 字典 / 文件管理 5 个行详情表格接入——表头出现一键展开、收起当前页所有可展开行，便于整页比对明细。`ProTable` 原样透传 `expandable`，封装层无需改动；展开只在用户点击后渲染，不增加默认渲染开销。

- **RichEditor 支持自定义表格右键菜单的层级与挂载点（[infra]）**：`@easyx/editor` 2.1.0 新增 `EditorOptions.zIndex` / `appendTo`（表格右键菜单的 z-index 基准与挂载容器）。`RichEditor` 透出 `menuZIndex` / `menuAppendTo`（类型从 `EditorOptions["appendTo"]` 派生，不直接依赖其内部传递包），并去掉容器上原先写死的 `style={{ zIndex: 100 }}` —— 该魔数与编辑器内置默认值重复，且容器自身层级并不决定菜单层级。默认行为不变（菜单仍挂编辑器容器内，在 antd Drawer 中不被遮住）；需要盖住弹层时传 `menuAppendTo: () => document.body` 与更高的 `menuZIndex`。

### Infrastructure

- **工作日历纯计算入库（`@fsdx/lib/workday`，[infra]）**：`isWorkday` / `isWorkingMoment` / `nextWorkingMoment` / `addWorkHours` 按「工作日 + 每日工作时段」推进时长（跨夜与跨周末不再失真），`DEFAULT_WORK_CALENDAR` 为缺省日历（双休 + 09:00–18:00）；日历数据（周末规则 / 节假日 / 工作时段）由宿主注入，模块只做纯计算，时段非法入口即抛错（避免退化成每天只前进一次的死循环）。同批新增 `src/utils/print-window.ts` 的 `openPrintWindow(html)`——把服务端渲染好的 HTML 写入新窗口并调起打印，返回 `false` 表示弹窗被浏览器拦截；`window` 访问位于函数体内，模块本身可安全进服务端模块图。可被衍生项目吸收
  - **连带调整**：`workday` 不再视为业务域专属，基座纯净度守门（`app/src/__tests__/base-purity.test.ts`）的禁用词表移除 `@fsdx/lib/workday` 与 `workday` 两条，文档头的业务域清单同步去掉「工作日历」。

- **门户权限自省与主题域无关图表变体（[infra]）**：`getPortalPermissionsSFn`（`clientAuthGuard` 保护，返回当前客户端用户的生效权限码并集）供门户判断入口可见性——服务端 `clientPermGuard` 仍是唯一权威；`AnalyticsChartBase` 从 `AnalyticsChart` 中析出，允许非管理端主题域（员工门户）显式传 `isDark`，此前图表只能读管理端主题，门户下会与页面配色相反。可被衍生项目吸收

- **站内信写入与 CRUD 审计补齐事务与可空操作者入参（[infra]）**：`writeInbox` / `writeInboxBatch` 新增可选 `executor: Db | Tx`（默认 `db`），让「站内信必须与业务状态同生共死」的场景在业务事务内落库；`CrudLogOperator.id` 放宽为 `string | null`，应用令牌与系统动作没有站内用户时不再被迫造一个假 id（落库列是 uuid，不可传空串）。可被衍生项目吸收

- **通知与推送补齐宿主登记入口（[infra]）**：把「站内信与业务状态同事务」和「宿主自带推送场景」两种真实需求所需的通用入口放回基座。
  - `notify` 服务拆出 `deliverNotification()` / `deliverNotificationMany()`：只走渠道外发、不写站内信——站内信必须与业务状态同事务的场景（审批）先用 `writeInbox` 在事务内落库，提交后再调此入口外发，避免外发失败回滚已落库的业务单据。
  - 推送策略预置提取为通用入口：新增 `PushPolicyPreset` 类型（`code` 为场景键，不限于基座内置场景）与 `ensurePushPolicyPresets(presets)`，基座自身的 `ensurePushPresets()` 改为调用它播种 `PRESET_POLICIES`；宿主模块因此可登记自带场景的策略阶梯，通用推送模块不必硬编码任何业务场景。可被衍生项目吸收

- **客户端认证域补齐行级数据范围与人员汇报线（[infra]）**：把与业务无关、却被业务数据权限与审批人解析依赖的两项通用能力放回基座，并同步补齐变更钩子。
  - `client_role.data_scope`（jsonb）承载角色默认行级范围，取值与类型在基座本地定义（`DATA_SCOPE_KINDS` / `DataScopeKind` / `DataScopeRule`：全部 / 本部门 / 本部门及下级 / 本人 / 指定部门），基座只定义取值与存储形态、不含任何判定实现；`custom_depts` 时校验部门存在。管理端「客户端角色」新增数据范围下拉与列表列（指定部门悬停展开名称）。
  - `client_user.leader_user_id`（自引用外键 + 索引）承载人员汇报线，与 `client_dept.leader_user_id`（部门负责人）是两回事；用户表单可维护，注销用户时清空下属指向，并新增 `getClientUserLeaderIds()` / `listClientUsersByRoleIds()` 两个批量查询供宿主解析「上级」「角色成员」。
  - **补齐三处变更钩子**：`setClientRoleHooks`（`onRoleDataScopeChanged` / `onRoleDeleted`）与 `setClientUserHooks`（`onUserAccessChanged`）与既有 `setClientDeptHooks` 对齐——认证域变更后由宿主失效各自的派生缓存、清理残留引用，认证域本身不反向依赖任何业务模块。
  - 客户端用户创建/更新新增登录标识唯一性预检与唯一约束冲突文案翻译（命中的是已注销账号时明确说明），避免裸 SQL 错误直抛管理端。可被衍生项目吸收

- **缓存体系重构为 unstorage KV（driver + mount + 命名空间，[infra]）**：缓存内核换成 unstorage，宿主装配收在 `src/shared-services/cache`（`getCacheStorage()` globalThis 单例、`namespaceCache(ns)` 命名空间视图、`clearNamespace`、`runExclusive` 串行读改写）；各缓存实例迁移为命名空间 KV，TTL 统一为秒并在写入点声明；`CACHE_DRIVER=fs` 只把无 TTL 且启动全量重载的命名空间落盘；删除 `@fsdx/lib/cache`，lib 保持零依赖；缓存失效调用统一 `await`，优雅关闭新增 `dispose`。可被衍生项目吸收

- **启动与定时任务改为宿主自注册扩展点（[infra]）**：新增 `registerBootstrapStep()`（`src/bootstrap.extensions.ts`）与 `registerTaskGroup()`（`services/tasks`）——基座按注册顺序执行宿主初始化步骤、统一注册业务任务组，自身不认识任何具体业务；单组任务注册失败只记 error、不阻断启动。可被衍生项目吸收

- **迁移重建为单条基线（[infra]）**：`app/drizzle/` 只保留一条 baseline（30 张基座表），历史迁移随业务剥离一并退役；衍生项目在基座基线上生成自己的业务迁移，`pnpm db:generate` 不再出现「已存在业务表」的残留 diff。

- **客户端层独立成 `client/`，其余目录平铺 `src/` 根 + 构建期边界保护（[infra]）**：客户端相关代码收敛为唯一独立目录 `client/`（routes + sfn + components + track + theme/styles/assets），服务端与共享代码平铺在 `src/` 根（`services/`、`shared-services/`、`db/`、`middleware/`、`bootstrap.ts`、`utils/`、`constants/`、`types/`、`permissions/`、`validators/`、`i18n/`、`push/`、`test-utils/`）；`router.tsx` / `start.ts` / `server.ts` / `routeTree.gen.ts` 属框架约定位置的装配层，留在 `src/` 根。可被衍生项目吸收
  - **构建期硬隔离**：`vite.config.ts` 的 `importProtection.client.specifiers` 逐条列举服务端专属目录（`#/services/**`、`#/shared-services/**`、`#/db`、`#/db/**`、`#/middleware/**`、`#/bootstrap`）且 `behavior: "error"`——客户端层直接引用服务端代码即**构建失败**；共享物（`#/utils`、`#/constants`、`#/types` 等）不在清单内，客户端层可正常引用。`start.ts`（同构装配入口）与 `*.functions.ts`（handler 由 `createServerFn` 编译时拆入服务端 chunk）经 `ignoreImporters` 豁免。实测客户端产物不含 `drizzle-orm` / `bcryptjs` / `opentype` / `pg-pool`，且注入违规引用时构建如期失败。
  - **路由树与 Tailwind**：`tanstackStart.router.routesDirectory` 设为 `client/routes`（相对 `srcDirectory`，不能写成 `./src/client/routes`），`routeTree.gen.ts` 由生成器重建；两份样式入口位于 `src/client/styles/`，`@source "../../"` 覆盖 `src/` 全层，CSS 产物文件名与字节数与迁移前完全一致（Tailwind 类名零丢失）。
  - **配套**：`biome.json` 的 `!**/src/client/styles`、`drizzle.config.ts` 的 schema 路径、`app/package.json` 的 `db:migrate` 脚本、`components.json` 的 shadcn aliases 同步更新；`tsconfig.json` 的 `#/*` → `./src/*` 与 vitest 别名继承保持不动。

- **管理端行展开面板抽为 `DetailGrid`，样式与网格自适应统一（[infra]）**：此前埋点事件查询页手写卡片网格、文件管理与字典条目各写一套 antd `Descriptions`、运行日志与操作日志直接倾倒 JSON，展开面板无统一形态。
  - **新增 `@fsdx/ui-spa/table` 的 `DetailGrid`**：`items` 声明字段（`label` 中文标签 / `fieldKey` 英文原始键 / `value` / `copyable` + `copyText` / `extra` 单元格级操作），空值统一渲染「—」（修掉埋点页原用 `-` 的口径不一致），复制按钮位于卡片头部右侧、**hover / focus 时显现**（键盘与触屏仍可达），原始属性值经 `formatDetailValue()` 归一（对象转缩进 JSON）。
  - **网格改真自适应**：列数由容器宽度与 `minItemWidth`（默认 320）共同决定（`repeat(auto-fill, minmax(...))`），替换原来写死的 `sm:grid-cols-2 xl:grid-cols-3` 断点；面板左边缘与首个数据列对齐（展开列 50px − 展开行 td 自带 16px 内边距 = 34px），不再是 48px 的固定缩进；卡片改为描边直角容器（`border border-border bg-background`），头部为中文标签 + 英文键中性 Tag，值区等宽字号单行截断 + Tooltip 全文。
  - 已迁移埋点事件查询、文件管理、字典条目三处；纯逻辑（空值判据 / 值归一 / 复制内容推导）拆至 `detail-grid.utils.ts` 并在无 DOM 环境单测，样式约定写入 [.agents/skills/admin-design](.agents/skills/admin-design/SKILL.md) §3.7。可被衍生项目吸收

- **管理端列表页统一规范：查询状态 / 骨架 / 通用态收敛为固定流水线（[infra]）**：二十余个各写一套的列表页收敛为「骨架负责布局与高度、查询 hook 负责状态与请求、表格负责渲染、单元格负责通用态」，页面只声明差异（列、筛选控件、行操作）。
  - **查询状态**：新增 `#/utils/use-list-query` 的 `useListQuery`——条件 / 页码 / 每页条数 / 排序的单一事实来源，**全部显式触发**（筛选变更与增删改后刷新，不用 effect 自动拉取），服务端实际生效的 `page` / `pageSize` 回填状态，过期响应按请求序号丢弃；分页与排序统一由 `Table.onChange` 驱动，并提供 `sortProps(field)` 生成受控排序属性。
  - **页面骨架与工具条**：新增 `AdminListPage`（标题 + 看板 + 表格区域，经 context 注入表体高度）；`AdminPageContent` 的内容区标记 `data-admin-scroll-container` 作为高度测量参考系。当时的独立筛选行工具条 `AdminTableToolbar` 已在本版本内被页头三段式的 `AdminFilters` 取代（见下条）。
  - **表体高度实测**：新增 `@fsdx/ui-spa/table` 的 `useTableBodyHeight` / `TableHeightProvider` / `useTableHeight`——以内容区为参考系测量表格顶部偏移（滚动不影响测量值），表头与分页器实测，`ResizeObserver` 观测内容区全部块级子元素（上传列表展开、侧边栏折叠均重算）；ProTable 经 context 继承，无需逐页传 `scroll.y`。
  - **通用态落到单元格**：新增 `SortOrderCell`（失焦 / 回车提交，值未变更不发请求）与 `PublishSwitchCell`（切换即提交、乐观更新、失败回滚，状态文案嵌在开关轨道内），配套协议为**单字段 SFn**（`updateXxxSortSFn` / `setXxxPublishedSFn` 复用 `updateSortOrderSchema` / `togglePublishedSchema`）+ `logCrud` 审计，避免复用整表更新回写其它字段。
  - **列规范组件**：新增 `ImageCell`（图片 / 封面列固定正方形 + `objectFit: contain`，放表格最前，空值渲染 `—`）与 `StatusTag`（多值枚举 → 文案 + 语义色 `success` / `warning` / `danger` / `info` / `neutral`）；ProTable 新增 `dateTimeMinute` 值类型（收敛各页手写的 `dayjs().format("YYYY-MM-DD HH:mm")`）。
  - **操作列**：`TableOperate` 支持 `disabledReason`（置灰 + Tooltip 说明，`span` 包裹规避 antd 禁用按钮不派发鼠标事件）；`Delete` 不再自行 `message.error`（错误出口唯一交 `callSfn` / `sfnUnwrap`）；上下架与排序不再重复出现在操作列。
  - **编辑承载统一为抽屉**：新增 `AdminFormDrawer`（宽度三档 `640` / `760` / `60%`、固定 `destroyOnHidden`、底部按钮经 HTML `form` 属性提交，表单侧以可选的 `formId` / `hideActions` / `onSubmittingChange` 配合）；删除 `news` 的 `create.tsx` 与 `$id/edit.tsx` 路由页，新建编辑回归列表页抽屉。
  - **服务端契约**：`validators/common.schemas.ts` 由死代码转为唯一来源（`listSchema` 基座 + `updateSortOrderSchema` / `togglePublishedSchema` / `sortDirectionSchema`，分页参数统一设界「页码 ≥ 1、每页 1–100」），列表 SFn 一律 `listSchema.extend({...})` 且 `pageSize` 全链路透传（此前多处硬编码 `pageSize: 20`，每页条数控件实为死控件）；角色列表服务补齐服务端分页与排序（另提供不分页的 `getAllAdminRoles` / `getAllClientRoles` 供下拉复用），默认排序由创建时间升序改为降序（与其它列表统一）。
  - 已迁移页面：`news`、`files`、`file-explorer`、`admin-roles`、`client-roles`、`users/{admins,clients}`、`dicts`、`config`、`messages`、`logs`、`operation-logs`、`track/{query,event-meta,property-meta,analytics}`、`translations/{ui,content}`、`ai-providers`；只读列表只做骨架与列规范，保留「点查询才请求」的交互。可被衍生项目吸收

- **管理端 UI 规范统一为页头三段式，并列宽预算写入硬规则（[infra]）**：把「标题栏 + 独立筛选行」的两段式收敛为**标题栏一行三段**（标题段 | 筛选段 | 操作段），删除整条页面级筛选行，并把「表格不出现横向滚动」变成可实测的硬规则。
  - **规范单一事实来源**：新增 [.agents/skills/admin-design](.agents/skills/admin-design/SKILL.md)（规则本体：页头三段式 / 筛选落点决策表 / 列宽预算 / 操作列 / 弹窗与抽屉 / 表单 / 分析页 / 反例）、[docs/admin-design.md](docs/admin-design.md)（机制与实测依据）、[.agents/checklists/admin-design.md](.agents/checklists/admin-design.md)（验收项）；删除 `docs/admin-list-page.md` 与旧清单，`AGENTS.md` 的「表格操作列」「表格列规范」压缩为规则 + 锚点（数值不复制），`admin-crud` skill 的列表页章节改为引用。
  - **页头三段式**：`AdminPageContent` 输出三级布局（标题块限宽 300px 省略 / `titleTrailing` 筛选段左起 `flex-1` / `extra` 操作段 `ml-auto`）；新增 `AdminFilters`——内联筛选 +「筛选 ▾」浮层（`AdminFilterItem` 带标签、`moreCount` 角标）+ `查询` / `重置` 同组相邻，取代两端对齐、中间大片死区的 `AdminTableToolbar`；`AdminListPage` 的 `toolbar` prop 改为 `filters`。
  - **列宽预算**：`Σ列宽 ≤ 1199`（1440 视口）且页面不得出现横向滚动；唯一主内容列吸收剩余宽度、其余列显式定宽、长文本列必须 `ellipsis`；超出预算按「详情性长文本 → 行展开、次要时间列 → 删、操作列项数 → 更多」裁剪。实测两个易漏点：无 `ellipsis` 的长文本列、以及含四字文案（`重置密码` / `设为默认`）的操作列按 240 估宽，各会产生 10px 级横向滚动，后者需 260。
  - **状态类筛选进列头**：`useListQuery` 新增 `mapColumnFilters`（受控列筛选逐值比较，只在真正变化时回第 1 页，避免纯翻页被重置），列 `filters` / `filteredValue` 直连服务端查询；删除页面级状态快筛 `PublishedFilter` 与三处「整行快筛」（新闻发布状态、文件临时/永久、消息未读/已读）。
  - **操作列与时间格式化**：`TableOperate` 新增 `More` 子组件（低频操作折入下拉，单项可带 `disabledReason`）；`ProTable` 新增 `formatDateTimeValue`，供行展开面板等非表格场景复用与列 `valueType` 同一套时间格式化。
  - **容器统一**：新增 `AdminFormModal`（与 `AdminFormDrawer` 对称：宽度档位 `420` / `520` / `640`、`formId` 触发内部表单提交、标题可按实体名生成或 `title` 覆盖、固定 `destroyOnHidden`、表单不再手写 `mt-4`）；`FORM_DRAWER_WIDTH.full` 由 `"40%"` 修正为 `"60%"`（原值在 1440 视口下 576px 反而窄于 `base 640`）。13 处手写 `Modal` 的新建 / 编辑表单统一迁移（角色、用户及其重置密码、AI 厂商、消息发送与通知设置、元事件、元属性、翻译、配置、字典与字典条目），其中 `footer={null}` + 表单自带按钮的两派写法改为 `formId` 触发容器底部按钮；**弹窗主按钮文案随之由「确定」变为「保存」**（e2e 断言同步）；图片预览、图片编辑器、重命名等工具类弹窗保留原生 `Modal`（已在规范中划定边界）。
  - **迁移范围**：20 个列表页 + 4 个分析页——状态筛选改列头、低频筛选进「筛选 ▾」、筛选行整条删除、列裁剪到预算内（文件管理 12→7 列并把 MIME/路径/SHA256/过期与更新时间收进行展开、字典条目 10→5 列同理、系统配置去掉「描述」列并把分组栏收窄去 Card、UI/实体翻译去掉更新时间并以翻译值为主列、AI 厂商补 `scroll.x`），4 个分析页的筛选从 `Card` 移入页头（粒度 / 对比 / 维度拆解进「筛选 ▾」）。可被衍生项目吸收
  - **双栏（master-detail）抽为共用骨架 `AdminSplitPanel`**：系统配置（分组概览）与字典管理（字典类型）此前各写一套左栏——自绘 `button` 列表 vs `Card` + `div` 点击 + `stopPropagation`——现统一为「左栏定宽档位（180 / 200）+ 列表项（选中指示条 + 主文案 + 次要文案 + 右侧计数 / 行内操作）+ 右栏内容」。左栏与右表采用同一套视觉逻辑（`border-border` 外框 + 灰底标题行，取表格表头的底色与字号，实测两栏等高、表头差 2px）；**左栏固定高度并吸顶**（`calc(100vh - var(--admin-header-height) - 2.5rem)`，实测 804px）、列表区内部滚动，右栏长表滚动时左栏不跟着滚走；列表项整行可点、`border-b border-divider` 分隔、选中用 `border-l-[3px]` + `border-l-transparent` 占位（与侧边导航同构、切换不位移），**交互态补齐**悬停 `bg-accent/60` / 按下 / `focus-visible` 内描边 / `cursor-pointer`（原实现只有不透明的 `bg-accent`，白底上几乎看不见）；行内操作由主色 `link` 改为静默 `text`（悬停提亮为 primary / danger），避免每行两枚主色图标。字典管理右栏去掉 `Card` 外壳与内嵌标题行（当前字典名与条目数改由页头 `description` 承载），「新建条目」上移到页头操作段并在未选中字典时置灰。可被衍生项目吸收
  - **规范一致性复检后的修正**：消息管理的「状态」筛选由页头 Select 收进列头漏斗（与收件箱一致，`mapColumnFilters` 接入）；日志 / 操作日志分析页的「分组维度 / 粒度」与文件管理的「标签搜索」收进「筛选 ▾」（页头只留唯一主搜索）；时间列一律 165（`dateTimeMinute`，原 160/180 混用）；操作列宽度按实测内容宽修正为 2 项短文案 170、3 项含四字文案 270（原 160/260 各差 8px，按钮会溢出到相邻列），编辑器类型列 100→150；配置分组 / 消息用户 / 操作人 / 字典值补 `ellipsis`；非表格时间统一走 `formatDateTimeValue`；权限选择器（弹窗内迷你表）显式给 `scroll.y` 避免继承页面表体高度；工具类弹窗补 `width`（520）与 `destroyOnHidden`，翻译抽屉宽度由 `size={680}` 归入档位 `wide 760`。可被衍生项目吸收
  - **页面说明移入标题 Tooltip**：`AdminPageContent` 的 `description` 不再渲染为标题栏第二行，改为悬停标题时的 Tooltip（`mouseEnterDelay: 0.3`，统一由容器处理）；标题栏 56px 内只剩标题与控件，标题垂直居中，筛选段不再被说明文字挤压，动态说明（如「当前 27 项」）仍保留在该 Tooltip 中。可被衍生项目吸收
- **表格列宽机制化：`scroll.x` 自动推导 + 弹性列 + 双通道守门（[infra]）**：把「余宽给谁、`scroll.x` 写多少」从各页手写收敛为一条可机械执行的规则，并让写错变难。
  - **实测确立宽度模型**：antd 渲染的 `<table>` 内联 `table-layout: fixed; width: {scroll.x}; min-width: 100%`，据此在真实页面注入实测——容器宽于 `scroll.x` 时余宽**全部归不写 `width` 的列**（弹性列），出现横向滚动时该列**恰好等于**声明宽；全列都定宽时浏览器按列宽**等比**分配余宽（7 列 `[80,180,180,160,100,165,270]` 在 1440 下渲染为 `[85,190,190,169,106,174,285]`、在 1120 下严格等于声明值）。于是 `scroll.x` = 各列宽度之和，由代码推导、页面不再手写（此前手写值会与列宽悄悄漂移，曾出现 `scroll.x = 710 < Σ列宽 725` 这类自相矛盾）。
  - **`ProTable` 接管机制**：`scroll.x` 缺省等于各列宽度之和（含行展开 50 / 行选择 48）；`tableLayout` 固定 `fixed`；列上标 `elastic: true` 即渲染时移除 `width`（该 `width` 的语义变为「出现横向滚动时的宽度」）；开发期对「Σ 超预算 / 弹性列 ≠ 1 / 非弹性列缺 `width`」输出 `console.warn`（`AdminProvider` 在 DEV 下开启，生产零输出）。**恰好一列弹性**，优先级：操作列 → 长文本主列 → 首个可伸缩文本列 → 不设。
  - **档位成为单一事实来源**：新增 `COLUMN_WIDTH`（展开 50 / 选择 48 / 头像 80 / 状态 100 / 开关 100 / 排序 115 / 时间 165·180 / 标签 150 / 标识 120·170 / 短文本 180 / 长文本 340）与 `actionsWidth(...labels)`（操作列按「图标 16 + 间距 4 + 文案 + 内边距 16，项间 8，单元格 32」实算并向上取 10：1 项 100 / 2 项 170 / 3 项 240 / 含四字文案 270 / 4 项 320），页面不再写裸数字。
  - **预算按布局下发**：`AdminPageContent` 下发全宽页可用宽，`AdminSplitPanel` 覆盖为右栏实宽，迷你表与演示页可 `budget={null}` 显式关闭校验。**参考视口取 1600（全宽 1359 / 双栏 1157·1137）**：长文本列有 340 的可读下限，按 1440 计会迫使列宽被压到不可读或为凑预算砍列（实测系统配置需 1150、文件管理需 1275）；按 1600 计这几张表在 1600 及以上均不滚动（1920 / 1600 实测横向溢出 0），代价是 1440 视口下最宽的 5 张表需横向滚动 11~151px——有意的取舍：大屏信息完整度优先。
  - **双通道守门**：开发期告警 + `app/src/routes/admin/_admin/__tests__/column-budget.test.ts` 对 11 个列工厂做 CI 校验（每列定宽、弹性列唯一、合计不超预算，新增页面登记即纳入）；`packages/ui-spa` 补 vitest 配置与 `applyColumnBudget` / `COLUMN_WIDTH` 单测。
  - **页面迁移**：默认把余宽给操作列（管理员 / 客户端用户 / 两个角色 / AI 厂商 / 元事件 / 元属性 / 文件管理 / 资源管理器 / 系统配置 / 字典条目），只有确需展示长文本主列的表让位给它（新闻标题 / 消息标题 / 翻译值 ×2 / 运行日志消息 / 操作日志目标 / 埋点属性）——让位时该列按预算给足、操作列退回实测宽（如新闻标题 240 并吸收至 289、翻译值 240 并吸收至 434）；资源管理器由 `minWidth` + `tableLayout="auto"` 改为定宽 + `ellipsis`（auto 布局按 max-content 计算，多列表会被撑爆）；19 处手写 `scroll.x` 全部删除。顺带按新口径修正列宽：AI 厂商「默认」80→100、配置「值类型」150（`Boolean 布尔开关` 标签实测 113px，90 会溢出）、配置键 300→220 与字典标签 300→240，而内容不可控的列（文件名 / 名称 / 配置值 / 字典值 / 标题 / 属性）统一按长文本档位 **340**（低于此值频繁省略、只能靠 Tooltip 读全文；配置值与字典值实测 97 / 172 → 340）。三档实测（1440 / 1280 / 1120）横向溢出与单元格内容溢出均为 0（窄屏下操作列恰好等于声明宽，固定态按钮不被挤出）。可被衍生项目吸收

- **文件库支持多标签与按标签 / 文件 ID 检索（[infra]）**：`file` 表新增 `tags`（PG 原生 `text[]`），文件库由单标签升级为多标签并可独立按标签筛选。
  - 标签规则集中在一处：`services/file/file.schemas.ts` 的 `normalizeFileTags` 负责去首尾空白 → 丢弃空项 → 去重（保留首次出现顺序）→ 单标签截断（100 字符），schema 归一化后再校验数量上限（20 个）；新增 `updateFileTags` 服务与 `updateFileTagsSFn`（权限 `file:edit`，审计动作 `update_tag`，空数组即清空）。
  - 列表新增「文件 ID」（可复制）与「标签」列（标签用 `Tag` 渲染，超出折叠为 `+N`，Tooltip 列出全部），标签编辑用 antd tags 模式 Select（`tokenSeparators` 支持粘贴逗号 / 分号分隔文本）；图片宽高由「大小」列移入「标签」列，以该列首个青色 `Tag` 展示（大小列只留体积，尺寸与用户标签同格但不混排）；补充 `MIME 类型` / `存储路径`（已含落盘文件名）/ `SHA256`（可复制）/ `过期时间` 列便于排查存储与内容问题；标签编辑弹窗内展示目标文件名（长名省略 + Tooltip 全名），避免在列表中误开错行；工具栏拆出**独立的标签搜索框**（`tag` 参数，与 `keyword` 互不影响），服务层借 `unnest` 展开数组做包含匹配；`keyword` 同时匹配原始文件名与文件 ID（uuid 显式转文本比较）。可被衍生项目吸收

- **`@fsdx/ui-ssr` 补齐 shadcn Carousel（[infra]）**：新增 `Carousel` / `CarouselContent` / `CarouselItem` / `CarouselPrevious` / `CarouselNext` / `useCarousel`（embla 内核，依赖 `embla-carousel-react` + `embla-carousel-autoplay`）；内置 `autoplay` 间隔属性（毫秒，hover 暂停、交互后不停止），左右箭头用内联 SVG（遵循包内不引入图标库的约定），无障碍按语义元素实现（`section[aria-roledescription=carousel]` / `fieldset[aria-roledescription=slide]`）。可被衍生项目吸收

- **字典支持业务字典播种（[infra]）**：新增 `SEED_DICTS` 常量（模板默认为空数组，由业务项目填充）与 `ensureSeedDicts`，仅首次部署时创建字典与初始条目，**结果字典不受保护**，运营可在「字典管理」中自由增删改（与 `PRESET_DICTS` 的只读保护语义相反；需可编辑的初始选项时用播种而非改预置常量）。可被衍生项目吸收

- **认证与鉴权小幅增强（[infra]）**：
  - `adminPermGuard` / `adminPermRouteGuard` 支持权限数组（一次鉴权解析多权限，避免串联多个 guard 重复解析），内部改用既有的 `hasAllAdminPermissions`。
  - `useAdminAuth()` 新增 `hasPermission(permissionDef)`，`AdminUser` 新增 `rolePermissions`（root 用户为 `["**"]`），供列表页按权限置灰操作（服务端 guard 仍是唯一权威）；`getCurrentAdmin` 的角色名与权限码合并为一次查询并过滤已软删除角色（与鉴权路径 `getAdminRolePermissions` 语义对齐，此前会把已删除角色的名称一并下发）。
  - 新增 `#/utils/use-sfn-section` 的 `useSfnSection`（区块级异步加载：挂载后拉取，提供 `loading` / `failed`，任一块失败不影响其余区块，适用于仪表盘这类多区块页面）。可被衍生项目吸收

- **操作日志展示元数据补齐（[infra]）**：`constants/operation-log-meta.ts` 的模块 / 动作颜色与中文名补齐代码实际发出的取值（`set_published`、`update_tag`、`overwrite_image`、`backup_image`、`rename`、`mkdir`、`client-role`、`message`、`ai-provider`），修复操作日志页存在无名称 / 无色标的记录。

- **部署与构建优化（[infra]）**：
  - `deploy/deploy.sh` 改为零停机：先拉新镜像（旧版继续服务）→ `up -d` 仅重建变更容器（失败回退 `down + up`）→ 按部署前镜像 ID 精确清理旧镜像（不用 `docker image prune -f`，避免误清同宿主机其他项目）→ 输出 `/health` 状态面板。
  - `Dockerfile`：pnpm 改为全局安装 v12（与根 `package.json` 的 `packageManager` 大版本一致，`NPM_REGISTRY` 默认对齐 `.npmrc` 镜像源）；依赖安装走 BuildKit `--mount=type=cache` 复用 pnpm store（不进镜像层）；运行阶段安装 `tini` 作 PID 1（信号转发 + 回收僵尸进程）并设 `TZ=Asia/Shanghai` 对齐业务时区。
  - `.gitlab-ci.yml`：`docker:latest` → `docker:27`，构建复用 registry 内嵌缓存（`--cache-from ...:latest --cache-to type=inline`）并单次构建多 tag。可被衍生项目吸收

- **测试共享 select mock 工厂（[infra]）**：新增 `app/src/test-utils/db-mock.ts` 的 `mockSelect(rows)`，返回支持 from/where/innerJoin/leftJoin/groupBy/having/orderBy/limit/offset/$dynamic 且可 await 的查询链，供各 `__tests__` 复用，消除逐处手写链式 mock；`test-writing` skill 补充用法说明。可被衍生项目吸收

- **权限匹配支持逐级分组通配（[infra]）**：`@fsdx/lib/match-permission` 的 `matchPermission` 由仅支持单级 `module:*` 扩展为按冒号逐级前缀通配（`open_api:material:query` 可被 `open_api:*` 或 `open_api:material:*` 命中），单级权限码行为不变；补多级用例。可被衍生项目吸收

- **客户端 SFn 错误处理统一：helper + 分级 + 全局兜底（[infra]）**：客户端对 Server Function 的调用统一经 `#/utils/sfn-error`，消除碎片化错误提示，并保证未捕获的 SFn 错误不漏提示。
  - 新增前端工具 `utils/sfn-error`（归 `src/utils/`，非 shared-service）：UI 无关的提示器注册中心（DI，两端入口分别注入 antd `message.error` / sonner `toast.error`）+ 错误标记 + `callSfn` / `sfnUnwrap`（失败统一提示后抛出 / 返回 `[data, err]` 元组）+ `installSfnErrorFallback`（全局 `unhandledrejection` 兜底，仅提示被打标且未处理的 SFn 错误，含同文案 2 秒去重）。
  - **错误分级 + 可展开详情**：新增 `@fsdx/lib/error-utils` 纯函数 `classifyError`（auth / validation / business / internal）与 `getErrorMessage`，以及元信息读写 `appendSfnErrorMeta` / `parseSfnErrorMeta` / `stripSfnErrorMeta`。服务端 `sf-error-logger` 按分类归一化文案，并在消息末尾追加人类可读后缀 `（类型：…；请求号：…；SFn：方法名）`（三者均人类可读、**所有服务端错误都带请求号**；框架 `ShallowErrorPlugin` 仅序列化 Error 的 `message`，自定义属性无法过界）。客户端 `#/utils/sfn-error` 将错误组装为 `SfnErrorInfo { title, details }`：按类型识别系统错误并统一显示「系统错误，请稍后重试」，业务/校验/鉴权展示归一化原文，传输失败（`TypeError`）提示「网络异常」；`SfnErrorNotice` 单行展示「标题 + 详情按钮」，点击经根级 `SfnErrorDialogHost` 弹窗展示 `requestId` / `sfnName`（请求号可复制，弹窗独立于 toast 生命周期，生产环境不携带原始技术信息）；**SFn 方法名与原始信息仅非生产环境携带与展示，生产环境仅保留请求号，排查按请求号查服务端日志**；路由错误边界展示前剥离后缀。
  - 新增客户端 function 中间件 `middleware/sfn-client-error.ts`（`.client()`，注册于 `start.ts` 的 `functionMiddleware`）；服务端 `sfErrorLogger` 归一化 + 客户端中间件打标 + 全局兜底三层链路，服务端错误日志补齐 `serverFnMeta.name` / `filename`。
  - 全量迁移客户端调用点（routes / components）：事件回调、提交、删除、上传、副作用统一经 helper，删除本地 `message.error` / `toast.error`；有意静默（轮询 / 未读数 / 预取 / 引导加载）统一 `{ silent: true }`（保留 `console.warn` 诊断）；路由 `loader` / `beforeLoad` 保持裸调（错误交 `errorComponent`）。
  - `@fsdx/ui-spa` 移除 `sfn-helpers`；上传基础组件与 `JsonImportButton` 不再重复弹错误提示（错误交由宿主统一 helper）。
  - **两端可运行示例页**：管理端 `/admin/demo/error-handling`（新增 `demo:view` 权限码）、前台 `/demo/error-handling`，演示业务 / 校验 / 系统 / 鉴权 / 静默 / 成功 / 未捕获兜底七类场景。
  - 文档：`AGENTS.md`、`architecture` skill、`server-function` skill、`sfn-checklist` 明确「归属决策阶梯」（前端工具归 `src/utils/`，shared-services 只放 app 级服务单例 / 系统级共享域）+「客户端调用 SFn 必须经统一 helper」硬规则 + 错误分级与诊断说明。可被衍生项目吸收

- **i18n AI 翻译重构 + 批量流式翻译（[infra]）**：AI 翻译三层分离落地，并新增单实体/全量批量翻译 + SSE 流式。
  - **三层分离**：AI 翻译服务逻辑下沉 `shared-services/i18n/i18n.ai.server.ts`（prompt 构建、错误分类、组批、流式执行），入参 schema 收敛 `i18n.ai.schemas.ts`（`aiTranslateFieldSchema` / `aiBatchTranslateReqSchema`），共享类型收敛客户端安全的 `i18n.ai.types.ts`（服务端与客户端 SSE 消费共用，避免服务端类型进客户端 bundle）；`i18n.functions.ts` 的 `aiTranslateFieldSFn` 精简为校验 + 调 `translateWithAi`，入参由中文语言标签改为 locale 码。可被衍生项目吸收
  - **修复 `$` 替换注入 Bug**：`buildTranslationPrompt` / `buildBatchPrompt` 改用函数 replacer，规避源文本含 `$&` / `$'` / `` $` `` 时污染 prompt（`String.replace` 字符串替换会把 `$` 当特殊模式）。
  - **语言名集中**：`LOCALE_LABELS` / `getLocaleLabel()` 上移 `i18n.types`（单字段/批量翻译、抽屉展示共用，扩展语言只改一处）。
  - **提示词 fail-fast**：`ai_translation_prompt` / 新增 `ai_translation_batch_prompt` 系统配置为空时直接报错，不设内置兜底。
  - **批量翻译能力（抽屉单实体 + SFn 流式）**：`FieldTranslationDrawer` 的「AI 批量翻译」以 **Server Function** 实现，handler 返回 `Response`（TanStack Start 置 `x-tss-raw` 透传，客户端直接拿到流式响应）——统一 `aiBatchTranslateSFn`（`shared-services/i18n`，客户端把要翻译的 `records`（id+源字段值）与字段声明传入，`writeBack=false` 仅回填编辑器）；按 `batchSize`（默认 10）把多实体打包为一个 JSON 一次 AI 调用，逐批 `streamAiChat`（`@tanstack/ai` 流式）生成，转发 `text-delta`（实时原文）+ 批进度，批末 `extractJsonFromText` 解析（**纯文本 JSON 提取，不依赖厂商 `response_format`，OpenAI 兼容通用**），`writeBack=true` 时可经 `upsertContentTranslations` 落库，整批失败收集后继续。**未做全表批量翻译**——取数由前端提供（客户端拥有数据），不耦合 `services`。
  - **服务层新能力**：`i18n.content.server` 新增 `getExistingTranslations`（按 entity+locale 分组查已存在字段，供 fill/correct 判定）与 `upsertContentTranslations`（批量原子 `onConflictDoUpdate` 写回）。
  - **前端**：`FieldTranslationDrawer` 新增「AI 批量翻译」（补齐/校正模式 + 流式预览 + 保存全部）；新增客户端 SSE 消费工具 `utils/sse-client.ts`（读取 SFn 流式返回的 `Response`）。
  - 测试：新增 `i18n.ai.test.ts`（prompt 构建含 `$` 注入防御、`extractJsonFromText`、`buildBatchTasks` 双模式、`runBatchTasks` 流式与失败收集、`translateWithAi`）；`i18n.test.ts` 补 `getExistingTranslations` / `upsertContentTranslations`。可被衍生项目吸收

- **富文本编辑器迁移至 @easyx/editor（[infra]）**：`@fsdx/ui-spa/editor` 的 `RichEditor` 由 WangEditor v5（`@wangeditor/editor` + `@wangeditor/editor-for-react`）替换为 Tiptap 内核、零框架依赖的 `@easyx/editor`（命令式 `createEditor(container, options)`，样式内联无需引入 CSS）——重写 base 组件为 React 命令式包装（生命周期管理、受控 `value/onChange` 同步、`data-theme` 变化主题跟随、卸载销毁），并装配媒体能力：图片/视频/音频/附件上传（`uploadImage` 保留回调兼容，其余经 `media` 注入，宿主返回 URL 内部映射为媒体项）+ 媒体库列表（`getList` 按类型前缀筛选，供编辑器「媒体库」选择 Tab）；配套调整 `app` 与 `ui-spa` 依赖（移除 wangeditor、新增 `@easyx/editor`），在 `admin.global.css` 以 `--easyx-editor-*` 变量接入项目主色（`--s-primary`）并统一直角风格（圆角归零），app 业务壳将上传/媒体库对接项目文件管理（`uploadFileSFn` / `getFileListSFn`）。`AiRichEditor`（AI 代码工作台）不属传统富文本，保持 Monaco 不变。

- **聚合代码审查命令至 `/code-review`（[infra]）**：原 `/check-architecture` 与代码一致性审查合并为单一入口 `.agents/commands/code-review.md`——默认全量扫描整个项目（`app/` + `packages/`），不做 diff 限定；按 10 维度（分层/路由/SFn/组件/类型与 DB/安全/错误处理/测试/命名与一致性/注释规范）输出严重度分级报告，并沉淀「一致性/Style Guide」（命名/分层/状态/错误处理/样式/注释与文档），目标让全仓库像一个人写的；`--diff` 需显式传参。删除 `.agents/commands/check-architecture.md`，并把 `AGENTS.md` 命令表、`.agents/guide.md`、`docs/documentation-architecture.md` 中的 `/check-architecture` 引用统一改为 `/code-review`（CHANGELOG 历史记录保留原词）。

- **代码审查整改：测试基线修复（[infra]）**：`@fsdx/ui-ssr` Vitest 配置补 `environment: "jsdom"` 并新增 `src/test-setup.ts`（内存版 `localStorage`/`sessionStorage`/`matchMedia` 豁免），修复 Node 22+ WebStorage 全局变量遮蔽 jsdom `window.localStorage` 导致 16 条主题测试全挂的问题；`services/dashboard` 的 `getStats` 测试从路由旁 `_admin/__tests__/stats.test.ts` 迁至模块同目录 `services/dashboard/__tests__/dashboard.test.ts`，满足「测试与被测模块同目录」约定。

- **模板去业务化：清理客户端权限示例泄漏（[infra]）**：`src/permissions/client-permissions.ts` 的「业务模块权限码预留位（例）」示例仍含下游业务域专属名词（`bam:view` / 「经分会」），属 `packages/lib` 与 `bom-easy` 回灌净化的遗留；改为与模板 `demo` 基建模块一致的中性抽象示例（`demo:view` / 「示例」）。可被衍生项目吸收

- **i18n 模块结构与写路径优化（[infra]）**：
  - 依赖收敛：内容翻译模块按 `entityType === "system_config"` 直接依赖 config 服务刷新配置翻译缓存（架构上可接受，不引入额外抽象）；并修复「导入 system_config 翻译后配置翻译缓存未同步」的隐患（导入后对受影响语言刷新配置翻译缓存）。
  - 结构收敛：`TranslationImportResult` 上移至 `i18n.types` 作为 UI/Content 共用契约（消除 `i18n.content-io` 反向依赖 `i18n.ui.server`）；`i18n.server` barrel 由三层 re-export 收敛为直接引 ui/content/io；`localeSchema` 收敛为单一来源供各层复用。
  - 写路径优化：`upsertUITranslation` / `upsertContentTranslation` 新建路径改为原子 `onConflictDoUpdate`，消除并发 select-then-write 唯一约束竞态；UI/Content 导入改为「单次预查询统计新增/更新 + 批量 `onConflictDoUpdate`」消除逐条 select，并按唯一键去重、拷贝数据避免污染入参。
  - 读取路径优化：`getUITranslations` 对默认语言（zh）短路返回空资源免查库；`refreshUITranslationCache` 改为仅失效缓存 key、由下一次读取懒加载重建。
  - 插值前缀由自定义单大括号 `{` 恢复为 i18next 默认 `{{}}`（种子与调用点同步更新），避免含 `{ }` 的文案被误判为插值。可被衍生项目吸收

- **外部调用可观测与审计解耦（[infra]）**：外部系统调用移出 `operation_log`（审计表只留用户操作，只追加），改走「pino 结构化日志 + Prometheus 指标」，并补齐埋点/审计缺口。
  - 新增 `shared-services/external-observability` 的 `logExternalRequest()`（成功 `debug` / 失败 `warn`，携带 requestId 与操作者），`operation-log` 删除外部调用专用 `BatchWriter`；metrics 新增 `external_calls_total`（system/outcome）与 `external_call_duration_seconds`（system）。可被衍生项目吸收
  - `logger.mixin` 由仅注入 `requestId` 扩展为 `requestId` + 操作者身份（`operatorId` / `operatorName` / `operatorType`），每条日志可归属到具体用户。可被衍生项目吸收
  - `track.server` 新增 `trackServerEvent` 服务端可信埋点入口（跳过匿名 per-session 频控，其余校验一致）。可被衍生项目吸收
  - 补齐缺口：`clientRegister` 注册成功补 Register 服务端埋点 + 注册审计；管理员忘记密码重置补审计（`reset_password`）。

- **lib 边界守门与归属判据收敛（[infra]）**：`@fsdx/lib` 的准入判据由「纯函数/类」收敛为「**可原样移植到另一个 TanStack Start 项目而无需改动**」，并新增机械守门测试 `packages/lib/src/__tests__/lib-boundary.test.ts`——扫描 lib 源码，命中读 env（`process.env` / `import.meta.env`）、logger 耦合、框架（React / TanStack Start）或 UI 包依赖、`#/*` 反向引用、app 私有协议或权限码耦合（`SfnError*` / `AdminAuthError` / `ADMIN_PERMISSIONS`）即失败（随 `pnpm test` 执行，注释中的同名词不误报）。
  - `src/utils/` 由「app 前端工具」重定位为「**app 同构工具层**（client / server 皆可引用，判据=是否耦合 app 内部约定）」；`AGENTS.md`「包边界约定 / 归属决策」、`architecture` skill 的归属表与违规自查、`code-review` 命令的 ① 分层合规（新增「lib 准入复核」）同步该判据与「服务端专属能力不下放 lib」规则；文档中的「客户端拒收清单」改为指向 `vite.config.ts` 的 `importProtection.client.specifiers`，不再复制包名清单。
  - 守门覆盖 `.tsx` 与动态 `import()` 两种引入形式；注释剥离按引号感知扫描，不误删字符串/模板字面量中的 `//`、`/*`。客户端 import-protection 拒收清单加入 `opentype.js`——captcha 引擎依赖 `opentype.js` + 顶层 `Buffer`，仅服务端可用，误引入客户端即构建失败而非运行时崩页。
  - 代码体积强制阈值 文件/类 400 → **600** 行，取消原 300 行预警档（函数级 40/60 不变）。可被衍生项目吸收

- **客户端 import-protection 拒收 `node:crypto`（[infra]）**：`src/middleware/request-id.ts` 经 `start.ts` 同时进入客户端模块图，该模块中任何对 node 内置模块的**可见引用**都会被 Vite 在浏览器侧替换为「一访问即抛错」的空壳——实测表现为管理端整站白屏（dev 与生产构建同样受影响，`pnpm build` 也不会失败，仅 e2e 才能发现）。将 `node:crypto` 加入 `importProtection.client.specifiers` 后该类误引在构建期即失败（已做失效性验证：`randomUUID` 改回 `node:crypto` → `pnpm build` 报 `Denied by specifier pattern: node:crypto`）。可被衍生项目吸收

- **依赖声明归位与 lint 覆盖补齐（[infra]）**：应用运行期依赖此前只声明在根 `package.json`，`@fsdx/web` 靠 Node 向上查找偶然生效——隔离安装、改 node-linker 或拆包时 app 直接不可构建。现按包归属声明：`@fsdx/web` 补 `react` / `react-dom` / `i18next` / `dayjs`，`@fsdx/lib` 补 `dayjs`（`date-format` 实际依赖），`@fsdx/ui-spa` / `@fsdx/ui-ssr` 补 `react` / `react-dom` peerDependency（宿主提供单实例），根 `package.json` 不再持有运行期依赖。
  - **跨包依赖版本收敛到 pnpm catalog**：`react` / `react-dom` / `antd` / `dayjs` / `i18next` / `@ant-design/icons` / `@tanstack/react-router` / `monaco-editor` / `@easyx/editor` 的版本统一声明在 `pnpm-workspace.yaml` 的 `catalog`，各包（含 `peerDependencies`）改以 `"catalog:"` 引用，消除同一依赖多处声明后版本漂移的空间；版本值与解析结果均未变化，store 中仍只有单一副本（realpath 相同，构建期不产生重复实例）。**Biome 的框架检测解析不了 `catalog:` 版本号**，`react` 改由 catalog 声明后 React 规则域会静默关闭（表现为 React 规则不再触发、既有 `biome-ignore` 反报未使用），故在 `biome.json` 的 `linter.domains.react` 显式声明 `recommended` 把覆盖补回；规则写入 `AGENTS.md`「包边界约定」。可被衍生项目吸收
  - `biome.json` 的 `includes` 补 `**/server.ts` / `**/vitest.config.ts` / `**/drizzle.config.ts` / `**/playwright.config.ts`（此前这些文件不在 lint/format 范围），并修正由此暴露的问题：两个配置文件格式化、`FileImageEditor` 的「切换文件即重置」effect 补真实依赖（`[file]`，关闭态短路）、`useThemeMode` 的主题重放 effect 补豁免说明（快照值仅作触发源）。可被衍生项目吸收

- **注释规范改为按位置分档：函数体从严、TS 类型从宽（[infra]）**：原规则「文件级注释必须存在」「类型和方法需要添加注释」是硬指标，可机械满足，实际执行中压过了同章节「显而易见的代码无需注释」的判断，注释退化为规定动作——540/545 个文件无条件挂文件头、把标识符名译成中文当成注释。改为按**注释所处位置**分档，而非一刀切：
  - **函数体 / 逻辑注释从严**：只写代码无法表达的信息（为什么这么写、边界、副作用），**严禁复述代码本身**。
  - **TS 类型（`interface` / `type` / Props）字段注释从宽**：逐字段写注释、与字段名同义、略显冗余都**可以接受**，不必纠结「算不算复述」——类型是 IDE 悬浮与新人阅读的第一落点，冗余好过缺失；要求仅是内容为业务口径而非错误含义。
  - **文件级注释**概述职责、位于第一行、不复述文件名；职责与路径同名的文件可不加。**禁止 `// ═══ 分区标题 ═══` 类横幅**，分段靠空行与声明本身。
  - `AGENTS.md`「语言规范」按分档重写，`.agents/commands/code-review.md` 的「⑩ 注释规范」与「一致性 · Style Guide · 注释与文档」同步更新：把「函数体复述代码」「空白横幅」列为明确违规，同时**显式声明 TS 类型字段注释与存量文件头注释不判违规**，避免审查时只按注释条数计分或反向过度清理。可被衍生项目吸收

- **测试环境固定 `NODE_ENV=test`（[infra]）**：app / lib / ui-ssr / ui-spa 四个包的 `vitest.config.ts` 在 `test.env` 固定 `NODE_ENV=test`，避免测试因宿主 shell 残留的环境变量误走开发 / 生产配置分支（如 Cookie `Secure` 判定、日志级别默认值）。放配置而非脚本前缀：`NODE_ENV=test vitest run` 在 Windows cmd 下直接失败，且 vitest 仅在 `NODE_ENV` 未设置时才默认 `test`，配置注入才是确定的覆盖点。可被衍生项目吸收

- **埋点分类落地：`Click` / `Interact` + 常量单一来源（[infra]）**：此前每个新交互要么新造事件（分析口径碎片化、事件表按页面数量膨胀），要么塞进 `FormSubmit`（语义错）。按「少量事件 + 属性分发」收敛：可被衍生项目吸收
  - 新增 `services/track/track.constants.ts`（零依赖、两端可引）：`TRACK_EVENTS` / `TRACK_PROPERTIES` / `TRACK_TARGETS` / `TRACK_SOURCES`，页面与服务端不再手写事件名与属性键
  - 新增 `services/track/track.taxonomy.ts`：`trackClick({ target, source, label? })` 与 `trackInteract({ target, source, result, label? })`；分类原则（不改变状态的点击 → `Click` 靠 `target` 分发、改变状态的互动 → `Interact` 必带 `result`、需要独立统计口径才单独成事件、服务端上报不走这两个入口）写入 `docs/event-tracking.md`
  - 预置新增两个元事件（`Click` / `Interact`）与四个元属性（`target` / `source` / `label` / `result`）；已有部署由 `ensurePresetEvents` / `ensurePresetProperties` 在启动时自动补插，无需手工登记
  - 样板接入（`TRACK_TARGETS` 只登记已接入的值，避免躺在常量表里让人误以为埋了）：前台 Header 的导航链接、登录入口、消息中心、语言切换、移动菜单开合，与 Footer 导航链接均改走 `trackClick`（`source` 区分 header / mobileMenu / footer，`label` 取导航项名称）；消息中心的「标记已读」「全部已读」走 `trackInteract`（`result` 记成功与失败，是 `Interact` 的首个真实承接点）；`Login` / `FormSubmit` / `Logout` 因需独立口径仍单独成事件
  - `AGENTS.md` 与 `docs/event-tracking.md` 同步分类原则与文件索引，并把「预置 5 元事件 + 11 元属性」这类硬编码数量改为指向代码

- **埋点分类守门（[infra]）**：未在预置元事件中登记的事件名、未在元属性中登记的属性键，都会被服务端**丢弃整条事件**，写错一个字母不报错、只能上线后从数据里看不见才知道。新增 `__tests__/track-guard.test.ts` 扫描 `app/src` 全部上报点（`track("…", {…})` 的实参与 `trackServerEvent({ …, properties: {…} })` 的 properties 段，括号配对 + 取第 0 层键名，不被嵌套对象与字符串干扰），断言事件名 ⊆ `PRESET_EVENTS`、属性键 ⊆ `PRESET_PROPERTIES` 并指出首次出现的文件，同时校验清单内无重复（两个清单因此对外导出）、`TRACK_EVENTS`/`TRACK_PROPERTIES` 常量表与预置清单一致、`TRACK_TARGETS`/`TRACK_SOURCES` 取值唯一且为 snake_case。局限已写入文档：只能覆盖字面量。已验证：客户端与服务端各埋一个未登记键即测试失败并定位到具体文件与键名。可被衍生项目吸收

- **用户标识列可读化：`UserRefCell` + 批量解析（[infra]）**：埋点事件、审计记录等只读数据只存 `client_user.id`，管理端直接展示裸 uuid（埋点查询页「用户 ID」列宽 200 全是 uuid）。新增 `services/client-user/client-user.server.ts` 的 `getClientUserBriefs(ids, { revealContact })`（批量解析、不按 `deleted_at` 过滤，已注销用户仍显示用户名）与共享 SFn `getClientUserBriefsSFn`；新增 `components/admin/UserRefCell.tsx`（用户名 + 悬停资料：邮箱 / 状态字典标签 / 注册时间 / 最近登录 / 可复制完整 ID；解析不到时回退短 id）与 `utils/use-client-user-briefs.ts`（依赖拼接串而非数组引用，带请求序号丢弃过期响应）。埋点查询页已接入。**权限分级**：SFn 只要求登录，无 `CLIENT_VIEW` 时返回空对象→单元格回退短 id，不报 403 也不弹权限提示（查看日志不等于有权看用户资料）。可被衍生项目吸收

- **Biome 开启 `test` 域（[infra]）**：`linter.domains` 补 `test: "recommended"`。此前测试域规则在本项目**从未生效**——Biome 按「项目是否声明 vitest」判定域，而 `vitest` 只在根 `package.json`，`app/` 目录检测不到，`it.only` / `it.skip` 这类漏检能静默进提交（实测在 `app/src` 放 `it.only` 零诊断）。开启后暴露 1 处重复用例标题（`news.test.ts` 两个 `setNewsPublished` describe），已改名收敛。可被衍生项目吸收

- **数据库连接固定会话 `DateStyle=ISO`（[infra]）**：drizzle 1.0.0-rc.6 起要求会话 DateStyle 为 ISO，非 ISO 下时态值直接抛错。`db/index.ts` 的 `Pool` 经启动参数固定 `-c DateStyle=ISO`，不再依赖库 / 角色默认值。**不能写成 `ISO, MDY`**：libpq 按空格切分 `options`，会被截成非法值 `ISO,`，导致连接后所有查询失败（实测踩中）。可被衍生项目吸收

- **Nitro 显式关闭依赖按需安装（[infra]）**：nitro rc 新增 `deps.install`（默认 `true`，`CI=true` 下默认 `false`）。本项目 `Dockerfile` 带 `CI=true`、本地 `pnpm build` 不带，同一构建在两处口径不同——本地自动装包可能掩盖镜像里缺的依赖。`nitro()` 现显式声明 `deps: { install: false }`，缺包即构建失败并给出安装命令。可被衍生项目吸收

- **邮件渠道补发送超时与永久失败归因（[infra]）**：nodemailer 10.5 起 `sendMail` 支持 `signal`、10.2 起 SMTP 错误带 `permanent`（RFC 5321 的 5yz）。邮件适配器此前没有超时（同目录 http / robot 适配器均有），SMTP 卡住会拖住整个投递批次——现补 `AbortSignal.timeout(10s)` 与 HTTP 渠道口径一致；`permanent` 优先判终态（认证错 → `auth`、其余 → `config`），避免对「收件人不存在 / 被策略拒收」做无意义重试；投递记录改记 `serverMessageId`（服务商侧可查）并回退 `messageId`。另获得 10.6.3 的修复：长期复用 transporter 时此前存在「一封邮件的附件泄漏到其后每一封」的隐患。可被衍生项目吸收

### Refactor

- **两类用户列表整表重做：全列可见 + 排序 + 页头筛选（[infra]）**：客户端用户与管理员两张表按同一口径补齐排序与筛选，并把此前藏在行展开里的字段摊到主表。
  - **客户端用户：全列摊平（取消行展开）**：该表由「6 列 + 行展开」改为 12 列，邮箱 / 组织 / 角色 / 邮箱验证四项由行展开面板提到主表列，`renderClientUserDetail` 与其 `DetailGrid` 一并删除；展开面板里的「全部部门」不再上列（`DeptCell` 悬停已列出全部部门名，作为列是重复的）。e2e 断言由「展开后断言邮箱」改为行内断言。
  - **新增时间列**：两张表均补创建时间、更新时间（`dateTimeMinute`）。
  - **排序（服务端白名单统一为 6 个字段）**：用户名 / 邮箱 / 状态 / 最后登录 / 创建时间 / 更新时间。客户端用户的组织与部门由关联表推导、管理员的角色是 jsonb 数组展示，均不支持排序。
  - **页头筛选（与关键词搜索并排，均为新增服务端查询条件）**：账号状态（`DictSelect` 取 `user_status` 字典，不硬编码文案）、角色（多选，按 `client_role_ids` / `admin_role_ids` 的 jsonb 包含「命中任一」语义）；客户端用户另有邮箱验证（管理员表无该字段）。客户端用户的组织与部门不设筛选，由左栏架构树承担。
  - **账号状态枚举收敛**：上移 `validators/common.schemas.ts` 的 `USER_STATUSES` / `userStatusSchema` / `UserStatus`（两类用户的列表筛选与创建 / 更新共用同一来源）。
  - **列宽例外（新增机制）**：两张表全列合计分别为 1915（客户端用户，超双栏实宽 1137）与 1455（管理员，超全宽 1439），按「宁可窄屏滚动，也不牺牲大屏信息完整度」显式允许横向滚动——页面传 `budget={null}` 关闭列宽校验，实算宽改由 `column-budget.test.ts` 的 `registeredWidth` 登记守门（AGENTS「列宽预算」、admin-design skill / 清单 / `docs/admin-design.md` 同步记明）。可被衍生项目吸收

- **审查整改：收敛重复实现与失真文案（[infra]）**：把本轮改动暴露出的同源重复与失真文案一并收敛。
  - **drizzle SQL 文本断言单一来源**：`extractSqlText` 提到 `test-utils/sql-text.ts`，收敛原有 4 份本地副本（`file` / `query-utils` / `get-current-admin` / `get-current-client` 测试）；顺带修掉旧实现会把列所在整张表的列名都走进文本的问题（drizzle 列对象带 `table` 反向引用，「不含某列」的负向断言因此恒失效）。
  - **jsonb 包含判据单一来源**：新增 `query-utils.server.ts` 的 `jsonbArrayContains` / `matchAnyJsonbArrayValue`，收敛 4 处 `@>` 写法与 3 处「空数组即不过滤」判断。
  - **发布开关 schema 去重**：`news.schemas.ts` 的 `publishNewsSchema` 改为复用通用 `togglePublishedSchema`（与既有 `newsSortUpdateSchema` 同法）。
  - **角色单元格统一**：新增 `components/admin/RoleCell`，两页「角色」列由「一页拼接文本、一页标签数组」统一为标签渲染（root 保留红色「超级管理员」）。
  - **`DictSelect` 支持泛型取值域**：页头筛选的 `value` / `onChange` 不再落 `any`，取值域取自 `UserStatus`。
  - **文案与注释失真修正**：`client-role.server.ts` 的「清掉表单权限行 / 清理表单权限残留」属业务线遗留（基座无「表单权限」概念），改为「经 `onRoleDeleted` 通知宿主清理派生数据」；`client-user.server.ts` 两处孤立注释归位到对应函数。
  - **页面筛选提交语义统一**：两页筛选控件一律只提交自身（`list.applyFilters` 为合并语义），不再因改筛选而连带提交搜索框里未提交的草稿。

- **客户端用户列表整表重做：全列摊平 + 排序 + 列头筛选（[infra]）**：该表由「6 列 + 行展开」改为 12 列一屏可见，并把排序与筛选补成与其它列表页同口径。
  - **全列摊平（取消行展开）**：邮箱 / 组织 / 角色 / 邮箱验证四项由行展开面板提到主表列，`renderClientUserDetail` 与其 `DetailGrid` 一并删除；展开面板里的「全部部门」不再上列（`DeptCell` 悬停已列出全部部门名，作为列是重复的）。
  - **新增列**：创建时间、更新时间（`dateTimeMinute`）。
  - **排序（扩服务端白名单到 6 个字段）**：用户名 / 邮箱 / 状态 / 最后登录 / 创建时间 / 更新时间；组织与部门由关联表推导，需 join 排序故不支持。
  - **页头筛选（三项，均为新增服务端查询条件）**：账号状态（`DictSelect` 取 `user_status` 字典，不硬编码文案）、邮箱验证（已验证 / 未验证）、角色（多选，按 `client_user.client_role_ids` 的 jsonb 包含「命中任一」语义）——与关键词搜索并排放在页头筛选段；组织与部门不设筛选，由左栏架构树承担。账号状态枚举收敛为 `client-user.schemas.ts` 的 `CLIENT_USER_STATUSES`（页头筛选与创建 / 更新共用同一来源）。
  - **列宽例外**：全列合计 1915 超双栏右栏实宽 1137，按「宁可窄屏滚动，也不牺牲大屏信息完整度」显式允许横向滚动——页面传 `budget={null}` 关闭列宽校验，实算宽改由 `column-budget.test.ts` 的 `registeredWidth` 登记守门（**新增例外机制**，AGENTS「列宽预算」、admin-design skill / 清单 / `docs/admin-design.md` 同步记明）。
  - e2e 断言由「展开后断言邮箱」改为行内断言。可被衍生项目吸收

- **基座与业务分层（[infra]）**：基座不再承载任何具体业务域（代码、包、表、权限码）；业务模块由衍生项目在业务分支实现，基座只暴露扩展点（启动步骤 / 任务组 / 客户端认证域变更钩子）。该分层由新增的 `base-purity.test.ts` 机械守门（随 `pnpm test` 执行，出现业务包名、服务路径或权限码前缀即失败）。可被衍生项目吸收

- **SFn 归位客户端层，服务端转为零框架依赖（[infra]）**：13 个 `*.functions.ts` 迁出服务端目录——12 个跨页面共享的进 `src/client/sfns/`，1 个页面专属的（file-explorer）就近 `-mods/`。SFn 属表现层契约而非领域逻辑，归位后服务端目录不再 import `@tanstack/react-start`，可脱离框架测试、可被定时任务与 CLI 直接调用。可被衍生项目吸收
  - **消除伪环**：原 `message ↔ notify` 循环中，`message.functions → notify.server` 这条边是「SFn 入口与服务逻辑混住同一目录」造成的假依赖；SFn 归位后依赖图变为严格单向 `view → (SFn) → 服务端`。
  - **客户端埋点 SDK 迁出**：`track.ts` / `track.taxonomy.ts` / `track.constants.ts` 及对应 2 个测试迁入 `src/client/track/`（它们用 `sessionStorage` / `window`，属客户端运行时；服务端校验链与元数据留在 `src/services/track/`）。
  - **契约下沉**（把被客户端层消费的共享物从服务端目录移出，是隔离规则可零违规开启的前提）：`i18n.types` / `i18n.config` / `i18n.ui.schemas` / `i18n.content.schemas` → `src/i18n/`；`track.types` → `src/types/track.ts`；推送模板占位符解析（`extractVariables` / `renderTemplate` / `findUnusedVariables`）→ `src/push/push-template.ts`（退避计算与端点接收人标识留在 `src/services/push/push-render.ts`）；`FILE_TAG_MAX_LENGTH` / `FILE_TAG_MAX_COUNT` → `src/constants/file.ts`。

- **文件管理页操作列全平铺，裁「文件 ID」列腾宽（[infra]）**：操作列不再把低频动作折进 `TableOperate.More`，下载 / 标签 / 预览 / 编辑图片 / 删除 5 项直接平铺（预览仅图片类文件、编辑图片仅可处理格式出现），列宽按**最大项数**实算（`actionsWidth(...)` → 420，列宽必须覆盖图片类文件，否则按钮会溢出到相邻列）。
  - **代价与补偿**：5 项超出「操作项 ≤4」的默认约定，宽度取自裁掉的「文件 ID」列——检索能力不受影响（`keyword` 仍同时匹配文件名与文件 ID），ID 移入行展开面板的 `DetailGrid` 并保留一键复制。列宽合计 1305 + 展开列 50 = 1355 ≤ 预算 1359，参考视口下无横向滚动。
  - **规范同步**：`AGENTS.md`「表格操作列」与 [admin-design skill](.agents/skills/admin-design/SKILL.md) §3.4 补「确需 5 项全平铺时**先裁掉低价值列**腾宽，不得压缩其它列凑数」，验收清单对应项一并更新。可被衍生项目吸收

- **依赖包破坏性升级适配：AI 富文本工作台与图片处理套件（[infra]）**：`@easyx/ai-rich-editor` 0.1 → 2.0、`@easyx/image-toolkit` 0.1 → 1.0，两处接入面按新版 API 同步改造。
  - **`/api/ai-chat` 由 AG-UI 协议改为 OpenAI 兼容端点**：新版编辑器把宿主接入面收敛为「已鉴权的 OpenAI Chat Completions 端点 URL 或自定义适配器函数」，旧版 `endpointUrl` + `requestMeta`（TanStack AI `useChat` / AG-UI SSE）不再适用。端点改为 `{ messages, stream }` 入参、原样透传厂商 SSE（逐块 `data:` + `data: [DONE]` 终止哨兵），推理内容 / `finish_reason` / `usage` 保持厂商原始形态；厂商选择经 `?providerId=` 查询串透传（OpenAI 协议体不携带该信息）。新增 `shared-services/ai/ai.proxy.server.ts`（请求体 zod 校验 + SSE 编码 + 错误体归一化），`ai.provider.ts` 抽出 `buildOpenAiClient` 并将原始 client 纳入 provider 缓存，新增 `getAiRawClient` 复用同一份缓存；鉴权（`AI_CHAT` 权限）与操作审计链路不变。
  - **演示页接入面替换**：`endpointUrl`/`requestMeta` → `chat`（厂商经查询串拼入 URL），`config.notify` → 顶层 `onNotify` 并补 `onError` 诊断回调；`ClientOnly` + 动态 `import()` 隔离约定不变。
  - **图片编辑器改为「宿主弹窗 + 包内内容区」**：1.0 收窄公开导出（`ImageEditorModal`、对比滑块、裁切台等内部组件不再导出），`FileImageEditor` 改用 antd `Modal` 承载 `<ImageEditor onResultChange>`，宿主持有处理状态并实现「另存为新文件（默认主按钮）/ 覆盖原图（带不可恢复风险提示）」，底部展示处理前后体积；`ImageProcessResult` 类型与根入口纯逻辑 API 未变，服务端嗅探 / 列定义 / 上传覆盖链路零改动。可被衍生项目吸收

- **AI 富文本工作台与图片处理套件抽离为独立 npm 包（[infra]）**：原仓库内 `packages/ai-rich-editor`、`packages/image` 改由独立仓库维护并发布为 `@easyx/ai-rich-editor` / `@easyx/image-toolkit`，本仓库删除这两个包、改为 npm 依赖（`^0.1.0`），后续包内演进经版本升级即可获得，基座不再背负两个重客户端包的构建与测试成本。
  - **接入面变化**：`@fsdx/image` → `@easyx/image-toolkit`（子路径 `./admin` → `./ui`）、`@fsdx/ai-rich-editor` → `@easyx/ai-rich-editor`；根入口纯逻辑导出、`ImageEditorModal` / `AiRichEditor` props 与既有调用方代码保持一致，仅需替换包名与子路径。
  - **样式与依赖自包含**：两个包均以包内 SCSS + CSS 变量内联样式、UI 自研（除 React 外不依赖 UI 库），宿主 `admin.global.css` / `ssr.global.css` 移除对应 `@source`，`antd` / `@ant-design/icons` / `@ant-design/x` / `@ant-design/x-markdown` / `react-easy-crop` 等包内依赖随之从 lockfile 消失（-91 个包）。
  - **打包约束写入 AGENTS**：`@easyx/image-toolkit` 的 Worker / wasm 以 `new Worker(new URL(...))` 静态引用，宿主需 `optimizeDeps.exclude` 否则预打包丢失资源；`@easyx/ai-rich-editor` 内含 monaco（模块顶层访问 `window`），宿主页面必须 `ClientOnly` + 动态 `import()` 引入，否则服务端加载即崩（demo 页已按此改造）。
  - **回归检查点**：`pnpm build` 后 `.output/server` 内不得出现 `.wasm`、客户端 `assets/` 需产出 worker 与 `magick.wasm`（本次已实测生产构建 + 真实浏览器：图片编辑走通引擎、Monaco 懒加载可用）。
  - 删除本地包后 `packages/*` 仅保留 `lib` / `ui-ssr` / `ui-spa`，`Dockerfile` 对应 `COPY packages/*/package.json` 行同步移除；pnpm 供应链策略自动把两个新包写入 `pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude`。可被衍生项目吸收

- **字节格式化统一到 `@fsdx/lib/format-bytes`（[infra]）**：原先散落 3 处各自实现的 `formatSize`（管理端文件管理、资源管理器、`ui-spa` 文件库选择弹窗）能力与精度不一致（仅到 MB、GB 精度各自为政），统一收敛为 `@fsdx/lib/format-bytes` 的 `formatBytes`（B → TB 全阶梯，B 级不带小数，非法入参返回 `0 B`）并补齐单测；`ui-spa/upload` 的 `formatSize` 保留为 `formatBytes` 别名并标注 `@deprecated`，兼容既有引用与文档化 API。可被衍生项目吸收

- **全量代码审查整改：命名一致性收敛（[infra]）**：
  - `-mods/` 逻辑文件 camelCase → kebab：`dictUtils.ts → dict.utils.ts`、`fileExplorerUtils.ts → file-explorer.utils.ts`（含对应测试与引用更新）
  - 裸 `interface Props` → `XxxProps`：`FieldTranslationDrawerProps` / `RichEditorProps` / `AiProviderFormProps`（后两者共用）
  - 布尔 prop 统一 `is/has/should` 前缀：`recipientSearching → isSearching`、`valueDisabled → isValueDisabled`、`advancedExpanded → isAdvancedExpanded`、`slugDisabled → isSlugDisabled`
- **超限文件按职责拆分（[infra]）**：`config.server.ts` 预置配置抽至 `config.presets.ts`；`news.server.ts` slug 逻辑抽至 `news.slug.ts`；`i18n.content.server.ts` 导入导出抽至 `i18n.content-io.ts`；`ai-providers/-mods/AiProviderFormModal.tsx` 表单数据模型抽至 `ai-provider-form.model.ts`；`ui-spa/upload/FileUpload.tsx` 纯工具抽至 `file-upload.utils.ts`，各文件压回 400 行阈值内。
- **圆角归零与语义令牌化（[infra]）**：圆角沿用已有的主题层归零约定（`--radius-*` 均为 0，`rounded-*` 类名保留、运行时归零，仅 `rounded-full` 保留圆形），未改动类名；`ErrorFallback`、管理端仪表盘统计色、`files` 成功色、`newsColumns` 占位色改走语义令牌（`var(--s-*)`）；邮件模板内联色值注明「客户端不解析令牌」豁免。
- **i18n 实体翻译去业务耦合：统一通用入口（[infra]）**：`shared-services/i18n` 新增通用 `translateRecord` / `translateRecords`（按 entityType + locale 查询 `content_translation` 并合并，默认语言/空数组短路，批量一次查询避免 N+1），业务侧无需声明可翻译字段且不再自写包装器——`news.server.ts` 删除 `translateNewsRecord` / `translateNewsRecords`，前台 `news` / 首页路由改调用 `translateRecords(records, "news", locale)`。`valueType` 确认仅为 UI 层选编辑器的字符串（透传给 `FieldTranslationDrawer`），不进入服务端契约。实体翻译扩展收敛为「组件定义字段 + 调 `translateRecords`」两个动作。可被衍生项目吸收

- **i18n 模块语义化命名规整（[infra]）**：`shared-services/i18n` 文件名由 `i18n-<role>` 破折号与按表命名的 `ui-translation.*`/`content-translation.*` 混用，统一为点号约定 `<module>.<子域>.<role>.ts`——`i18n-types`→`i18n.types`、`i18n-config`→`i18n.config`、`i18n-seed`→`i18n.seed`、`i18n-ui.server`→`i18n.ui.server`、`i18n-content.server`→`i18n.content.server`、`i18n-content-io`→`i18n.content-io`、`ui-translation.cache/schemas`→`i18n.ui.cache/schemas`、`content-translation.schemas`→`i18n.content.schemas`，与 `config.*`/`dict.*` 命名一致；服务层 barrel `i18n.server.ts` 保留 `.server` 分界标记（`importProtection` 依赖该后缀区分服务端）。同步更新全部引用、`docs/i18n.md`（按「基础件 / UI 翻译 / 内容翻译」重组并补充 `.server` 约束与 barrel 说明）、i18n / cache / db-sqlite skill 与 `cache-system` 文档。纯命名规整、无行为变更。可被衍生项目吸收

- **统一剪贴板工具（[infra]）**：新增 `@fsdx/lib/clipboard` 的 `copyToClipboard`（Clipboard API 优先，非安全上下文/被拒时退回 `execCommand` 兜底，修复 HTTP 下复制按钮失效）与 `@fsdx/ui-spa/clipboard` 的 `copyText`（集成 antd message 提示，success/warning 通道可定制）；`ui-spa` ProTable 与 `ai-rich-editor` 两处复制改走统一实现，`ai-rich-editor` 新增 `@fsdx/lib` 依赖，`lib` / `ui-spa` README 补 subpath 导出清单。可被衍生项目吸收

- **Schema 通用列片段提取（[infra]）**：新增 `src/db/schema/columns.ts`，以工厂函数提供 `pk` / `createdAt` / `updatedAt` / `timestamps`（两者组合）/ `softDelete` / `sortable` / `publishable` 通用列片段，全部 schema 表改为展开复用（工厂每次返回全新列构造器，规避 Drizzle 列构造器跨表共享 config 的隐患）；纯 TS 重构，`db:generate` 零 diff。`db-schema` skill 的通用列模板与完整表模板同步改为工厂写法。可被衍生项目吸收

- **news 演示模块统一发布建模（[infra]）**：`news.status`（draft/published/archived）替换为 `publishable()` 片段的 `is_published`（上架/下架）——`publishable` 只承载通用发布状态，发布时间 `published_at` 作为业务字段留在 `news`；`changeNewsStatus` → `setNewsPublished`（首次发布补写 `publishedAt`，下线保留），管理端列表筛选/状态列/表单、前台与首页查询、仪表盘统计、导出列与相关测试全部对齐；`PRESET_DICTS` 删除 `news_status`，列表/创建/更新/导入 schema 改用 `isPublished`。附迁移（新增 `is_published`、删除 `status`）。可被衍生项目吸收

- **模块归属迁移：`error-utils` 与 `captcha` 移出 `@fsdx/lib`（[infra]）**：两者均不满足 lib 的「可原样移植」准入判据，按新判据重新归属；下游若已吸收这两个模块需同步调整 import 路径。
  - `error-utils`（错误分类 / 归一化 / 脱敏 / SFn 元信息读写）整体迁至 `#/utils/error-utils`：它耦合本项目私有的中文括号元信息后缀协议与「含中文即业务文案」约定，不具备库的通用性；顺带修正 `sanitizeError` 读取 `process.env`（违反 lib 零 env），改为 `sanitizeError(error, isDev)` 由调用方注入环境判断（`isDev` 为必填，避免漏传导致开发环境的 stack trace 静默丢失），并补两条覆盖 `isDev` 分支的用例。
  - SVG 验证码生成（`captcha.ts` / `ch-to-path.ts` / `random.ts` / `option-manager.ts` / `font-data.ts` + 字体文件）并入 `app/src/services/captcha`（唯一消费方），属「服务端专属运行时能力」；`option-manager` 的默认选项由可变全局对象改为只读视图，`packages/lib/src/env.d.ts`（仅为 captcha 的 `import.meta.env.DEV` 而存在）删除。`opentype.js` / `@types/opentype.js` 依赖从 `@fsdx/lib` 转入 `@fsdx/web`。
  - `packages/lib` exports 移除 `./error-utils` 与 `./captcha`；`README.md`、`packages/lib/README.md` 与 `server-function` skill 的引用和包清单同步。

- **导出落盘流程收敛（[infra]）**：配置 / 字典 / 新闻 / UI 翻译 / 实体翻译五处逐字重复的「调导出 SFn → 时间戳文件名 → 下载 → 提示」收敛为 `#/utils/export-file` 的 `downloadExport(request, options)`——失败统一经 `sfnUnwrap` 提示，文件名统一 `{name}_{YYYY-MM-DD}.{ext}`，CSV / JSON 与自定义取数经 `pick` / `ext` / `mime` 声明；埋点查询页手写的 Blob + anchor 下载改用 `@fsdx/lib/export` 的 `downloadFile`（补齐挂载 / 卸载与 URL 回收）。该模块不引 UI 包，成功提示仍留在调用方。可被衍生项目吸收

- **文件库适配器单点收敛（[infra]）**：文件上传 / 图片上传 / 富文本编辑器三处逐字重复的 `uploadFile` / `fetchFiles` / `readUrl` 与媒体库查询（`getFileListSFn` 适配）抽至 `forms/upload/file-adapter.ts`，业务壳组件只做属性透传；富文本的「上传并取读取地址」经 `uploadFileAndGetUrl` 复用同一上传实现。可被衍生项目吸收

- **`db.execute` 结果断言收敛（[infra]）**：`query-utils.server.ts` 新增 `extractRows<T>()`（drizzle v1 的 node-postgres 驱动返回 `{ rows }` 而非数组，单点收敛断言），`track.analytics.ts` 的 5 处 `as unknown as { rows?: … }` 与 `system-metric.db-size.server.ts` 的私有实现统一复用。可被衍生项目吸收

- **schema 单一来源补齐与命名对齐**：`getFieldTranslationsSFn` 的内联 schema 与实体翻译页共用 `i18n.content.schemas`（消除两处已漂移的等价定义，`locale` 默认值不再分叉）；文件 ID 校验收敛为 `file.schemas.ts` 的 `fileIdSchema`，删除路由 `-mods` 内的同义实现（原 `getFileInfoSFn` 为 `z.string()`、删除 / 转永久为 `min(1)`，口径统一为后者）；`admin-user` / `client-user` 的 `createSchema` / `updateSchema` 更名 `adminUserCreateSchema` / `adminUserUpdateSchema`（客户端同理），与角色模块 `adminRoleCreateSchema` 风格一致。

- **埋点元数据缓存所有权回归单一模块（[infra]）**：`trackEventMetaCache` / `trackPropertyMetaCache` 原被 `track.meta.ts`（加载 / 失效）与 `track.server.ts`（校验读取）同时直接操作，与「缓存实例只能在唯一模块直接操作」规则不符。现 `track.meta.ts` 独占实例并导出 `isTrackEventNameRegistered` / `isTrackPropertyKeyRegistered` / `getTrackPropertyDataType`，`track.server.ts` 只读经这些函数；`cache` skill 的所有权表同步更正。可被衍生项目吸收

- **`-mods/` 命名规整与死代码清理（[infra]）**：
  - 逻辑文件改点分式（`<模块名>.<类型>.ts`）：`dashboard.charts.ts` / `dashboard.formatters.ts` / `analytics.shared.ts` / `analytics.trend-config.ts` / `log-analytics.config.ts` / `operation-log-analytics.config.ts` / `system-monitor.config.ts`；承载 React 组件的 5 个 kebab 文件改 PascalCase（`AnalyticsDimensionPanel.tsx` / `AnalyticsEventRanking.tsx` / `AnalyticsFilterBar.tsx` / `AnalyticsTopPages.tsx` / `AnalyticsTrendChart.tsx`），对应测试文件同步更名。纯命名，无行为变更。
  - 裸 `interface Props` 与内联匿名 props 类型补具名类型（`NotifyChannelSettingsModalProps` / `TableHeightProviderProps`）。
  - 删除零引用死代码：`ALL_ADMIN_PERMISSIONS` / `ALL_CLIENT_PERMISSIONS`（`ADMIN_PERMISSION_META` / 分组表保留）、`isValidTrackPropertyValue` 纯别名（直接导出 `isValidPropertyValue`）、`download.server` 两个未对外使用的 `export`、`admin/_admin.tsx` 空 `head`、`AdminLayout` 无 `onClick` 的「修改资料」按钮、`i18n.content.server` 两个返回值相同的死分支、`news.server` 重复的 slug import、`message.server` 的中转变量。
  - 内存缓存移除从未被读取的 `name` 选项（注释称「用于日志」，与 lib 零日志耦合相悖）与 `CacheOptions` 的未使用泛型，8 处缓存实例化同步收敛；补 JSDoc（config / dict / i18n.seed 共 12 个导出）并修正缓存注释的自引用笔误与过期路径。可被衍生项目吸收

- **注释精简：删除分区横幅 144 行与复述函数名的 JSDoc 95 处**：按新判据清理存量噪声，71 个代码文件、仅删注释与空行，零代码改动（`pnpm check` / `pnpm test` 全绿）；全仓注释 5919 → 5670 行，占非空行 9.50% → 9.14%。
  - **分区横幅**：23 个文件删除 `// ═══ xxx ═══` / `// ─── xxx ───` / `// ===== xxx =====` 类横幅共 144 行，其中测试文件里与下方 `describe` 同名的横幅纯属重复；横幅下原本就有的 JSDoc 一律保留，分段改由空行承担。
  - **复述函数名的 JSDoc**：删除 95 处（8 处为三行块）——组件名直译（`/** 管理端侧边栏导航组件 */ AdminNav`、`/** 编辑按钮 */ Edit`）、列定义常量（`/** 角色表格列 */ adminRoleColumns`）、CRUD 直译（`/** 创建角色 */ createAdminRole`、`/** 删除消息 */ handleDelete`）、驼峰拆词（`/** 判断是否为文本文件 */ isTextFile`）；凡描述**返回值语义**（`/** 更新字典类型并返回是否成功 */`）、**副作用**（`/** 关闭弹窗并清理表单 */`）、**约束**（`/** 删除角色（软删除） */`、`/** 删除元事件（预置事件不可删除） */`）、**单位 / 范围 / 降级行为**的注释一律保留。
  - **两类注释已回退，不在清理范围**：① 中途一并删掉的 93 处**类型字段**注释（`/** 是否禁用 */ disabled`、`/** 页面浏览数 */ pageViews`）按「TS 类型从宽」判据全部恢复——类型字段是 IDE 悬浮与新人阅读的第一落点，冗余好过缺失；② `packages/lib/src/ms/index.ts` 声明「源码来自 vercel/ms (v3)」，其 `fmtShort` / `fmtLong` 的上游同名注释恢复，并在文件头注明「实现与注释保持与上游一致，便于后续按版本对齐」，避免后续清理误删。

- **`extractRows` 退役，改用 `db.execute(sql, "objects")`（[infra]）**：drizzle 1.0.0-rc.6 为 `db.execute` 补了 `'objects'` / `'arrays'` 两种模式与精确返回类型。此前 node-postgres 驱动返回 `{ rows }` 而类型声明未覆盖，`query-utils.server.ts` 用 `extractRows<T>(unknown)` 单点收敛断言，另有 operation-log 内一份副本，共 6 处 analytics / 系统监控查询各自 unwrap。现全部改为 `db.execute<TRow>(sql, "objects")` 直接拿到 `TRow[]`，两个 `extractRows` 定义一并删除、类型逃逸归零；配套 12 处单测 mock 由 `{ rows: [...] }` 改为数组形态。可被衍生项目吸收

- **antd 6.7 弃用清理：`rowKey` 不再用索引（[infra]）**：升级后控制台出现 `rowKey` 函数第二参 `index` 的弃用警告（运行日志列表与 `AnalyticsRanking` 两处）。日志行本身没有唯一标识，服务端 `queryLogs` 现为每条附加 `id`（`<日期>.log:<行号>`，在关键词筛选**之后**附加——否则搜 `log` 会命中标识本身），前端以 `record.id` 作 key；排行榜按维度名作 key。验证：管理端 9 个数据页面 console 错误归零。可被衍生项目吸收

- **全量代码审查整改：共享物归位、命名收敛、超大文件与长函数拆分（[infra]）**：按 `/code-review` 全量扫描（10 维度、752 个源文件）结果整改，共 1 项 High、13 项 Medium、18 项 Low。
  - **共享物归位（消除分层反向依赖）**：埋点分类常量由客户端层 `client/track/track.constants.ts` 上移 `constants/track.constants.ts`——客户端 SDK 与服务端校验本就用同一份清单，此前服务端测试只能跨层 `import #/client/**`；`fetchProviderModelsInputSchema` 由客户端 SFn 文件收编 `shared-services/ai/ai.schemas.ts`（schema 单一来源）。整改后服务端目录对 `#/client/**` 的引用为 **0**（生产代码与测试均零）。
  - **超大服务文件按职责拆分**：`client-user.server.ts`（1077 行）→ 入口 34 行 + `types` / `query` / `mutation` / `membership` 四个兄弟模块；`client-dept.server.ts`（613 行）→ 入口 34 行 + `types` / `query` / `mutation`；`external-call.recorder.ts`（长函数拆分后涨到 646 行，触发文件阈值）→ 入口 34 行 + `trace-recorder`（331，链路生命周期）/ `call-recorder`（337，单次调用执行与记录）。三个入口均为显式具名 re-export，**公开导出面逐名不变**（22 / 22、22 / 22、17 / 17，已用脚本双向比对），既有引用路径无需改动；缓存实例仍只被单一模块直接操作。整改后**全仓已无 >600 行的源文件**（排除测试与生成物）。
  - **长函数拆分（>60 行共 25 处）**：`push-dispatch.attemptDelivery`（166）、`push.send`（157）、`external-call.recorder.startTrace`（153）、`getExternalCallAnalytics`（99）、`importContentTranslations`（98）、`importDicts`（94）、`getTrackAnalytics`（91）等一律抽**同文件私有** helper（零新增导出），行为、SQL、日志文案与指标名不变。
  - **命名收敛**：`-mods/useUserSearch.ts` → `use-user-search.ts`（并把「hook 文件名同样 kebab」写入 AGENTS 约定）；`getFileInfoSFn → getFileDetailSFn`、`getDirectoryInfo → getDirectoryDetailSFn`（「取详情」统一 `…Detail`）；列表取数统一 `getXxxListSFn`；`admins.functions` / `clients.functions` / `translations/*` 的裸名 SFn 补模块前缀；news 系列 schema 改名词前置；`AiProviderFormProps → AiProviderFormModalProps`；`operation-logs-analytics.functions.ts → operation-log-analytics.functions.ts`。
  - **归属漂移修正**：客户端专用 hook `use-client-user-briefs.ts` 由 `utils/` 下沉 `client/components/admin/`（`utils/` 只放「客户端与服务端皆可引用」的同构物）；两处纯服务层测试由路由 `__tests__/` 迁回被测模块目录。
  - **组件与样式**：`external-calls/traces.$id` 的步骤明细操作列改用 `TableOperate` + `actionsWidth`（不再手写裸 `Button`）；`file-explorer` 与 `push` 的操作列自定义按钮补「图标 + 文字」；3 处硬编码状态色（`bg-red-50` / `#c62828` / `#ed6c02`）改语义令牌；`TraceWaterfall` 与 `ExternalCallDetailDrawer` 的**无效令牌名**（`--s-foreground-tertiary` → `--s-text-tertiary`，此前靠硬编码 fallback 与浏览器静默回退兜住），并全仓核对 `var(--s-*)` 与样式入口中已定义令牌 —— 除这两处外全部解析得到；3 处非表格时间展示改 `formatDateTimeValue`。
  - **列定义去裸数字**：列宽凡与档位等值者一律改 `COLUMN_WIDTH.*`（news / admin-roles / dicts / client-roles / messages / files 共 14 处），确非档位形态的 4 处按规则补「文案宽 + 内边距」依据注释；`filesColumns` 的 `sorter: true` 改 `sortProps(...)`（排序指示器改受控）；`dictColumns` 与 `newsColumns` 两处**内联重复声明**的 `SortProps` 形状改引 `#/utils/use-list-query` 的单一来源。
  - **补测：把「有导出无测试」清零**：为 60+ 个此前全仓无任何测试引用的导出函数补用例（含 `cache.mutex.runExclusive` 的串行/并行/异常不污染、`query-utils` 的两个 jsonb 判据、`external-observability` 的 traceparent 32/16 hex 与租约、`push-config` CRUD、`dict` 8 个写路径、`track.validate` 的时钟钳制与属性校验、`api-client` 限流窗口等），并为 `push.schemas` / `external-call.schemas` / `system-metric.schemas` 三个零测试 schema 模块补校验用例；app 侧测试由 1846 增至 **2269**（+423），断言均落在行为上（顺序、边界、拒绝路径），非「调用不为空」式占位。
  - **重复实现收敛**：实体翻译页的路由级 `saveContentTranslationSFn` 与共享的 `#/client/sfns/i18n.functions` 同名同实现（middleware、schema、handler、审计逐字一致），删除路由级那份，页面改引共享实现——顺带消掉刚出现的同名歧义。
  - **lib 边界守门补强**：`lib-boundary.test.ts` 增加 Node 专有运行时检测（非 `import type` 的 `node:*` 引入、`Buffer.` 运行时调用、`globalThis`、`process.*` 由 `process.env` 扩为全量），规则已用正 / 反例自验（`import type { Readable } from "node:stream"` 这类类型契约不误报）。

- **`Space` 换 `orientation`（antd 6.7 弃用 `direction`）（[infra]）**：antd 6.7 起 `<Space direction>` 已弃用（控制台告警），基座内 12 处 `<Space direction="vertical">` 统一改为 `orientation`（替换前逐处确认宿主组件是 `<Space>`——`Flex` 的 `direction` 是正确 prop，不能误改）；业务分支此前已同类处理，两侧口径一致。可被衍生项目吸收。

### Fix

- **AI 会话按人隔离（[infra]）**：`ai_conversation` 的会话定位原为「场景 + 主体」，`owner_id` 只作留痕——同一场景同一主体的各人共享一份会话，谁都能列出、读取、整份覆盖、软删别人与 AI 的对话。`AiConversationKey` 纳入必填 `ownerId`，列表 / 取 / 覆盖 / 软删四个入口共用同一组定位条件（含 `deletedAt is null`），避免漏在某个入口而越界读写；保存时传入不属于本人的 id 不报错、不覆盖而改为新建一份（别人的内容一个字都不该被写，用户自己的消息也不丢），更新分支不再回写归属人；归属人恒由 SFn 从登录态注入，客户端不可指定；`owner_id` 列注释由「最后写入的操作者」改为「会话归属人」。用例由 11 增至 13，断言四个入口的 where 均带归属人。可被衍生项目吸收

- **部门负责人 / 添加成员的用户选择器「点开即空」**：两处选择器都是纯搜索型（只挂 `onSearch`），下拉打开时不发任何请求，未输入关键词就只有「暂无数据」，用户会误以为无人可选。`useUserSearch` 新增 `loadInitial()`，选择器在 `onOpenChange(true)` 时补一页默认数据（与关键词搜索共用同一页大小 20）；首屏只取一次、重复打开不重复请求，取数失败则允许下次打开重试，新增 `-mods/__tests__/use-user-search.test.ts` 覆盖这四条契约。

- **客户端用户 e2e 断言与页面不同步**：`admin-client-users.spec.ts` 的「编辑客户端用户信息」仍在主表行内断言邮箱，而邮箱列早已按「详情性内容 → 行展开」收进行展开面板（组织架构上线时收紧主表列宽），断言恒为 0——该用例在基座上是稳定失败，并因串行块连带跳过后续 2 个用例。改为按用户名定位行、展开后再断言邮箱。

- **开放 API 令牌审查整改（[infra]）**：指标按最终响应状态判定成败；空 body 的 POST 按空对象处理；技术错误日志脱敏；webhook 签名密钥只过滤软删（停用不影响在途单据回调）；入站链路惰性建链；接入应用支持在列表手动「查看」密钥（按需请求并记审计）。

- **前台账号区聚合与客户端紫色主题（[infra]）**：Header 右侧收拢为「消息铃铛 + 用户菜单」，账号操作区抽为共用 `HeaderActions` 供门户复用；消息中心标题与「查看详情」支持站内跳转与外链；客户端（前台 + 门户）品牌色改紫、圆角 3px；修复经客户端跳转进门户后整页失样式（客户端启动即固定注入 `@layer` 顺序）。

- **下载路由的非法路径参数校验（[infra]）**：dev 启动走查发现 `/file/r/$id`（公开访问、无鉴权）传入非 UUID 时，`readFileContent` 把路径参数直接交给 PostgreSQL 的 `uuid` 列，抛 `invalid input syntax for type uuid` → 客户端收到 500，且每次非法请求落一条 error 日志（可被用于刷日志与接口探测）。同类防御缺口在 `logs/download.$id`：`date` 未校验，`../` 可经 `resolve` 穿越读取其它目录的 `.log`（该路由有 `LOG_DOWNLOAD` 权限守卫，风险较低）。可被衍生项目吸收
  - **修复**：`fileIdSchema` 由 `z.string().min(1)` 收紧为 `z.string().uuid()`（所有走它的 SFn 一并生效，非法值在校验层被拒而非落库）；`readFileContent` 入口补 UUID 格式校验（下载路由不经 zod 层，非法直接按未找到返回）；`readLogFileContent` 入口补 `YYYY-MM-DD` 格式校验（阻断路径穿越）。
  - **验证**：dev 下 `/file/r/nonexistent` 由 500 → 404；`file.test` 夹具改为合法 uuid、并补 `fileIdSchema` 拒绝非 uuid 的用例（app 测试 1589 → 1590）。SFn 通道（`traces.$id` / `news/$slug`）本就有 zod validator 拦截，未受影响。

- **全量代码审查整改：补测试覆盖、统一 schema 命名、拆分超长文件（[infra]）**：按 10 维度全量扫描（`app/` + `packages/`）后修复 Medium 级发现；分层 / 安全 / 边界三维度已由构建期（import-protection）与测试期（`lib-boundary` / `push-guard` / `track-guard`）门禁，人工扫描零发现。可被衍生项目吸收
  - **测试覆盖补齐**：`news` 的 5 个导出函数（`checkRecommendedLimit` / `exportAllNews` / `importNewsItems` / `updateNewsRecord` / `formatNewsExport`）与 `push` 的 3 个（`getDeliveryList` / `getDeliveryStats` / `getChannelSuccessRates`）此前全仓无任何测试提及，补 16 个用例（app 测试 1573 → 1589）。
  - **schema 命名统一**：13 个动作前缀形式（`createConfigSchema` / `createDictSchema` / `createItemSchema` / `updateSortOrderSchema` 等）统一为实体前缀（`configCreateSchema` / `dictCreateSchema` / `dictItemCreateSchema` / `sortOrderUpdateSchema`），与 20 个多数派对齐，消除「同语义两种写法」。
  - **超长文件拆分**（按读写职责分离，barrel 保持原导出面）：`push.server.ts` 655 → 505（查询侧拆 `push-delivery-query.server.ts`）、`external-call.replay.ts` 692 → 534（定时任务拆 `external-call.replay-tasks.server.ts`）、`external-call.recorder.ts` 611 → 534（流式观测拆 `external-call.stream.server.ts`），全仓不再有超 600 行的源文件。
  - **撤回 2 项误报**：`removeFile`（物理删除 + 删磁盘）与 `deleteFile`（软删除）语义不同、`queryLogs`（底层读取器）与 `searchLogs`（对外服务封装）属层级关系——均非命名漂移，核实后不改。

- **代码审查整改：限流体量与拒绝语义收口（[infra]）**：上一批滥用防护落地后自查发现的问题，均已修复并补上用例。可被衍生项目吸收
  - **限流缓存的清理反而放大成本**：`cleanup()` 只回收过期项，而计数 key 由请求方输入（IP / token / 目标），攻击者可让缓存一直高于阈值且无一条过期——于是每次写入都做一次全量扫描，内存增长变成「每请求 O(n)」（公开接口 `sendCaptchaWithImageVerificationSFn` 的 token 可任意构造，稳态体量 ≈ 10 分钟 × 请求速率）。改为每个计数桶都有条目上限（达上限后对新 key 降级为不计数）+ 过期回收按 60 秒间隔节流，写入路径恢复 O(1)
  - **被拒绝的请求不再白吃长窗口额度**：`consume*` 改为「先判后计数」——任一窗口已满则原样拒绝、不计入其它窗口。此前分钟额度拒掉的突发仍会计入小时额度（发送同理，小时拒掉仍扣当日 20 次），NAT/办公网共享出口上一阵突发就能把同 IP 其他人的小时/当日配额打满
  - **`isImageCaptchaRateLimited` 改名 `consumeImageCaptchaQuota`**：它有副作用（占用配额），与同文件「`is*` 只读」的约定相悖，旧名会诱导调用方把它当纯检查用
  - **限流拒绝不再混入系统异常**：新增 `#/utils/error-utils` 的 `RejectionError`，`sfErrorLogger` 对其记 warn（此前 `getImageCaptchaSFn` 抛普通 `Error`，每次拒绝都落一条带堆栈的 error 日志——无鉴权公开接口可被无限重放刷日志）
  - **锁定态与「码错了」分开回**：新增 `isCaptchaVerifyLocked` / `verifyCaptchaForUser` 与 `CAPTCHA_LOCKED_MESSAGE`，注册与两条找回密码共用同一口径。此前锁定期内输入正确验证码也返回「验证码错误或已过期」，用户只能反复重试直到窗口过期
  - **`getClientUserBriefsSFn` 的 ids 补 `.uuid()`**：与 `message.schemas.ts` 的既有约定对齐；此前传入非 uuid 会让 Postgres 报错并导致整批解析失败（整页回退短 id）
  - **埋点 `label` 改用路由路径**：`Header` 导航的 `trackClick` 原先取已翻译文案（`t("首页")`），同一导航项在中/英环境落到两个 `label` 值，按 `label` 拆分的统计被拆行
  - **移除 SDK 的 `setUserId` 与上报入参 `userId`**：身份改由服务端会话解析后二者已成无效字段（入参会被覆盖），留着会诱导继续在客户端塞 id；`Document.tsx` 的同步 effect 一并删除，`trackEventSchema` 不再接收 `userId`（老客户端多传会被 zod 丢弃）
  - **用例**：限流器补「被分钟额度拒绝不消耗小时额度」（假时钟推进窗口后应重新放行）与「窗口过期即自动解锁」；验证码服务补 `verifyCaptchaForUser` 的三态用例（含锁定期不查库）；新增 `utils/__tests__/request-ip.test.ts`（`X-Real-IP` 优先 / XFF 取末段 / 缺头告警与节流）
  - **文档对齐**：`docs/event-tracking.md` 纠正「属性值按白名单校验」的错述（实际只校验属性键，`target` 值拼错不被丢弃而是原样入库）、删除已移除的 `setUserId` 示例；`track.constants.ts` 修正守门测试文件名；`docker-compose.yml` 与 `docs/deployment-ops.md` 标注「直连无代理时 IP 限流降级」；`AGENTS.md` 与 `server-function` skill 补 `RejectionError` 日志分级

- **验证码公开接口无滥用防护（[infra]，安全）**：`getImageCaptchaSFn` 无需鉴权且每次调用都渲染 SVG + 落一行库，无任何上限；验证码发送只按目标邮箱 60 秒频控，对多个不同邮箱可任意刷自家 SMTP 出口；6 位验证码可无限试错（等于免密凭证）；`Math.random` 生成可被观测推断；`captcha_code` 无清理任务，公开接口写入只增不减。可被衍生项目吸收
  - 新增 `services/captcha/captcha.ratelimit.ts`（内存计数，单实例架构）：图片验证码按 IP 10 次/分 + 60 次/时；验证码发送按 IP 5 次/时 + 20 次/日；单目标试错 5 次 / 10 分钟锁定（成功即清）。key 由请求方输入决定，故每个计数桶设条目上限 + 按间隔节流的过期回收（详见上方「代码审查整改」）
  - 新增 `utils/request-ip.server.ts`：`X-Real-IP` 优先，缺省取 `X-Forwarded-For` **最后一段**（首段是客户端可伪造的原值）；两者都缺时按小时节流告警，限流降级不静默。`docs/deployment-ops.md` 补「反代必须覆写 `X-Real-IP`」前提
  - 判定顺序：目标维度 60 秒频控先判、IP 配额后占——被拒的请求不白吃共享出口额度
  - 验证码改用 `crypto.randomInt`；新增 `cleanExpiredCaptchaCodes()`（保留 24 小时供排障，先 `$count` 后 `DELETE`，不把待删行读进应用内存）+ 每小时定时清理
  - 单测覆盖限流窗口与 IP 间互不影响、试错锁定与解锁、配额耗尽后不落库不发信、清理有/无过期数据两条路径

- **埋点事件身份可伪造（[infra]）**：`trackEventSFn` 是公开接口，`userId` 直接取自客户端入参——任何人可把事件写到任意用户名下，而留存、漏斗等口径全依赖它。改为在入口用会话 Cookie 解析当前用户：有有效会话则用会话用户覆盖入参，未登录则丢弃自报 id 计为匿名。`docs/event-tracking.md` 补「身份以服务端会话为准」。可被衍生项目吸收

- **生产构建下管理端全局样式 404 与水合失配（[infra]）**：`/admin/*` 的 `<link rel="stylesheet" href="/assets/admin.global-*.css">` 指向 SSR 阶段产出的文件名，实际静态文件来自 client 阶段，两阶段哈希不一致时线上直接 404，同时服务端渲染的 href 与客户端 bundle 不一致触发 React #418。可被衍生项目吸收
  - 根因：Tailwind 自动源码探测的类名来源不可控——靠 `.gitignore` 排除构建产物，而 `.dockerignore` 把 `.gitignore` 排除在构建上下文之外，于是同一份源码在不同目录状态下会扫到不同的文件集，产出不同内容的 CSS → 同源不同哈希。开发机 `.gitignore` 在场、两阶段恰好一致，故本地与 Docker 表现不同。（本次未能完整复现具体的两阶段链路，记录的是可验证事实：自动探测确实会扫隐藏目录、其排除规则来自 `.gitignore`；若复发，请以构建日志与实际产物哈希为准。）
  - 修复：两份样式入口（`styles/admin.global.css` / `styles/ssr.global.css`）改为 `@import 'tailwindcss' source(none)` + 显式 `@source`（`../` 即 app 源码 + `packages/ui-{ssr,spa}/src`），类名来源不再依赖文件系统探测；实测显式声明与自动探测在本机产出逐字节一致，既有样式无工具类丢失。
  - 维护约束：自动探测关闭后，新增 workspace 包或 app 内含类名的目录需在两份入口同步补 `@source`，遗漏只会静默少生成工具类（不报错），已写入 AGENTS.md「UI token 宿主注入」。
  - 构建上下文收敛：`.dockerignore` 统一改用 `**/` 形式（不带 `**/` 的模式在 `.dockerignore` 中只命中上下文根目录，与 `.gitignore` 语义不同——已用真实 `docker build` 验证），覆盖 `app/node_modules` / `app/.output` 等子包产物；`.gitignore` 继续排除在上下文之外。

- **字典缺失时管理端页面无限重渲染（[infra]）**：`DictTag` / `DictSelect` 的 zustand selector 写成 `s.dicts[slug] ?? []`，字典 slug 不存在时每次返回新数组；zustand v5 的 selector 结果参与 React `useSyncExternalStore` 快照比对，引用永远不相等 → `Maximum update depth exceeded`，路由被错误边界反复兜住、页面无法操作。改为复用 store 模块导出的 `NO_OPTIONS` 常量（消费方共用同一引用，后续新增消费方不会重现）；补 `components/admin/forms/__tests__/dict-options.test.tsx` 回归（字典缺失时渲染不抛错，改回 `?? []` 即失败）。**触发面**：任何引用了尚未创建的字典 slug 的页面，字典建好即自愈，属数据相关缺陷。可被衍生项目吸收

- **注册事件双计（[infra]）**：`Register` 原先客户端（`routes/register/index.tsx`）与服务端（`client-auth.server.ts` 的注册收尾）各上报一次，注册数恒为实际的两倍且事后无法分辨。改为只由服务端上报（可信口径），客户端保留 `FormSubmit`；`docs/event-tracking.md` 补「同一口径只允许一处上报」的约束。可被衍生项目吸收
  - 同时保住维度：服务端没有浏览器上下文，注册 SFn 从 `User-Agent` / `Referer` 请求头重建 `$user_agent` / `$browser` / `$os` / `$device_type` / `referer`（UA 解析抽到 `utils/ua-parse.ts`，与客户端 SDK 同一口径），否则事件分析的四张用户属性/来源卡片会整列落「未知」。

- **开发环境验证码接口 500（[infra]）**：`services/captcha/option-manager.ts` 按 `import.meta.env.DEV` 三元选择 opentype.js 的取值面，该常量在 dev 预打包与测试两条路径下取值不同，其中一侧会取到 `undefined` 导致模块初始化即失败。改为 `default ?? 命名空间` 统一解析（opentype.js v2 的 CJS 产物把 API 同时挂在 `default` 上，ESM 产物只有命名导出），不再依赖构建期常量。可被衍生项目吸收

- **文件管理页标签列不再换行，改为单元格内单行横向滚动 + 溢出 Popover（[infra]）**：标签数量与文案长度都不可控（尺寸 Tag ≈ 91px，用户标签任意长），此前用 `Space wrap` 渲染，超出列宽即折成两行、且第 3 个标签起被折叠为 `+N`（Tooltip 才能看全），行高不齐还看不到全部标签。改为单行容器 + `overflow-x-auto` + 全站统一的 `.scrollbar-thin` 细窄滚动条（Tag 加 `shrink-0` 保持不压缩），标签一个不丢、不再换行；内容被裁掉时另挂 `Popover`（hover / 聚焦，0.3s 延迟）把全部标签平铺换行列出，不必横向拖动也能一眼看全——是否溢出由 `ResizeObserver` 同时观测滚动容器与内容行（`w-max`）判定，内容本就完整时不挂弹层。列宽由档位 150（2~4 字标签）调至 180（尺寸 Tag 91 + 一个双字标签 52 + 间距 4 + 内边距 32），列宽合计 1355 ≤ 预算 1359。可被衍生项目吸收

- **管理端 9 个列表页表格横向溢出（[infra]）**：`Σ列宽 > 容器宽` 时，固定右侧的操作列会盖住中间列，用户既看不到被盖住的列又要横向滚动。按列宽预算逐页重排后实测归零：文件管理 +1301、系统配置 +483、新闻管理 +341、客户端用户 +281、管理员 +191、实体翻译 +141、UI 翻译 +111、角色 +61、AI 厂商 +10（1440×900 实测 `.ant-table-content` 的 `scrollWidth === clientWidth`）。可被衍生项目吸收

- **外部系统调用未统一观测、日志级别虚高（[infra]）**：`logExternalRequest` 自引入后在生产代码中零调用，`external_calls_total` / `external_call_duration_seconds` 恒为 0；邮件 / 短信 / webhook 各在自己的成功路径打 `info`，违反「per-call 一律禁 info」判据。四类外发（`mail`、`sms`、`notify/webhook`、`ai` 的 `/models` 拉取，以及 `chat/completions` 代理与 `completeText` / `streamAiChat`）统一改走 `logExternalRequest`（成功 debug、失败 warn + 指标），删除调用方重复日志；`i18n.ai.server` 的 AI 翻译失败日志随之移除（失败已由 `completeText` 收口）。指标口径按「调用是否真正可用」统计——`/models` 拉取在 HTTP 成功但响应体不可用（非 JSON / 结构异常 / 无模型 id）时同样计为失败，并把非法 JSON 的原始 `SyntaxError` 就地归一化为可读文案。新增 `observeExternalStream` 观测**流式**外部调用——单次记日志只能覆盖「请求已发出」，既测不到整段耗时也漏掉流内失败；现按流生命周期收口：自然结束记成功（duration 为整段流耗时）、流内抛错记失败并原样抛出、消费方中途放弃与客户端主动取消（AbortError）不计结果（避免取消抬高失败率）。已实测：一次真实 webhook 外发后 `external_calls_total{system="webhook",outcome="success"} 1`、失败路径 `outcome="error"} 1`。可被衍生项目吸收

- **前台新闻列表分页不可达（[infra]）**：`/news` 的 loader 固定请求第 1 页，分页链接也未携带查询参数——已发布新闻超过一页时第 2 页起无法访问、页码高亮恒为 1、点击无响应（违反路由清单的「前进后退可达」）。分页状态改由 URL 查询串承载（`validateSearch` + `loaderDeps`），`page=1` 经 `stripSearchParams` 从 URL 剔除（第 1 页保持 `/news`），非法页码（非整数 / 小于 1）回退第 1 页；首页、页脚、详情面包屑三处入口链接补 `search`。已实测：`/news` 200、`/news?page=2` 200、`/news?page=1` 307 → `/news`、`/news?page=abc` 307 → `/news`。可被衍生项目吸收

- **上游 `x-request-id` 未做字符校验（[infra]）**：上游透传值仅截断长度即回写响应头、写入日志与 `operation_log.request_id`，控制字符与非 ASCII 值可原样进入链路标识（构成响应头注入面并污染审计）。新增可见 ASCII 白名单（`0x21-0x7E`，不含空格），非法值整体回退为新生成 UUID——不做清洗后沿用，避免残留可疑字符被当作可信链路 ID；长度超限仍截断至列长度。解析逻辑抽为 `resolveRequestId` 并补单测；UUID 生成改用 Web Crypto 全局实现（`node:crypto` 会因本模块进入客户端模块图而被 Vite 外部化，见 Infrastructure 条）。已实测：非 ASCII / 含空格 / 空值请求头均回退 UUID 且请求正常返回。补充说明：计划中「CRLF 触发 `setResponseHeader` 抛错致该请求 500」实测**不可复现**——Node 的 HTTP 解析器会把 CRLF 拆成两个独立请求头，不会作为头值进入本中间件，故本条定位为防御性收紧而非已发生的故障修复。可被衍生项目吸收

- **启动链路一致性（[infra]）**：① `runMigrations` 在迁移目录缺失时仅 `warn` 放行，部署产物不完整却以「schema 与代码不一致」的状态静默启动，改为生产环境 `throw` fail-fast、非生产保留跳过并在日志与注释中显式标注；② `uncaughtException` / `unhandledRejection` 原直接 `process.exit(1)`，绕过 `gracefulShutdown`——埋点与审计的 BatchWriter 缓冲未刷入即随进程消失，与 SIGTERM 路径不一致，改为复用同一优雅关闭逻辑（信号退出 `exitCode 0`、异常退出 `1`，保留刷入超时兜底）；③ 修正预置数据「确保缓存就绪后再处理请求」与实际 `void` 异步执行的注释不符（字典 / 业务字典 / 系统配置为同步等待，翻译与埋点元数据不阻塞启动）。可被衍生项目吸收

- **用户记录内部列泄漏（[infra]）**：管理端与服务端用户接口把整行记录回传客户端，`passwordHash` 随之进入响应 JSON——列表查询此前显式 `select` 了该列，新建 / 更新 / 详情则用无参 `.returning()` / `.select()` 取回全部列，同仓客户端用户列表（`clientUserSafeCols`）已刻意排除该列，属遗漏。现收敛为单一「可出服务端字段投影」（管理端新增 `adminUserSafeCols`，客户端复用既有 `clientUserSafeCols`），列表 / 详情 / 新建 / 更新四条路径统一经投影取数，`AdminUserRecord` 与客户端侧对齐为 `Omit<…, "passwordHash" | "deletedAt">`；补七条投影回归用例（管理端 4、客户端 3；已验证：投影改回全列即失败）。可被衍生项目吸收

- **文件管理器路径穿越（[infra]）**：`isPathSafe` 只校验传入的子路径，叶子名称（上传文件名 / 重命名新名称 / 新目录名）此前未校验即参与拼接——上传可传 `../../x` 把文件写到 `STORAGE_DIR` 之外，重命名可借 `../` 把条目移到其它目录。新增叶子名校验（拒绝空、`.` / `..` 与任何含路径分隔符的输入，显式拒绝而非静默收敛为 `basename`；反斜杠在 POSIX 下本属合法字符，一并拒绝以拦截 Windows 风格穿越，属有意为之的行为收紧），拼接后再过 `isPathSafe` 作二次校验；重命名的目标父目录仍取条目自身的真实父目录，保持「原地改名」语义。补六条穿越拒绝用例。可被衍生项目吸收

- **Server Route 鉴权失败返回 500 而非 401/403（[infra]）**：`adminPermRouteGuard` / `clientPermRouteGuard` 原以 `createMiddleware().middleware([guard]).server(...)` 组合，而中间件执行顺序为「依赖在前、自身在后」——guard 位于外层，其 `AdminAuthError` / `ClientAuthError` 进不了内层 `catch`（该 catch 实为死代码），鉴权失败退化为框架默认 500。改为把鉴权抽为 `resolveAdminPermContext` / `resolveClientPermContext` 供中间件与守卫共用，守卫退化为单层 middleware（鉴权与 catch 同层）；新增 e2e 断言未登录访问受保护 Server Route 返回 401 JSON（已做失效性验证：旧实现下三条用例全挂）。可被衍生项目吸收

- **news 编辑抽屉保存失败会静默还原用户输入（[infra]）**：`NewsForm` 的回填 effect 把 `onError` 放进了依赖数组，而调用方传入的是每次渲染都新建的行内函数——页面重渲染（提交时 `onSubmittingChange` 触发）即让 effect 重跑，重新请求 `getNewsByIdSFn` 并 `form.setFieldsValue(服务端值)` 覆盖用户已改内容（同时 `loading` 置真使表单被短暂替换为 Spin）。实测 501 字符标题被服务端 schema 拒绝后，标题输入框已回退为原值。改为以 ref 承载最新回调、effect 只依赖 `[id, form]`（与 `RichEditor` 的同类写法一致）。可被衍生项目吸收

- **可空列以 `emptyText` 统一兜底（[infra]）**：`ProTable` 的 `valueType` 对 `null` 返回 `null`，可为空的时间列（文件「过期时间」、用户「最后登录」、新闻「发布时间」）在列表里留白，与同表其它列的 `—` 占位不一致。为列新增 `emptyText` 选项（渲染结果为空时统一替换），上述四列改用 `emptyText: "—"`，避免各页为零值另写 `render` + 手写 `dayjs` 格式化。可被衍生项目吸收

- **e2e 环境被 devtools 悬浮徽标遮挡（[infra]）**：dev 期 `TanStackDevtools` 的启动徽标固定右下角（`z-index: 99999`），会盖住 `AdminFormDrawer` 底部的主按钮——Playwright 判为 pointer events 被拦截而无法点击（`force: true` 也无效，真实鼠标事件仍落在徽标上）。新增 auto fixture 在每个用例注入 CSS 隐藏该徽标（按内部图标结构定位，不依赖其 CSS Module 生成的类名），避免各 spec 各自绕过。可被衍生项目吸收

- **管理端列表页翻页 / 每页条数调整失效（[infra]）**：各列表页同时存在 `pagination.onChange` 与 `Table.onChange`，antd 翻页时会同时触发两者——分页回调按目标页查询，`Table.onChange` 却把页码重置为 1，两个请求互相覆盖，表现为「闪动一下仍停在第一页」，调整每页条数同样无效。移除各页 `pagination.onChange`，分页与排序统一由 `Table.onChange` 处理（分页参数直接取 `Table.onChange` 回传的目标页码与每页条数），并把列表条件收敛为单一查询状态（`useListQuery`，服务端返回后回填实际生效值）。可被衍生项目吸收

- **固定操作列在窄屏溢出（[infra]）**：操作列固定右侧但未声明 `width`，antd 会把无宽度的固定列压缩到剩余空间，窄屏下各列宽度之和超过容器宽度时按钮溢出到相邻列（如「下载」压在边框线上）。为各列表操作列补齐显式 `width`（2 项 160 / 3 项 240 / 4 项 320 / 5 项 400）并把 `scroll.x` 提到各列宽度之和以上；规则同步进 `AGENTS.md`、清单与设计文档。可被衍生项目吸收

- **图片验证码弹窗校验失败无错误提示（[infra]）**：`ImageCaptchaModal` 的 `refresh()` 内无条件 `setModalError("")`，而校验失败分支是「先写错误文案再调用 `refresh()`」，文案被立即清空，表现为验证码错误时只刷新图片、不给任何提示（登录 / 注册 / 找回密码等既有验证码流程同受影响）；改为 `refresh()` 不再清空错误文案，错误由打开弹窗与下次提交覆盖。可被衍生项目吸收

- **后台登录 e2e 断言失效（[infra]）**：`admin-login.spec.ts` 断言仪表盘出现「新闻总数」，而该文案随仪表盘重构为「系统态势总览」后已不存在，`pnpm e2e` 恒失败；改为断言稳定的页面标题（`getByRole("heading", { name: "仪表盘" })`），避免再与 KPI 文案耦合。

- **定时任务 per-tick 日志降级为 debug（[infra]）**：`shared-services/scheduler` 原在每次 `onTick` 以 `info` 记录「开始执行」与「执行完成」，每分钟任务每天写入约 2880 行心跳日志、淹没业务日志；改为 `debug` 并补充 `durationMs`（失败仍为 `error`），注册期日志保持 `info`。生产默认 `info` 下正常执行静默，`LOG_LEVEL=debug` 仍可拿到完整起止与耗时。可被衍生项目吸收

- **日志文件流级别跟随 `LOG_LEVEL`（[infra]）**：`shared-services/logger` 的文件流原硬编码 `level: "info"`，导致 `LOG_LEVEL=debug` 时 debug 日志只进开发控制台、永不落盘，与 `external-observability`「成功外部调用记 debug」及 `/admin/logs` 排障链路自相矛盾；改为文件流跟随配置级别（控制台生产仍仅 `warn` 以上），补 debug 落盘用例。可被衍生项目吸收

- **e2e 隔离库名解析修复（[infra]）**：`e2e/helpers/env.ts` 的 `E2E_DB_NAME` 在 `APP_DIR` 初始化之前求值，`loadAppEnv()` 读取 `APP_DIR/.env` 触发 TDZ 抛错并被 `try/catch` 静默吞掉，导致 `DATABASE_URL` 为空、Playwright 配置加载即 `Invalid URL`，`pnpm e2e` 完全不可用；调整声明顺序后恢复（现状全量 e2e 可跑）。可被衍生项目吸收

- **富文本编辑器占位符修复（[infra]）**：`@easyx/editor@1.1.1` 的 Placeholder 扩展生成的空段落属性名为 `data-data-placeholder`（双 `data-` 前缀），但其自带 CSS 用 `attr(data-placeholder)` 读取导致取空、占位文本不显示。该缺陷由升级 `@easyx/editor` 至 `1.1.2` 在包内修复（空段落改为单前缀 `data-placeholder`），占位符正常显示（浏览器实测）；此前在 `admin.global.css` 添加的本地覆盖 workaround 已随包升级移除。

- **错误兜底组件语义令牌化（[infra]）**：`ErrorFallback` 的 `DefaultErrorFallback`/`NotFoundFallback` 硬编码 zinc 色值换为语义令牌（`bg-background`/`text-foreground-secondary`/`bg-danger` 等）并删除注释掉的死代码，修复暗色主题下 404/错误页失控与直角风格不一致。

- **前台 locale 读取来源统一至 `context.locale` 并去冗余类型断言（[infra]）**：`getLatestNewsSFn` 原直接 `getCookie(LOCALE_COOKIE)` 重读并自行校验 `SUPPORTED_LOCALES`，与其它 SFn（`news.functions.ts`）读取 `context.locale` 的路径不一致；改为统一从请求中间件注入的 `context.locale` 读取。由于 `routeTree.gen.ts` 的 `Register.config` 增强使全局 requestMiddleware 类型流入 SFn 上下文，`context.locale` 已能推断为 `Locale`，一并移除 `getLatestNewsSFn` / `getLocaleBundleSFn` / `getVisibleConfigsSFn` 中冗余的 `(context.locale as Locale)` 断言、`context.locale || DEFAULT_LOCALE` 兜底（默认值已由 `localeMiddleware` 权威注入）与相关未用类型导入（`Locale` / `LOCALE_COOKIE` / `SUPPORTED_LOCALES`），语义行为不变。

- **locale 默认值收敛至 `localeMiddleware` 单一权威来源（[infra]）**：`router.tsx` 的 `createRouter({ context: { locale: DEFAULT_LOCALE } })` 是静态占位值（SSR 时不被改写，路由 loader 的 `context.locale` 恒为 `"zh"`），且 `__root.tsx` 的 `createRootRouteWithContext<{ locale: Locale }>` 与 `void context.locale` 均属休眠死配置；予以移除（`createRouter` 不再传 `context`，根路由改 `createRootRoute()`，loader 不再引用路由 `context.locale`）。同时 `localeMiddleware` 由盲目 `getCookie(...) as Locale` 改为 `SUPPORTED_LOCALES` 运行时校验，非法 Cookie 值回退 `DEFAULT_LOCALE`（成为 locale 默认值的唯一权威来源），并更新过时注释。`Header` 语言切换按钮改用 `LOCALE_COOKIE` / `SUPPORTED_LOCALES` / `DEFAULT_LOCALE` 常量（替换硬编码 `"lang"` / `"zh"` / `"en"`），消除魔法字符串并提升语言扩展健壮性。

- **补全前台英文种子翻译并新增完整性守卫（[infra]）**：前台大量 `t("中文")` 文案缺失英文种子（消息中心/退出登录/忘记密码/各类失败提示/分页/已读未读/重置相关等），致使英文站静默回退中文；已补齐 `i18n.seed.ts` 缺失条目，并新增 `i18n.seed.test.ts` 静态扫描守卫，自动校验前台所有 `t()` 字面量均存在于 `SEED_DATA`（en），防止后续新增文案遗漏种子。另修正 `translation.ts` / 缓存注释 / 翻译管理页占位符与「中文作为 key」约定不符的过时表述。

- **类型收窄：断言与宽泛类型收紧为可校验类型（[infra]）**：
  - JWT 载荷（`shared-services/jwt`）由 `as unknown as JwtPayload` 改为 zod schema `safeParse`，签名有效但结构非法（如 `userType` 被篡改）按无效 token 返回 `null` 并记 debug，载荷类型由 schema 派生保证单一来源。
  - `global-store` 的 context 默认值由 `{} as GlobalStoreValue` 改为 `undefined` + Provider 缺失时明确抛错（对齐 `AdminAuthProvider` / `ClientAuthProvider`，不再静默返回 undefined 字段）。
  - `admin_user` / `client_user` 更新 schema 的 `status` 由 `z.string()` 收为 `z.enum(["active", "disabled"])`——鉴权链以 `status !== "active"` 判定停用，原写法下写入任意值即静默停用账号。
  - `client-permissions` 的 `ClientPermissionDef` 由 `ReturnType<typeof definePermission>`（泛型退化为 `string`）改为从 `CLIENT_PERMISSIONS` 字面量派生：空集合时退化为通用定义以免守卫不可调用，填入权限码后 `clientPermGuard` / `hasClientPermission` 恢复字面量校验。
  - `@fsdx/ui-spa` 的 `ProTable` / `ProColumnType` / `processColumns` 去除 `any` 逃逸（默认泛型 `unknown`，行记录类型不再约束为 `Record<string, any>`），字段假设完全交回调用方列定义。可被衍生项目吸收

- **React 正确性修复（[infra]）**：
  - `ImageUpload`：临时预览的 `blob:` 地址原只在删除路径回收（上传成功后已被服务端地址取代、上传失败移除、组件卸载三条路径均泄漏）——现统一以「列表是否仍引用」为回收基准，在列表变化的 effect 中回收（此时 DOM 已提交为新地址，不会出现预览闪断），卸载时清空剩余；`onChange` 从 `setFileList` 的 updater 内移出（非纯副作用在 StrictMode / 并发渲染下会重复触发），改经 `fileListRef` 镜像计算最新列表后直接调用。
  - `I18nProvider`：`useRef(createI18nInstance(...))` 的初始化表达式每次渲染都求值并丢弃一个 i18next 实例，且 `translations` 变更而 `locale` 未变时实例不重建；改 `useMemo(..., [locale, translations])`。
  - `CodeEditor`：只在渲染时读一次 `data-theme`，主题切换后 Monaco 主题不再同步；改为 `useState` + `MutationObserver` 订阅（与 `rich-editor` 的实现对齐）。
  - `AntdStaticBridge`：渲染期写模块级 `message` / `modal` / `notification` 引用改为 `useEffect` 内写入并在卸载时清空。
  - `JsonImportButton`：`{...buttonProps}` 展开后又覆写 `onClick`，宿主传入的 `onClick` 被静默丢弃；改为内部 handler 先派发宿主的 `onClick`。可被衍生项目吸收

- **补齐守卫与工具层测试缺口**：新增 `client-auth` 中间件测试（无 token / 无效 token / 管理端 token 冒用 → 401，用户不存在 → 401，被禁用 → 403，`hasClientPermission` 命中与未命中）；`utils` 的 `bool` / `sse-client` / `use-list-query` / `use-sfn-section` 补测试（含过期响应丢弃、SSE 分片重组与错误路径）；`fieldTranslationQuerySchema`、`fileIdSchema` 补 validator 拒绝路径用例。

- **工具层与 lib 健壮性修复（[infra]）**：
  - `readSSEStream`：回调由 `void onEvent(...)` 改为 await——原写法丢弃回调 Promise，异步 reject 会变成 unhandledrejection 且无法中断消费；现回调抛错或读流异常时取消底层流并向调用方抛出，`finally` 释放 reader 锁，非法事件仍按解析失败忽略。
  - `useSfnSection`：加请求序号，`fetcher` 变更或组件卸载后在途响应作废，避免旧结果覆盖新区块状态。
  - `batch-writer.shutdown()` 复位 `timerStarted` 并在首次 flush 后补刷一轮：关闭后若仍有写入（如优雅关闭的后续步骤）能重新启动定时刷新、且首次 flush 等待窗口内进来的条目也会被补刷，否则这些条目只能靠攒满 `batchSize` 才落库、进程退出即静默丢失（定时器已 `unref`，不会拖住退出）。lib 单测同步补用例并断言新行为（原用例把丢失行为写成了预期）。
  - `task-manager`：`get` / `list` / `create` / `replayEvents` 返回快照（原返回内部可变引用，调用方可绕过 `patchState` / `setStatus` 直接改内部状态），`finish` 与 `setStatus` 合并为同一实现，`broadcast` 广播语义不变。
  - `semaphore`：删除从未被读取的 `waiters.reject` 字段，重复两处的 `"EXECUTION_BUSY"` 提为常量。
  - 验证码随机数：`int()` 由 `Math.round` 改 `Math.floor`（原区间首尾取值概率减半），paths 洗牌改 Fisher–Yates（原 `sort(() => Math.random() - 0.5)` 分布明显偏置），`ch-to-path` 的空 `RangeError` 补定位消息。
  - 日志：日志文件清理失败由 `console.warn` 改 `logger.warn`（带文件名与错误）；验证码发送成功由 `info` 降为 `debug` 且不再记录邮箱 / 手机号（PII），短信失败路径同样只记类型。可被衍生项目吸收

- **错误边界不再向终端用户透出技术文案（[infra]）**：新增 `getDisplayErrorMessage(error)`——业务 / 校验 / 鉴权错误返回服务端归一化文案（已剥离 SFn 元信息后缀），系统级错误（SQL / 堆栈 / 英文技术报错 / 未知异常）返回 `null`，由调用方渲染本地化兜底文案。前台 6 个路由错误边界（首页、新闻列表、新闻详情、登录、注册、忘记密码）与 `DefaultErrorFallback` 改用该函数，兜底文案走 i18n 并补英文种子。`DefaultErrorFallback` 的错误日志按运行端分流：客户端在 `useEffect` 中输出（渲染期打日志在并发渲染 / 重试下会重复执行），**服务端在渲染期就地输出**（SSR 不执行 effect，否则前台路由在服务端失败时不留任何日志）。可被衍生项目吸收

- **UI 包可访问性与交互修复（[infra]）**：
  - `PhotoWall`：上传区与「从文件库选择」由可点击 `div` 改为 `button`（键盘可达，鼠标 hover 反馈与直角风格保留）；移除仅用于阻断冒泡的冗余 `onClick` 包装层。
  - `FileUpload`：「从文件库选择」由 `span` 改 `button`（保留阻止冒泡，避免同时触发 Dragger 的文件选择）。
  - `permission-tags`：溢出项展开触发由 `div` 改 `button` 并补 `click` 触发，键盘用户可展开。
  - `ImageCaptchaModal`：遮罩改独立 `button`（键盘可关闭，不再与弹窗内容嵌套交互元素），弹窗根补 `role="dialog"` + `aria-modal` + `aria-label`；开场 `requestAnimationFrame` 与关闭定时器在卸载 / 立即关闭时清理，避免迟到的 `setModalVisible` 把已关闭的弹窗又设为可见。
  - `ImageCell` 补 `alt`（缺省取图片地址）；`Carousel` 补 `off("reInit")` 解绑。
  - `SelectFileModal`：打开时的加载 effect 依赖收敛为 `[open]`（改经 ref 取最新加载函数），宿主传入不稳定回调时不再每次渲染重置分页并重复拉取。可被衍生项目吸收

- **修复 CVE-2026-102989 反射型 XSS（[infra]）**：TanStack Start 的 server-function 响应处理存在未认证反射型 XSS——攻击者可构造 SFn URL，让应用以自身 origin 返回攻击者控制的 HTML，用户打开该链接即在该用户权限下执行任意 JS。影响范围 `@tanstack/react-start` 1.143.12 ~ < 1.168.60、`@tanstack/start-server-core` < 1.169.39，项目升级前解析到的 1.168.38 / 1.169.21 均落在受影响区间（官方 2026-09-30 披露）。经本次 TanStack Start 升级消除，`start-server-core` 解析至 1.169.43。**已部署实例须重新构建部署后方才生效**。可被衍生项目吸收

- **审查发现的缺陷修正（[infra]）**：
  - **外部调用链路完成日志降级**：「外部调用链路完成」写在每次链路收尾的高频路径上，由 `info` 降为 `debug`（同模块的成功调用日志已是 `debug`；`external_traces_total` / `external_call_*` 指标已聚合，不丢观测）。
  - **JWT 配置缺失 fail-fast**：`bootstrap()` 启动期断言 `JWT_SECRET` 非空，`verifyToken` / `verifyApiToken` 在密钥缺失时显式短路并记 error。此前该情形只表现为「所有人 401」，与「令牌非法」不可区分，排查成本高（实测 jose 对零长度密钥直接抛错，不存在伪造令牌路径，属可用性而非安全问题）。
  - **复述式与横幅注释清理**：删除「生成验证码 / 存入数据库 / 标记为已使用 / 按时间倒序 / 检查发送频率」类复述注释与 `{/* ── xxx ── */}` JSX 横幅共 11 处，英文分组注释（`// common` / `// KPI` / `// mock insert` 等）中文化。

### Docs

- **迁移目录链与路径常量两条通用约定补入 `AGENTS.md`（[infra]）**：① 「数据库」章节补**迁移目录链是线性的**——drizzle v1 rc 以 `drizzle/*/snapshot.json` 的 `prevIds` 组成 DAG（无 `meta/_journal.json`），新增迁移必须按生成顺序挂到链尾；从上游同步新迁移后若形成分叉（两者都以旧快照为父），必须删掉本地迁移目录并重新 `pnpm db:generate`，否则重建库会重复执行或漏执行。② 「接口约定」章节补**路径常量归 `src/constants/`**——客户端层引用不了 `#/services/**`（构建期 import-protection 拒绝），服务端与客户端共用的路径 / 取值常量一律放 `src/constants/`，服务端常量模块再转发导出。可被衍生项目吸收

- **筛选落点决策表补两种例外（[infra]）**：`admin-design` skill §2.2 把「状态类 → 列头漏斗」明确为默认落点，并补例外——① 同页筛选控件 ≥ 3 项；② 该表需横向滚动（漏斗会随列滚出可视区）；两种情形下状态改放页头与关键词并排（现状：客户端用户、管理员管理）。清单与 `docs/admin-design.md` §6.1 同步。

- **客户端主题口径修正：品牌色紫、微圆角 3px（[infra]）**：`AGENTS.md`「视觉风格与主题约定」长期落后于代码——品牌色写「前台为中性灰（文字即主色）」，圆角写「统一归零」并断言 `ssr.global.css` 的 `--radius*: 0`；而客户端（前台 + 员工门户）早已是紫色品牌（`CLIENT_THEME`，亮 `#854eca` / 暗 `#a376d7`）与微圆角（`ssr.global.css` 的 `--radius*: 3px`、门户 antd `borderRadius: 3`），归零只适用于管理端。按「代码是唯一判断依据」只修文档、不动代码（渲染结果零变化）：品牌色与圆角两条改为按端分档，并点明两份样式入口的 `@theme` 各自直接写数值、不经 `shared-tokens.css` 的 `--t-radius-*`；`derive-project` skill 的命名面清单默认值同步改为 client 紫。可被衍生项目吸收

- **管理端列表页规范文档与验收清单（[infra]）**：新增 `docs/admin-list-page.md`（分层职责 / 查询状态机 / 服务端契约 / 表体高度算法 / 图片列 / 操作列宽度 / 通用态 / 抽屉编辑 / 富文本高度）与 `.agents/checklists/admin-list-page.md`（逐项验收）；`AGENTS.md` 的「表格操作列」补齐 4 条硬规则并新增「表格列规范」一节；`.agents/skills/admin-crud` 的列表页示例去毒并补「列表页统一规范」章节；`.agents/guide.md` 补任务导航与清单索引。可被衍生项目吸收

- **日志级别语义与敏感配置加密文档（[infra]）**：`AGENTS.md`「日志约定」补充级别语义 + 一票否决判据 + 外部调用统一出口（`logExternalRequest`），并说明文件流跟随 `LOG_LEVEL`；`docs/deployment-ops.md` 补充 `CONFIG_ENCRYPTION_KEY` 与敏感配置加密说明。可被衍生项目吸收

- **SQLite 迁移指南时间戳方案改 `timestamp_ms`（[infra]）**：`db-sqlite` skill 原用 `integer({ mode: "number" })` + `$defaultFn` 承载时间戳，迫使业务层做 `Date` → `number` 全量改写；改为 `integer({ mode: "timestamp_ms" }).defaultNow()`——JS 侧保持 `Date`、DB 侧存毫秒且带 DB 级默认，写入/比较/读取/类型声明/测试断言均无需改；§7 由「Date → number 全量替换」收敛为「裸 sql 日期入参 / `db.all` 原始结果 / 字符串入参」三类人工处理，§3.2 / 3.4 / 9 / 11 / 12 同步更新。新增 §3.1.1：提供现成的 SQLite 版通用列工厂 `columns.ts`（含 `pk`/`createdAt`/`updatedAt`/`timestamps`/`softDelete`/`sortable`/`publishable`），通用列为单一改写点、无需逐表改，表文件仅需改 `pgTable`→`sqliteTable` 与业务列。迁移辅助脚本 `db-migration.ts` 的「甄别」规则新增「裸 sql 模板日期表达式插值」检查、`new Date(` 降级为「多无需改」。可被衍生项目吸收

- **项目定位重定向为「全栈开发工程基座」**：移除「内置 CMS 示例」的产品绑定叙事，改为强调全栈开发工程基座定位，CMS 降为支撑能力；业务示例收敛为单一 news（新闻），其余模块（dict / file / file-explorer / messages / config / translations / track / operation-logs / ai-providers / ai-rich-editor / demo）统一归入基建能力。同步更新 `AGENTS.md`、`README.md`、`docs/architecture-overview.md`、`docs/project-ecosystem.md`、`docs/ai-rich-editor.md`、上游同步/国际化 skill 与客户端可见产品文案（首页/关于页、i18n.seed、e2e 断言、i18n 单测、管理端导航分组标签），文案统一改为「全栈开发工程基座」口径。

- **AGENTS.md 包边界与说明补充**：结构树、README 链接清单与「新增共享逻辑」纳入 `@fsdx/ai-rich-editor`（AI 富文本工作台）；Server Function 章节明确「无入参 SFn（零参调用）可省略 `validator`」豁免，与现有零参 SFn 实践对齐。

- **文档统计计数硬编码与 doc-facts 机制移除（[infra]）**：正文不再硬编码易漂移的统计计数（表数 / 权限码数 / 缓存实例数 / skill 数 / schema 文件数），一律指向代码（`src/db/schema/`、`src/permissions/`），设计文档（`database-design` / `auth-permission-model`）仅保留解释性分组说明；删除 doc-facts 全套（`app/scripts/{doc-facts,gen-doc-facts,check-doc-facts}.ts` + `docs/generated/` + `doc:gen` / `doc:check` 脚本，根 `package.json` 的 `check` 移除 `doc:check`），文档体系收敛为「事实在代码、文档只解释」，同步更新 `documentation-architecture`、`db-sqlite` / `db-mysql` skill 与命令并清理迁移流程中的 doc-facts 引用。可被衍生项目吸收

- **文档偏移治理：历史性描述与路径漂移清理**：以当前代码为事实源全量比对文档，剔除描述旧状态的措辞与失效路径——
  - `README.md` 的 `@fsdx/lib` 描述去掉已下沉至 `src/shared-services/` 的 logger/jwt/ai/mail/sms；子包表补 `@fsdx/ai-rich-editor`；缓存行改为「以代码为准，部分位 `src/services/`、部分位 `src/shared-services/`」
  - `docs/database-design.md` 的 `message` 表列 `recipient_type/recipient_id` 改为 `user_type/user_id`（对齐已发布 Breaking），补全新表 `user_config`（表总览 + ER），`operation_log` 列名描述修正为 camelCase `operatorType`
  - `docs/auth-permission-model.md` 删除不存在的 `packages/lib/src/infra/jwt` 引用（JWT 在 `src/shared-services/jwt`）、修正 `match-permission` 实际路径、`ai` 权限补 `provider`
  - `docs/cache-system.md` 修正 `@fsdx/lib/cache` 实际路径（扁平结构，无嵌套 `cache/cache/`）
  - 三份包 README（`ui-spa`/`ui-ssr`/`ai-rich-editor`）的 `../core/README.md` 死链改为 `../lib/README.md`；`lib/README.md` 内 i18n/ai 路径修正为 `src/shared-services/`
  - `.agents/guide.md`、`docs/documentation-architecture.md` 文档清单去除硬编码数量；路由树补 `ai-providers`；缓存位置引用统一补 `src/shared-services/`；`project-ecosystem.md` 去旧包名「core 基础设施」表述

- **`ai-rich-editor` 文档归口包 README（[infra]）**：`docs/ai-rich-editor.md` 属组件级方案，改为合并进 `@fsdx/ai-rich-editor/README.md`（单一事实来源，贴近代码），删除独立 docs 文件；`docs/` 与 `README` 文档表仅经子包 README 索引，不再单独维护。合并时剔除原 docs 中的「演进记录」历史流水（由 CHANGELOG v2.0.0 承载），并把布局结构 / 对话状态 / 预览沙箱安全边界补进包 README；`documentation-architecture` 明确「组件/包级 API 与方案详解归各包 README，docs/ 仅作索引，不重复维护」。

- **新增国际化架构文档（[infra]）**：新增 `docs/i18n.md`（平台机制类），面向人类阅读——含两层翻译模型（`ui_translation` / `content_translation`）、语言检测与 SSR 加载时序、服务层关键文件、缓存与写路径（懒加载缓存/原子 upsert/批量导入）、实体翻译接入、管理端维护与扩展新语言要点；并挂入 README「文档」索引、architecture-overview「相关文档」与文档体系清单、`.agents/guide.md` 任务导航，i18n skill 增加指向该文档的链接。

- **文档事实同步与判据澄清（[infra]）**：
  - **版本号纠偏**：drizzle 版本号 6 处（AGENTS 技术栈表与「数据库」章节、db-sqlite 与 db-mysql skill）由 `1.0.0-rc.4` 更正为实际依赖的 `1.0.0-rc.6`；删除 `docs/admin-design.md` §6.1 中逐字重复的「两种例外」段落。
  - **AGENTS「Server Route 例外」改为按类别判定**：原文枚举 5 个端点、与实际 10 个不符，现描述为「文件读取 / 下载、流式响应、指标与健康检查、开放 API、CSV 导出」五类并列出全部实际端点，命中类别的端点不再需要回改规则文本。
  - **`-mods/` 约定补例外**：明确 `__tests__/` 是唯一允许的子目录（测试约定要求与被测模块同目录），并写明 hook 文件名同样 kebab。
  - **判据自洽性**：admin-design skill 措辞统一为「两种例外」并补机制文档链接；db-schema skill 的列名规则改为「多词 / camelCase 必须显式传列名，单字同名列可省」，消除与同文件示例、陷阱表的自相矛盾。
  - **拆分后路径引用同步**：`docs/auth-permission-model.md` 的服务文件表与 `client-dept.cache.ts` 的「唯一操作者」注释改指新的实现文件。

### 依赖升级

- `@easyx/ai-rich-editor@0.1.0`、`@easyx/image-toolkit@0.1.0`：新增依赖，替代仓库内 `@fsdx/ai-rich-editor` / `@fsdx/image` workspace 包（发布自独立仓库）。

- `@easyx/ai-rich-editor` `^0.1.0` → `^2.0.0`、`@easyx/image-toolkit` `^0.1.0` → `^1.0.0`：均为破坏性变更，接入改造见 Refactor。

- `@easyx/editor` `^1.1.2` → `^2.0.0`：破坏性变更仅为公开类型命名收敛（`EasyxEditorOptions` → `EditorOptions`，其余 `ThemeType` / `ContentType` / `EventHandler` 等同理），`createEditor` API、选项字段、CSS 变量与 DOM 类名均不变；`@fsdx/ui-spa` 的 `RichEditor` 包装层同步改名，peer / dev 依赖一并升级。

- **TanStack Start 升至 1.0 稳定版：`@tanstack/react-start` `^1.168.38` → `^1.169.2`**：官方 1.169.0（2026-10-12）是自 RC 转正的第一个稳定版，项目原版本停留在 RC 长尾（1.168.38，2026-08-06），本次跨 60 个 patch 补齐，含上述 CVE 修复。传递依赖同步前移：`@tanstack/start-server-core` 1.169.21 → 1.169.43、`start-plugin-core` 1.171.29 → 1.171.53、`start-client-core` 1.170.17 → 1.170.37、`router-core` 1.171.18 → 1.171.37。
  - 直接依赖同步：`@tanstack/react-router` `^1.170.21` → `^1.170.44`（`pnpm-workspace.yaml` catalog 单一事实来源同步）、`@tanstack/router-plugin` `^1.168.26` → `^1.168.46`、`@tanstack/react-router-devtools` `^1.167.1` → `^1.167.2`、`@tanstack/react-router-ssr-query` `^1.167.1` → `^1.167.3`；`vite` `^8.2.1` → `^8.3.4`、`nitro` `3.0.260610-beta` → `3.0.260903-beta`。
  - **RC 迁移指南逐条核验，无需改码**：Vite 8 要求已满足；被移除的 `useSession` / `.inputValidator()` / `@tanstack/nitro-v2-vite-plugin` 三项项目均未使用（`vite.config.ts` 早已是 `nitro/vite` 的 `nitro()`）；`src/server.ts` 的 `createServerEntry` 默认错误转换模式不变；`getRequestHeader` 空值改返回 `''` 与 `middleware/request-id.ts` 的 `!raw` 判定语义等价；`sendContext` 缺省 `undefined` 未使用；`set-cookie` 语义收紧不受影响（cookie 走 `setCookie`，`setResponseHeader` 仅写 `x-request-id`）；错误边界已用 `instanceof Error` 窄化，不受 router 侧 error 类型转 `unknown` 影响。
  - **行为变更回归点**：response helper 覆盖返回的响应（状态码以 helper 为准）、序列化 SFn 回复剥离 `Location` / `Content-Encoding` / `Content-Length`、request middleware 抛错改为带消息下发客户端且状态码不再恒为 500（覆盖 CSRF 失败路径）、非法百分号编码路径改 400、server route handler 与路由中间件改取 router 解码后的 pathname。
  - vite 8.3（rolldown 1.2.13）新增 `MODULE_LEVEL_DIRECTIVE` 诊断：构建输出出现 321 条第三方包（antd / @ant-design/icons / lucide-react 等）`"use client"` 提示，属诊断增强、构建仍成功，后续如需静音须在 `vite.config.ts` 按来源过滤。

- **批量升级 patch + minor 依赖**：
  - catalog（ui-ssr / ui-spa 的 peer 走 catalog，一处改动全仓生效）：`react` / `react-dom` `^19.2.8` → `^19.3.1`、`antd` `^6.5.3` → `^6.6.6`、`i18next` `^26.3.6` → `^26.4.5`、`monaco-editor` `^0.56.0` → `^0.57.0`、`dayjs` `^1.11.21` → `^1.11.23`、`@ant-design/icons` `^6.3.2` → `^6.3.4`
  - 运行时：`zod` `^4.4.3` → `^4.6.7`、`lucide-react` `^1.29.0` → `^1.57.0`、`pg` `^8.22.0` → `^8.23.1`、`pino` `^10.3.1` → `^10.4.0`、`pino-pretty` `^13.1.3` → `^13.2.0`、`jose` `^6.2.8` → `^6.2.12`、`react-i18next` `^17.0.11` → `^17.0.16`、`zustand` `^5.0.14` → `^5.0.15`、`sonner` `^2.0.7` → `^2.0.8`、`@radix-ui/react-slot` `^1.3.3` → `^1.5.0`（ui-ssr）、`tailwind-merge` `^3.6.0` → `^3.7.0`（lib）
  - TanStack 非 Start 系列：`@tanstack/react-form` / `react-form-start` `^1.33.3` → `^1.33.5`、`react-devtools` `^0.10.9` → `^0.10.13`
  - 工具链：`vitest` `^4.1.10` → `^5.0.4`（engines 与 peer vite 均满足，两个 vitest 配置无需改动）、`@biomejs/biome` `2.5.7` → `2.5.15`、`@playwright/test` `^1.62.1` → `^1.64.1`（升后需重装 chromium 二进制）、`jsdom` `^30.0.1` → `^30.1.2`、`@vitejs/plugin-react` `^6.0.5` → `^6.1.2`、`@tanstack/devtools-vite` `^0.8.3` → `^0.8.5`、`tsx` `^4.23.9` → `^4.23.15`、`@testing-library/react` / `@testing-library/dom` / `@tailwindcss/typography` / `@types/nodemailer` / `@types/pg` 小版本
  - **`@types/node` `^24.13.3` → `^24.19.2`（仍留在 24 线，与部署镜像 `node:24` 对齐）**：该版本把 `node:perf_hooks` 的事件循环延迟直方图类型 `IntervalHistogram` 更名为 `ELDHistogram`，`services/system-metric/system-metric.collect.ts` 的类型引用改由 `ReturnType<typeof monitorEventLoopDelay>` 衍生，与类型名解耦
  - **配套适配**：`@tanstack/react-devtools` 0.10.13 的 Workbench 会在 dev 页面注入含 `<header>` / `nav` 的面板结构，e2e 原按标签定位的 `locator("header")` 因此命中两个元素而报 strict mode violation；前台 `components/client/Header.tsx` 的 `<header>` 补 `data-testid="site-header"`，`front-home` / `front-header` / `front-login` / `front-register` / `front-forgot-password` 五个 spec 改用 `getByTestId("site-header")` 定位
  - 邮件与 env 加载：`nodemailer` `^9.0.4` → `^10.1.1`（10.0.0 起要求 Node 20+，部署镜像 `node:24` 满足；迁移到 TypeScript 并同时提供 ESM / CJS 双构建，类型随包自带，`@types/nodemailer` 因此冗余并移除，`shared-services/mail` 的 `createTransport` / `Transporter` 用法无需改动）、`dotenv` `^17.4.2` → `^18.0.8`（移除的是 preload 与 `.env.vault` 支持，项目仅在 `drizzle.config.ts` 与 `db/migrate-cli.ts` 显式调用 `config()`，不受影响）

- **AI 栈四包联动升级**：`@tanstack/ai` `^0.52.2` → `^0.69.0`、`@tanstack/ai-openai` `^0.22.3` → `^0.30.0`、`@tanstack/ai-react` `^0.23.0` → `^0.30.4`、`openai` `^6.49.0` → `^7.34.0`（`ai-openai@0.30.0` 依赖 `openai@^7.30.0`，四包须同步）。
  - **适配**：`chat({ stream: false })` 自 0.69 起返回 `ChatResult`（含 `text` 与 `chunks`）而非裸字符串，`shared-services/ai/ai.server.ts` 的 `completeText()` 改为解构取 `text`，单测 mock 同步调整；`ai.reasoning-adapter` 重写的 `extractReasoning` 与 `OpenAICompatibleChatAdapter` 泛型签名不受影响。
  - **单实例约束**：外部包 `@easyx/ai-rich-editor@2.0.0` 自身钉了 `@tanstack/ai-react` `^0.23.0`（其最新版仍如此），与宿主统一到 0.30.4 才能在浏览器侧保持 AI 栈单实例，故在 `pnpm-workspace.yaml` 增 `overrides` 覆盖该子依赖；已核对其产物仅使用 `useChat` / `createChatHook` / `@tanstack/ai-react/ui` / `partsComponents`（0.30 均保留），且未使用 0.30 移除的 `remarkPlugins` / `rehypePlugins` / `disableDefaultPlugins`。**`ai-rich-editor` 发布支持 0.30 的版本后应移除该 overrides**。
  - 升级后 `pnpm peers check` 无 peer 告警，lockfile 中 `@tanstack/ai` / `ai-react` / `ai-openai` 各仅一份。

- **依赖漏洞审计结果（记录，本轮未修复）**：以官方源执行 `pnpm audit --registry=https://registry.npmjs.org`（npmmirror 无 audit 端点），报出 25 条 advisory 折合 13 个包，经产物核对（`app/.output`）后分两类。
  - **进入生产产物 3 个**：`ini` 1.3.5（high，`@alicloud/dysmsapi20170525 > credentials`，修复版 ≥1.3.6）、`fast-copy` 4.0.3（moderate，`pino-pretty`，≥4.1.0，见 `_libs/fast-copy.mjs`）、`moment` 2.30.1（moderate，`@alicloud/dysmsapi20170525 > @darabonba/typescript`，≥2.31.0，产物中未见 `moment-timezone`，可能已 tree-shake）。
  - **仅开发 / 构建期，不进产物 10 个**：critical 的 `seroval` 1.5.4（devtools → solid-js；产物内 seroval 为 1.6.9，已是修复版）与 `shell-quote` 1.8.4（devtools-vite → launch-editor）；high 的 `js-yaml` 4.2.0、`browserslist` 4.28.2、`devalue` 5.8.1；moderate 的 `baseline-browser-mapping`、`postcss-selector-parser` 6.0.10；low 的 `esbuild` 0.28.0（仅该版本命中区间）、`dompurify` 3.4.15。
  - 均为既存传递依赖问题，非本轮依赖升级引入；后续如需处置，可用 `pnpm-workspace.yaml` 的 `overrides` 统一提升（其中 `postcss-selector-parser` 跨 major 6→7，需单独评估）。

- **补丁 / 次版本批量升级**：catalog 侧 `antd` `^6.6.6` → `^6.7.3`、`@tanstack/react-router` `^1.170.44` → `^1.171.0`、`@easyx/editor` `^2.0.0` → `^2.1.0`、`monaco-editor` `^0.57.0` → `^0.58.0`；运行时与工具链：`@tanstack/react-start` `^1.169.2` → `^1.170.1`、`router-plugin` `^1.168.46` → `^1.170.1`、`react-router-devtools` `^1.167.2` → `^1.167.5`、`react-form` `^1.33.5` → `^1.33.6`、`react-devtools` `^0.10.13` → `^0.10.15`、`devtools-vite` `^0.8.5` → `^0.8.7`、`tailwindcss` / `@tailwindcss/vite` `^4.3.3` → `^4.3.5`、`jose` `^6.2.12` → `^6.3.0`、`nodemailer` `^10.1.1` → `^10.6.4`、`openai` `^7.34.0` → `^7.71.0`、`vite` `^8.3.4` → `^8.4.1`、`vitest` `^5.0.4` → `^5.1.2`、`@vitejs/plugin-react` `^6.1.2` → `^6.3.1`、`cron` / `dotenv` / `zustand` / `@radix-ui/react-slot` / `tailwind-merge` / `@types/react` 小版本
  - `@ant-design/cssinjs` **不升版本，改回并锁定 `~2.1.2`**（原 `^2.1.2` 在本次批量升级中会被拉到 2.2.0）：antd 6.7.3 声明 `~2.1.2`、`@ant-design/cssinjs-utils` 声明 `^2.1.2`，不锁定即解析出两份实例，`StyleProvider` 的 `layer` 上下文随实例分裂，antd 部分样式（`es/theme/internal`、`useResetIconStyle`、config-provider 的 `layer` 判定）退回非分层样式表 —— 非分层 CSS 优先级高于所有 `@layer`，Tailwind 工具类将来会压不住。2.1.2 是唯一同时满足两处声明区间的版本，故在 `pnpm-workspace.yaml` 加 `overrides` 硬锁（项目未使用 2.2.0 新增的 `useCSSVarRegister.preserve` / `util.isNumber`）
  - `lucide-react` `^1.57.0` → `^1.88.0`：跨 32 个 minor，导出名 6455 个逐一比对**零移除**（新旧名以别名共存），项目在用的 11 个图标无需改动
  - `@playwright/test` `^1.64.1` → `^1.65.2`：升级后须重装 chromium 二进制（`pnpm --filter @fsdx/web exec playwright install chromium`）
  - `nitro` `3.0.260903-beta` → `3.0.261103-rc`、`@biomejs/biome` `2.5.15` → `2.6.10`：钉死版本，手动改号；两者均带出配套适配（见下）

- **`@types/node` `^24.19.4` → `^26.6.11`，部署镜像同步 `node:24` → `node:26`**：Dockerfile 的 builder / runner 两阶段与 `docs/deployment-ops.md` 一并前移，类型与运行时重新对齐到同一大版本（上一轮「类型留在 24 线对齐 node:24」的口径作废）；`tsc --noEmit` 无新增错误（`IntervalHistogram` → `ELDHistogram` 的类型名解耦在上一轮已完成）。

- **drizzle-orm / drizzle-kit `1.0.0-rc.4` → `1.0.0-rc.6`**：rc.6 要求 snapshot 采用新格式（`version` 8 → 10，新增 `"type": "diff"`，不再内嵌完整 `ddl` 全量快照），存量 10 个迁移的 `snapshot.json` 经 `drizzle-kit up` 就地升级（纯格式重排，`migration.sql` 未动）。
  - 升级后 `pnpm db:generate` 报 `No schema changes`，证明 rc.6 对现有 schema 的解析与最后一次迁移一致；`pnpm dev` 启动时 bootstrap 的 `runMigrations()` 在存量开发库上执行通过。
  - **升级动作**：衍生项目切到 rc.6 前须先跑 `drizzle-kit up`，否则 `db:generate` 直接报 `snapshot.json is not of the latest version`。

- **`i18next` `^26.4.5` → `^27.2.11`、`react-i18next` `^17.0.16` → `^18.0.3`**：SSR 每请求新建实例、`resources` 经 init options 传入的既有写法无需改动；单测与 e2e 全绿。
- `jsdom` `^30.1.2` → `^31.0.1`（仅测试环境）；`@alicloud/dysmsapi20170525` `^4.6.0` → `^5.1.0`：`SendSmsRequest` 构造与响应体读取的类型签名不变，`tsc` 通过，真实下发需在生产渠道验证。

- **AI 栈暂不升 1.x（决策记录）**：`@tanstack/ai` / `ai-react` / `ai-openai` 最新线已到 1.x，但外部包 `@easyx/ai-rich-editor@2.0.0`（当前 latest）内部经 `createChatHook` 调用 `useChat()` 时未传 `threadId`，而 ai-react 1.x 的 `ChatClient` 强制要求 `threadId` 非空 —— 实测页面抛 `ChatClient: threadId is required (a non-empty string)` 并落入错误边界。宿主无法干预包内调用，故保持 0.x 已验证组合（`ai ^0.69.0` / `ai-react ^0.30.4` / `ai-openai` 钉 `0.30.0`），前置条件记在 `pnpm-workspace.yaml` 的 overrides 注释里。
  - `@tanstack/ai-openai` 由 `^0.30.0` 收为精确 `0.30.0`：0.30.1 起要求 `@tanstack/ai ^0.70.0`，与 `ai-react@0.30.4` 的 `^0.69.0` 互斥（否则 `pnpm peers check` 告警）。

- **构建期静态资源隔离（新增 `stripSsrStaticAssets` vite 插件）**：nitro 升到 rc 后，非 client 环境的构建会把 `new URL('./engine/magick.wasm', import.meta.url)` 这类浏览器资源一并 emit 到 `.output/server/assets/`（beta 不 emit），使服务端产物凭空多出 14 MB wasm，破坏「`.output/server` 不得出现 `.wasm`」的既有约定与回归检查点。插件在非 client 环境丢弃 `.wasm` 产物：浏览器侧仍由 client 环境产出同名副本到 `.output/public/assets/`，服务端从不读该文件（public 资源经 `#nitro/virtual/public-assets` 按 public 路径寻址）。

- **Biome 2.6 配置与规则适配**：`biome.json` 经 `biome migrate` 升级（`$schema` 2.5.7 → 2.6.10、`linter.rules.recommended: true` → `preset: "recommended"`）；新规则 `noComponentHookFactories` 命中两处 —— 测试内的 `Consumer` 组件提到模块层，`ai-rich-editor.tsx` 的懒加载宿主改为「组件定义在模块层 + 包体经 props 注入」（规则允许的高阶组件形态，同时保留 `ClientOnly` + 动态 `import()` 隔离）；`useOptionalChain` 4 处按建议改写为可选链。

- `pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude` 随版本前移同步（`@easyx/editor@2.1.0`、`@tanstack/react-start@1.170.1`、`start-plugin-core@1.173.1`、`i18next@27.2.11`、`lucide-react@1.88.0`、`openai@7.71.0`、`@playwright/test@1.65.2` 等），移除已不再存在的 `@tanstack/ai@0.52.2`。

### Breaking Changes

- ⚠️ **基座剥离业务域**：表单引擎、审批、报表、待办与工作日历不再属于本仓库基座——`packages/form-engine`、`packages/approval`、`@fsdx/lib/workday` 及对应服务端目录、门户业务页、SFn、表定义、开放 API 业务端点全部移除，改由业务分支（衍生项目）承载。
- ⚠️ **迁移基线重置**：`app/drizzle/` 仅保留一条 baseline，已部署实例的 `__drizzle_migrations` 与新基线不匹配——基座只面向新库，已有实例需在部署侧标记基线或重建库。

- **⚠️ 运行时要求升至 Node 26，drizzle snapshot 换新格式（[infra]）**：Dockerfile 的 builder / runner 两阶段镜像 `node:24-slim` / `node:24-alpine` → `node:26-slim` / `node:26-alpine`，`@types/node` 同步到 26 线，部署环境须提供 Node 26 运行时；切到 drizzle `1.0.0-rc.6` 后，`drizzle/` 下的历史 `snapshot.json` 必须先经 `drizzle-kit up` 升级（`migration.sql` 与已应用迁移记录不受影响）。可被衍生项目吸收

- **⚠️ `app/src` 客户端层独立成 `client/`，其余目录回到 `src/` 根（[infra]）**：客户端相关代码（`routes` / `components` / `styles` / `assets` / `theme` + 新增 `client/sfns` / `client/track`）一律在 `#/client/*` 下；服务端与共享代码平铺 `src/` 根，别名恢复无层级前缀——`#/services/*`、`#/shared-services/*`、`#/db`、`#/middleware/*`、`#/utils/*`、`#/constants`、`#/types/*`、`#/permissions/*`，路由为 `#/client/routes/*`（原 `#/routes/*`）。`#/*` → `./src/*` 的别名映射本身不变。可被衍生项目吸收
  - **迁移范围**：约 1100 处 `#/` 静态 import + 175 处 `vi.mock("#/...")` 字符串 + 8 处动态 `import("#/...")` + 5 处 `?url` / `?inline` 资源导入；手写相对 import 无需改动（实测 446 处全部是模块内引用，无一条跨原顶层目录边界）。
  - **SFn 与埋点 SDK 归属变化**：SFn 不再留服务端目录——跨页面共享进 `src/client/sfns/`，页面专属进 `routes/**/-mods/`；客户端埋点 SDK（`track.ts` 等）迁 `src/client/track/`。按文档路径找文件的流程需同步更新（本次同步 32 个文档、约 450 条路径引用，`CHANGELOG` 与 `docs/archive/` 按规范保留原样）。

- **⚠️ 删除 `logExternalRequest` / 旧 `observeExternalStream`（[infra]）**：外部调用观测改为「落库 + 链路 + 重试」体系，旧 API 不再存在
  - **替代关系**：`logExternalRequest(input)` → `recordExternalCall({ ...input, success, duration, status, error })`；`observeExternalStream(stream, opts)` 名称不变但入参改为 `ExternalCallOptions`（`system` + `operation` + `kind`，不再有 `requestType` / `path` / `extra`）；新增调用应优先用 `externalFetch()`。
  - **字段语义变化**：`operation` 取代 `path` 且必须是代码常量（它是指标标签，拼动态值会打爆时间序列基数）；附加信息从 `extra` 改为 `metadata`（只进日志，不入库）。
  - **指标标签变化**：`external_calls_total` 由 `{system,outcome}` 变为 `{system,operation,outcome}`，且 `outcome` 取调用最终状态（`success` / `failed` / `dead` / `skipped` / `canceled`，不再有 `error`）；既有仪表盘/告警规则需同步调整。
  - **升级动作**：执行迁移（新增 4 张表，纯增量，不改既有表）；启动后 `ensureExternalTargetPresets()` 会补齐 `ai` / `push.*` / `demo.mock` 档案（已存在的档案保留管理员调参结果）；下游项目若自定义过外部调用点，按上述替代关系改写并声明 `replay.mode`。

- **⚠️ 通知外发链路的破坏性替换（[infra]）**：升级后必须重新配置渠道，否则验证码与找回密码不可用
  - **删除 12 个系统配置项**：`smtp_host` / `smtp_port` / `smtp_secure` / `smtp_user` / `smtp_pass` / `smtp_from` / `sms_provider` / `sms_aliyun_access_key_id` / `sms_aliyun_access_key_secret` / `sms_aliyun_sign_name` / `sms_aliyun_template_code` / `notify_enabled`（迁移内附带一次性 `DELETE`）；新增 `ops_notify_recipients`
  - **删除表与模块**：`user_config` 表（唯一内容 `notify_channels` 随之消失）、`services/user-config`、`shared-services/{mail,sms,notify}`、前台「通知渠道设置」组件与管理端同名弹窗；用户级自填 webhook / 机器人端点**能力一并取消**（端点属渠道，须由管理员在渠道管理配置，避免服务端主动请求用户可控 URL 的 SSRF 面）
  - **`message.type` → `message.category`**：迁移按 rename 处理，取值收敛为 `system` / `notification` / `ops`；`constants/message-types.ts` 更名 `constants/message-categories.ts`
  - **升级动作**：登录后到「推送 → 渠道管理」填写 SMTP（与短信，如需要）并启用渠道；`user_config` 里的历史外发端点配置不迁移

- ⚠️ **`/api/ai-chat` 协议变更与两个外部包大版本升级（[infra]）**：`/api/ai-chat` 由 TanStack AI AG-UI SSE 改为 OpenAI Chat Completions 兼容（入参 `{ messages, stream }`，出参厂商原始 SSE + `[DONE]`；厂商经 `?providerId=` 透传），下游若有自定义消费方需同步改造；`@easyx/ai-rich-editor` 升至 2.x（`endpointUrl` / `requestMeta` / `config.notify` → `chat` / 顶层 `onNotify`）、`@easyx/image-toolkit` 升至 1.x（`ImageEditorModal` 移除，改为宿主弹窗 + `ImageEditor`）。

- ⚠️ **仓库内 `@fsdx/ai-rich-editor` / `@fsdx/image` 包移除（[infra]）**：改由独立发布的 `@easyx/ai-rich-editor` / `@easyx/image-toolkit` 提供，下游同步需替换依赖与 import（`@fsdx/image` → `@easyx/image-toolkit`、`@fsdx/image/admin` → `@easyx/image-toolkit/ui`、`@fsdx/ai-rich-editor` → `@easyx/ai-rich-editor`），删除本地包目录与 `Dockerfile` 中的对应 `COPY packages/*/package.json` 行；AI 富编辑器宿主页面需改为 `ClientOnly` + 动态 `import()` 引入。

- ⚠️ **移除 `@fsdx/ui-spa/sfn-helpers`（[infra]）**：`safeSfnCall` / `unwrapSfn` 由 `#/utils/sfn-error` 的 `callSfn` / `sfnUnwrap` 取代（客户端调用统一经该模块）。

- ⚠️ **消息模块字段统一命名（[infra]）**：`message` 表列 `recipient_type/recipient_id` 重命名为 `user_type/user_id`；对应 SFn 入参 `recipientType/recipientIds` 改为 `userType/userIds`，管理列表返回字段 `recipientName` 改为 `userName`。

- ⚠️ **移除 `news` 的创建 / 编辑路由页（[infra]）**：`/admin/news/create` 与 `/admin/news/$id/edit` 不再存在（新建与编辑统一在列表页抽屉内完成），旧书签 / 浏览器历史访问将 404；`news` 列表页的「快速编辑」入口由「编辑」（同一抽屉）取代。

- ⚠️ **`@fsdx/ui-spa/table` 导出与语义变更（[infra]）**：`ProTable` 在页面骨架内会继承注入的表体高度（显式 `scroll.y` 仍优先）；`TableOperate.Delete` 不再捕获并提示错误（改由调用方 `callSfn` / `sfnUnwrap` 统一出口，调用方需保证 `onConfirm` 不抛出未处理的 rejected promise）；新增 `SortOrderCell` / `PublishSwitchCell` / `StatusTag` / `ImageCell` / `TableHeightProvider` / `useTableBodyHeight` / `useTableHeight` / `withDisabledReason`。

- ⚠️ **列表查询参数统一设界（[infra]）**：`listSchema` 基座的 `page` 要求 ≥ 1、`pageSize` 限制在 1–100；原先自行传入越界分页参数的调用方需按上限收敛。

- ⚠️ **`@fsdx/lib` 移除 `./error-utils` 与 `./captcha` 两个 subpath（[infra]）**：两者均不满足 lib 的「可原样移植」准入判据。`error-utils` 迁至 `#/utils/error-utils`（下游改 import 路径即可，注意 `sanitizeError(error, isDev)` 的 `isDev` 为必填）；`captcha` 并入 `app/src/services/captcha`（属服务端专属能力，下游需把验证码生成并入自身 `services/captcha`，并把 `opentype.js` / `@types/opentype.js` 依赖从 lib 转入应用包，同时把 `opentype.js` 加入客户端 import-protection 拒收清单）。

- ⚠️ **管理端页面骨架与筛选 API 变更（[infra]）**：`AdminTableToolbar` 与 `PublishedFilter` 移除（状态类筛选改用列头漏斗，页头筛选改用 `AdminListPage` 的 `filters` + `AdminFilters`，`toolbar` prop 不再存在）；`FORM_DRAWER_WIDTH.full` 由 `"40%"` 改为 `"60%"`（含富文本 / 图片墙的抽屉变宽）；`docs/admin-list-page.md` 与 `.agents/checklists/admin-list-page.md` 删除，改由 `admin-design` 三件套（skill / docs / checklist）承载。

## [v2.0.0] - 2026-09-04

### Features

- **`@fsdx/ai-rich-editor` 样式作用域化（[infra]）**：AI 生成片段顶层的内嵌 `<style>` 全局选择器直接注入正文会污染宿主全局样式；在「应用到编辑器」/`autoApply` 时刻由包内 `scopedRichContent` 给片段根注入作用域前缀（编辑器实例创建时 `generateScopePrefix` 生成一次并一直沿用）并改写 `<style>` 内选择器为 `.{prefix} …`，产物自带 scope 前缀，宿主直接当作 HTML 引入（`dangerouslySetInnerHTML`）即不污染全局，端侧零处理；system prompt 收紧为内联优先 + 禁用 `body`/`*`/`:root`/`html` 全局选择器；预览 iframe 与新窗口直接使用该 `value`，所见即所得。

- **AI 多厂商适配（OpenAI 协议）**：
  - **配置重构**：`ai_base_url`/`ai_api_key`/`ai_model` 三键删除，收敛为单 JSON 配置 `ai_providers`（对象形式：`{ [厂商id]: { name, baseUrl, apiKey, default?, models } }`，键为厂商 id，每个厂商可挂多个模型并携带能力位；`json` valueType，管理端「AI设置」分组）；支持同时挂 DeepSeek/Moonshot/Qwen/本地 vLLM 等多个 OpenAI 兼容厂商并指定默认
  - **模型能力位**：每个模型支持 `name`/`default` 及能力位 `contextLimit`/`outputLimit`/`jsonOutput`/`toolCalls`/`reasoning`/`input`/`output`；声明了 `reasoning`/`jsonOutput`/`toolCalls`/`input` 的模型映射为 TanStack AI `createModel(name, { input, features })`，零能力位走裸字符串（乐观默认，零回归）；`contextLimit`/`outputLimit`/`output` 为项目自身元数据，预留给 UI 展示与裁剪/成本统计
  - **`shared-services/ai` 升级**：`ai.provider.ts` 提供 `readProviders`/`resolveProvider`/`resolveModel`/`getAiProvider(providerId?)`/`getAiAdapter(providerId?, modelId?)`（按「厂商 id + 配置指纹」缓存的跨 bundle `Map`，多厂商互相隔离）；`ai.server.ts` 的 `streamAiChat`/`completeText` 增加 `providerId?`，缺省走默认厂商
  - **兼容迁移**：`readProviders()` 对首版数组存量数据做一次性迁移（`id` 取自元素 `id`，`model` 归一化为 `models`），旧部署无需手工改库
  - **专用「AI 厂商」管理页**：新增 `/admin/ai-providers`（antd 表格 + 弹窗表单，读写 `ai_providers` 键，无新增 DB 表）+ 权限 `ai:provider`（`AI_PROVIDER_MANAGE`）+ 系统管理菜单项；同步 `doc:gen` 权限清单
  - **调用侧厂商选择**：`@fsdx/ai-rich-editor` 新增 `requestMeta` prop（合并进 `sendMessage` 的 `forwardedProps`），`/api/ai-chat` 读取 `forwardedProps.providerId`；demo（`/admin/demo/ai`、`/admin/demo/ai-rich-editor`）加厂商下拉
  - AI 翻译走默认厂商（`completeText` 不传 `providerId`）

- **`@fsdx/ai-rich-editor` 优化（fragment-only 定位 + 配置归拢 + 本地打包）**：
  - **定位收敛为 fragment-only**：删除 `AiChatMode` / `AiRichEditorProps.mode` / `AiChatRequest.mode` / 顶栏「片段-完整文档」切换，只输出 HTML 内容片段（另一种形态的富文本）；app 宿主 adapter / ai-chat 服务不依赖 `mode`，不受影响
  - **提示词重写**：默认 system 提示词按富文本片段定位重写（强调「只输出 body 内部片段、不输出整页文档」），删 `MODE_PROMPT_DESCRIPTIONS`，`buildDefaultSystemPrompt()` 去掉入参
  - **新增 `previewHead` 附加代码注入**：`config.previewHead` 一段原始 HTML 原样注入预览文档 `<head>`（如预置全局样式/脚本），`buildPreviewDocument(html, previewHead?)` 支持
  - **配置归拢到 `config` + 设置面板**：包配置项统一收拢到 `config` 属性（`autoApply`/`systemPrompt`/`previewHead`/`notify`），`adapter`/`value`/`onChange`/`height` 保持顶层；顶栏新增「设置」按钮 → antd 抽屉面板，编辑保存后生效并经 `onConfigChange` 回写宿主以持久化；提示词展示区分「自定义」与「内置默认」（生效 Tag + 只读折叠模板）
  - **可分离性与体验**：补 `react`/`react-dom` peer 与测试 devDeps；Monaco 改本地打包并**仅启用 html/css/js**（`editor.api` + 三个 `languages/definitions/*/register.js`，Monarch 词法高亮、无需语言服务/worker），去除默认 CDN 加载并显著缩包；新增 `useIsDark()` 订阅 `data-theme`，Monaco 主题随三态切换实时联动；补 `sseStream`/`stop` 中止/历史裁剪/`previewHead` 等测试
  - **布局重构**：三栏改用 antd `Splitter` 水平拖拽分割（对话默认 300 / 预览默认 440 / 预览 max 1200，含 min/max 阈值）；删除顶栏「折叠」按钮，改为「设置」下拉内的「对话面板 / 预览面板」开关，与 Splitter 联动显隐；预览区设计升级——自带头部（设备档位 Segmented、脚本开关、刷新按钮），顶栏精简为「复制 + 设置」
  - **预览设备档位**：移除平板档与横竖屏切换——桌面拉伸预览（无壳）、手机为固定尺寸设备框（375×812，按舞台等比缩放）；面板最大宽度调大至 1200；新增**新窗口预览**（同源 `window.open` + `document.write` 写入完整文档，保留 `/file` 相对资源）

- **新增 `@fsdx/ai-rich-editor` 独立包（AI 富编辑器三栏工作台）+ 演示页**：
  - **包定位**：重客户端组件，对标 `RichEditor`（WangEditor 富文本）的 AI 进化形态——左栏 AI 对话（预设指令 / 流式回复 / 代码块一键应用）+ 中栏 Monaco 代码编辑 + 右栏 iframe 沙箱预览，顶栏支持面板折叠、设备宽度（桌面/平板/手机）、脚本开关、复制；受控 `value/onChange`
  - **对话契约**：`AiChatAdapter = (req, signal) => AsyncIterable<AiChatChunk>` 方法契约，调用方注入实现（可走 OpenAI / SSE / 宿主 SFn），组件不持有端点/传输/鉴权知识；`stop` 即 abort；system 提示词由适配方注入（包提供 `DEFAULT_SYSTEM_PROMPT_TEMPLATE` / `MODE_PROMPT_DESCRIPTIONS` 模板）
  - **依赖收口**：peer 仅 `antd` / `@ant-design/icons` / `monaco-editor`，dep 仅 `@monaco-editor/react`；样式用 tailwind 语义令牌类（宿主 `global.css` 注入 + `@source` 扫描）；附通用 SSE 工具 subpath（`@fsdx/ai-rich-editor/sse`）
  - **app 侧集成**：demo 页 `/admin/demo/ai-rich-editor`（侧栏「测试页」菜单）+ 宿主 adapter 示例（`-mods/ai-rich-editor.adapter.ts`，映射 `/api/ai/html-chat` SSE 端点）；权限 `html-editor:use` + 审计保留在服务端；原「HTML 编辑器演示」页与 app 内组件目录随包迁移删除

- **`@fsdx/ai-rich-editor` 体验修复（对话与编辑器联动 + 打字机流式渲染）**：
  - **AI 生成自动应用到编辑器**：`useAiChat` 新增 `onComplete` 完成回调，`AiRichEditor` 默认在流结束后把回复中的 HTML 代码块自动写入编辑器（`autoApply` prop 可关，手动「应用到编辑器」按钮保留）——对话区与编辑器/预览形成联动
  - **打字机流式渲染**：`streamText` 改为 rAF 逐帧渐进推进（每帧 12 字符），不再一次性 setState——即使后端一次性返回大 chunk 也呈现逐字效果；流成功结束清空占位避免与列表消息重复，失败/中止保留已输出部分
  - **降级清空与清空提示修复**：deep→fast 降级（`attempt` 事件）时同时清空已输出的正文与思考残文（此前仅清思考，会导致降级后正文混入 fast 重新生成的完整结果）；「清空对话」触发的 abort 不再残留「已停止生成」错误提示，并补充 `useAiChat` 流式/降级/错误/清空四条单元测试

- **`@fsdx/ai-rich-editor` 思考过程展示（reasoning）**：
  - **全链路接通**：app SSE 路由补 `onThinking` 下发 `thinking` 帧 → 包 `sse.ts` 新增 `SSE_EVENT_THINKING` → adapter yield `{ type: "thinking" }` → `useAiChat` 累积 `thinkingText` 并随 assistant 消息持久化（`ChatTurn.thinking`）
  - **UI**：新增 `ThinkingBubble` 思考气泡（默认收起显示「思考中…/已思考 (N 字)」，展开可看全文），渲染于每条 assistant 消息正文上方与流式占位；deep→fast 降级（`attempt` 事件）自动清空残缺思考片段；无思考模型（fast / 关闭 thinking）不渲染气泡

- **`@fsdx/ai-rich-editor` 接入重构（SFn 流式 + 提示词归包）**：
  - **弃用自建 API 端点**：删除 `/api/ai/html-chat` Server Route，改为 `htmlChatSFn`（Server Function 返回 `ReadableStream<Uint8Array>`，经 TanStack Start 原始流协议逐块透传；SSE 帧编码逻辑随迁至 `services/html-editor/html-editor.functions.ts`），鉴权/审计沿用 `adminPermGuard` + `logOperation`，客户端 adapter 由 `fetch` 改为直接消费 SFn 流——减少自定义 HTTP 端点、走框架原生流式能力
  - **提示词归包**：`buildHtmlSystemPrompt` 自 `html-editor.server.ts` 移除，改由 `@fsdx/ai-rich-editor` 包的 `buildDefaultSystemPrompt(mode)` 按输出形态生成（组合 `DEFAULT_SYSTEM_PROMPT_TEMPLATE` + `MODE_PROMPT_DESCRIPTIONS`）；`AiChatRequest.systemPrompt` / `AiRichEditorProps.systemPrompt` 暴露自定义配置项（覆盖默认），app server 仅透传注入 system 消息、不再持有提示词业务语义

- **新增自定义 head 配置**：预置 `custom_head_config` 系统配置（`clientVisible`、`json` 类型），管理端可直接编辑 JSON（结构同 TanStack head()：`{ meta, links, scripts, styles }`，如百度统计、JSON-LD）；`parseCustomHeadConfig` 解析并校验 `scripts/styles.children` 为字符串，前台 `SSRRootDocument` head 全局注入，管理端不生效

- **资源管理器页面 UI 优化 + 夜间模式适配**：
  - 顶部面包屑改为可编辑路径输入框（`AdminPageContent` 新增可选 `titleTrailing` 插槽，路径输入 + 前往按钮，回车/按钮跳转，`normalizePath` 规范化输入）
  - 表格名称列定宽 320px，操作列不再强制 240px 宽度（按内容自适应，保留 `fixed: right`）；空态增加图标
  - 硬编码颜色全部替换为 antd 语义色 token（`--ant-color-text*`/`warning`）与 `--s-surface-tertiary`/`--s-text`，文本预览区明暗双主题自适应
  - 侧边栏菜单「目录浏览」更名为「资源管理器」（与页面标题一致）

- **接入 PWA manifest + 浏览器主题色跟随**：
  - 前台 `SSRRootDocument` head 引入 `/manifest.json`（theme_color/background_color 对齐前台亮色表面 `#ffffff`，start_url/scope 归一至 `/`），提供「添加到主屏幕 / 图标 / 地址栏主题色」能力
  - `ThemeScheme` 新增 `themeColor` 字段（与各端 `--s-surface` 同色，见 themes.ts 双写注释），`applyThemeToDom` 同步更新 `<meta name="theme-color">`，明暗切换 / 跨标签页 / 系统偏好联动时浏览器地址栏颜色跟随；前台与管理端 head 均挂载 meta，管理端不接 manifest

- **前台图标品牌色修正 + 暗色可见性适配**：
  - `favicon.svg` 描边与 F 文字由 antd 蓝 `#1677ff` 改为中性灰 `#212121`；`logo192.png` / `logo512.png` 由 React 默认青色原子 logo 重绘为中性灰六边形 F（Python 标准库几何渲染，一次性脚本见 `.tmp/`）
  - `Logo` 组件拆分 `ClientLogo`（前台）/ `AdminLogo`（管理端）并统一改为内联 SVG：前台 `currentColor` + `text-foreground` 随明暗主题自动取前景色，解决深灰 `logo.svg` 在暗色下不可见；管理端 fill 取 `--s-primary`、F 取 `--s-primary-fg`，随亮暗品牌色自动切换，替代固定棕色的 `logo-admin.svg`
  - `favicon.svg` 保留供亮色模式、新增 `favicon-dark.svg`（前台暗色主色 `#f5f5f5`），前台 head 双 favicon 按 `prefers-color-scheme` 切换
  - 删除不再引用的 `logo.svg`、`logo-admin.svg` 与无消费方的 `drizzle.svg` 死资源

- **管理端侧边栏菜单优化**：
  - `nav-config.ts` 重新组合分组：合并「用户管理 + 权限管理」为「用户与权限」，文件类、翻译类、日志类各自独立成组，解决原「系统管理」9 项杂物袋问题
  - 菜单命名对齐：角色管理 → 管理端角色（与客户端角色对称）、文件资源管理器 → 目录浏览、日志查询 → 运行日志；同组内重复图标差异化（IdcardOutlined/AuditOutlined/FileSearchOutlined/GlobalOutlined）
  - 菜单渲染自 AdminLayout 抽至 `AdminNav.tsx`（`AdminNav` + `useNavCollapse`）：分组支持折叠（CSS grid 0fr↔1fr 动画），折叠状态持久化到 localStorage（key `admin-nav-collapsed-groups`），路由切换自动展开包含激活项的分组，侧边栏图标模式下强制展开全部分组
  - 滚动条样式统一：`admin.global.css` 新增 `--s-scrollbar-thumb` 语义令牌（亮暗自适应）与 `.scrollbar-thin` 类，应用于侧边栏导航与 `AdminPageContent` 内容区

- **消息中心（message）**：`message` 表（`recipient_type` + `recipient_id` 无外键）+ 服务层 10 函数 + 三组 SFn（客户端自助/管理端收件箱/管理端管理）+ 前台 `/messages`（shadcn/ui SSR）+ 管理端 `/admin/messages`（收件箱）与 `/admin/messages/manage`（管理）+ Header/AdminLayout 消息铃铛（30 秒轮询）+ `message:view/send/delete` 权限

- **文件资源管理器（file-explorer）**：`STORAGE_DIR` 目录浏览 + 路径穿越防护 + 写保护 + `/admin/file-explorer` 页面 + `/api/download/file-explorer/*` 下载路由 + `file_explorer:*` 权限

- **lib/ms + MSInput**：vercel/ms 移植（parse/parseStrict/format/ms）+ 4 个测试文件 + antd 时长输入组件

- 修复既有测试失败：jwt 测试 logger mock 缺 `debug`；news 测试 i18n.server mock 缺 `applyTranslations`（改用 `importOriginal`）

### Infrastructure

- **[infra] AI 能力迁移到 TanStack AI（全栈框架式接入，单模型，下沉为 app 服务层）**：
  - **删除 `@fsdx/lib/ai`（AI 不再是 core 基建）**：AI 完全下沉到 app 服务层 `shared-services/ai`——`ai.provider.ts` 负责配置读取（`ai_base_url`/`ai_api_key`/`ai_model`）+ 基于 `@tanstack/ai-openai/compatible` 的 `openaiCompatible` provider 构建 + 按指纹缓存的跨 bundle 单例（globalThis 键 `__FSDX_AI_PROVIDER__`）；`ai.server.ts` 负责 `chat()` 编排。原 `deepChat`/`fastChat`/`deepChatStream`/`fastChatStream`/`AiModelType`/`truncateJsonForLlm`（无消费）一并移除；core 移除 `@tanstack/ai`/`@tanstack/ai-openai` 依赖与 `./ai` 导出
  - **`bootstrap.ts` 不再 `initAi`**：`@fsdx/lib/ai` 的 `initAi` 依赖注入随模块删除消失，AI 配置改由 `shared-services/ai` 直接 `getConfig` 读取
  - **服务编排 `shared-services/ai/ai.server.ts`**：`streamAiChat`（返回 TanStack AI 流）/ `completeText`（`chat({ stream:false })` 非流式取文本）；`chat()` 编排与流消费收敛在 app 编排层，AI 翻译等业务只依赖 `shared-services/ai`
  - **新增 Server Route `/api/ai-chat`**：`adminPermRouteGuard(AI_CHAT)` + `chatParamsFromRequest` + `toServerSentEventsResponse`，替代原 Server Function 自定义 SSE 帧协议；前端 `@fsdx/ai-rich-editor` 改用 `useChat`（`@tanstack/ai-react`）消费标准 SSE
  - **单模型配置**：`ai_deep_model`/`ai_fast_model` 收敛为 `ai_model`（`PRESET_CONFIGS`/初始化表单同步），去掉 deep→fast 自动降级与空内容参数变化重试，交由 TanStack AI 重试/错误处理；不保留旧键迁移（无历史兼容）
  - **AI 翻译**：`aiTranslateFieldSFn` 由 `fastChat` 改为 `shared-services/ai` 的 `completeText`，保留 `ai_translation_prompt` 模板与友好错误包裹；`FieldTranslationDrawer` 无感知
  - 依赖新增 `@tanstack/ai` / `@tanstack/ai-react` / `@tanstack/ai-openai`（app、ai-rich-editor）

- **[infra] 系统配置缓存挂载 globalThis 跨 bundle 共享**：`configCache`/`configTranslationCache` 原为模块级单例，Nitro 入口（bootstrap 注入 `getConfig`）与 SSR 渲染器分别打包一份实例，启动后经管理端修改的配置只刷新 SSR 侧缓存，注入 `getConfig` 的模块（AI / SMTP / 短信）仍读到启动时空值——表现为运行时填写 AI 配置后 AI 对话仍报「AI 客户端未配置」；现两个缓存实例挂载 `globalThis`（`__FSDX_CONFIG_CACHE__` / `__FSDX_CONFIG_TRANSLATION_CACHE__`），任意 bundle 读写同一实例，运行时配置变更即时生效。可被衍生项目吸收

- **[infra] 系统配置新增布尔值类型**：`EditorType` 新增 `boolean`（管理端编辑渲染 Switch，列表用「是/否」彩色标签展示，存储仍为 `"true"`/`"false"` 字符串），`smtp_secure` 预置项改用该类型，消除管理端手拼 true/false；`ensurePresetConfigs` 对已存在预置项仅同步 valueType（value 等其余字段不受影响），已部署系统重启即生效

- **[infra] 认证 Cookie Secure 标志可配置化**：新增 `COOKIE_SECURE` 环境变量（未设置时生产默认开启），admin/client 登录 Cookie 的 `secure` 标志由 `isCookieSecure()` 统一决策；线上未启用 HTTPS 时设 `COOKIE_SECURE=false` 即可正常登录（此前仅 `NODE_ENV === "production"` 判定，无法显式关闭，http:// 访问下浏览器不保存 Cookie、登录后被立即打回登录页）；`.env.example`、dev docker-compose、部署文档同步，生产 compose 透传在部署子仓库（fsdx-deploy）同步

- **[infra] 生产部署子仓库（fsdx-deploy）+ 迁移 fail-fast**：
  - 新增 `deploy/` 子模块（[fsdx-deploy](https://github.com/easyx-dev/fsdx-deploy.git)，回灌自 bom-easy 部署实践）：生产 compose（内置 postgres + app，镜像 `ghcr.io/easyx-dev/fsdx`）、`deploy.sh` 一键部署（等待健康检查 = 迁移结果）、`backup.sh`/`restore.sh` 备份恢复、`preflight-migrations.sh` 迁移预检与运维手册
  - bootstrap `runMigrations()` 改 **fail-fast**（失败即应用启动失败，原 warn 容错移除），生产部署由子仓库健康检查捕获迁移结果
  - 新增 GitHub Actions（`.github/workflows/build.yml`）构建推送 `ghcr.io/easyx-dev/fsdx:{latest|sha|tag}`，与内网 GitLab CI 并存
  - `deployment-ops.md` 生产部署章节收敛为指向子仓库 README；AGENTS/guide 同步
  - 影响：数据库迁移失败不再静默容错（本地 dev 与生产均 fail-fast）；生产部署运维迁移至 `deploy/` 子仓库

- **[infra] 文档事实生成与校验（doc-facts，回灌自 bom-easy `/backport` 试点）**：新增 `app/scripts/doc-facts.ts` + `gen-doc-facts.ts` + `check-doc-facts.ts`，从代码单一事实来源生成 `docs/generated/{permissions,tables}.md`（`pnpm doc:gen`），`pnpm doc:check` 挂入 `pnpm check` 自动拦截文档数字漂移（如「17 张表」「9 个缓存实例」「61 个权限常量」）；documentation-architecture 将 docs/generated 由「预留」落实为已实现机制并补充事实变更流程

- **[infra] 模板命名面收敛化改造 + 衍生项目协同进化协议**：
  - **运行期标识收敛**（可被衍生项目吸收）：Cookie 名收敛为集中常量 `COOKIE_NAMES`（`src/constants/cookie-names.ts`，中性默认 `admin_token`/`client_token`，移除 `fsdx_*` 硬编码）；e2e 库名由 `DATABASE_URL` 派生 + `_e2e` 后缀（`E2E_DB_NAME` 可覆盖）；e2e 账号邮箱默认 example.com 域（`E2E_ADMIN_EMAIL`/`E2E_CLIENT_EMAIL` 可覆盖）
  - **部署文档路径示例中性化**：`/opt/{项目名}/` 占位、镜像 tag 示例改 `{项目名}`
  - **新增衍生项目协同进化协议**：`docs/project-ecosystem.md`（定位模型 + 演进方向判定准则 + 命名面映射 + 基线管理）；`.agents/skills/` 新增 derive-project / upstream-sync；`.agents/commands/` 新增 /derive、/import-upstream、/backport；`.agents/checklists/` 新增 derive / upstream-sync 两份清单；AGENTS.md 新增「衍生项目与协同进化」章节（命名收敛硬规则、`[infra]` 标记、回灌净化）
  - 影响：衍生项目可据 CHANGELOG `[infra]` 条目吸收基建变更；模板 Cookie 名变化，既有部署需重新登录

- **版本发布流程 + CHANGELOG 归档机制**：
  - `app/package.json`（`@fsdx/web`）新增 `version` 字段（起始 `1.1.0`，即下一个待发布版本），版本号统一 `v1.x.y` 与 git tag 一致，根 `package.json` 为 workspace 编排壳不设版本
  - 新增 `.agents/commands/deploy.md` 发布命令：联动提交 → 确定版本（未发布直接用当前版本，已发布则 bump patch）→ 更新 CHANGELOG（Unreleased 升版 + 归档）→ 打 tag（含 commit 摘要）→ 推送
  - AGENTS.md 新增「变更日志（CHANGELOG）」章节：主文件只保留 `[Unreleased]` + 最近 3 个版本 + 「历史版本」索引，更早版本归档至 `docs/archive/changelog/`
  - `[1.0.0]` 历史版本归档至 `docs/archive/changelog/v1.0.0.md`，主 CHANGELOG 历史索引链接指向归档

- **favicon ?url import 缓存治理**：favicon.svg / favicon-dark.svg / favicon-admin.svg 自 `public/` 移入 `src/assets/` 并以 `?url` import（`Document.tsx` 内联为带 hash 的资源，图标变更不再受浏览器 URL 缓存影响）；`manifest.json` 移除对已删除 `favicon.svg` 的图标引用（PWA 图标保留 png）

- **新增 check-architecture 架构审计命令**：`.agents/commands/check-architecture.md` 按 8 维度（分层/路由/SFn/组件/类型与 DB/安全/错误处理/测试）全量扫描并输出分级报告；配套 `.agents/checklists/` 新增 sfn / route / component 三份精简检查清单

- **AGENTS.md 新增「对话效率」章节**：约定控制单会话上下文体积（阶段化会话 / explore 子代理 / read 限定行范围 / bash 输出瘦身 / 长文档按需读取），对齐 bom-easy 项目治理实践

- **`@fsdx/lib` 基础设施补齐（对照 bom-easy lib 查漏）**：
  - **`ai` 模块能力对齐**：重构拆分（types / client / chat / chat-stream / truncate，subpath 与既有 API 签名不变）；`ChatOptions` 新增 `extraBody`（如 DeepSeek thinking 控制，思考关闭时不传 temperature）；`deepChat` / `fastChat` 补齐 deep 失败自动降级 fast 重试、空内容参数变化重试（去 `max_tokens` → 改 `temperature=0`，带递增退避），客户端初始化同步超时与 SDK 重试；新增流式 `deepChatStream` / `fastChatStream`（逐 token 回调 + `reasoning_content` 思考流 + 降级通知）；新增 `truncateJsonForLlm` 大体积 JSON 结构截断。**行为变化**：空内容重试后仍为空时 `deepChat`/`fastChat` 直接抛错（原返回空串），`aiTranslateFieldSFn` 捕获后转友好提示，避免用户看到原始错误
  - **新增 `@fsdx/lib/semaphore`**：`Semaphore` 并发限流（许可打满有界排队，队列满 / 等待超时抛 `SemaphoreTimeoutError`）
  - **新增 `@fsdx/lib/task-manager`**：`createTaskManager` 内存任务管理器（pending/running/done/failed 状态机 + TTL 惰性清理 + 事件缓冲 / SSE 订阅与断线回放），供后台任务进度复用
  - **captcha 补齐 `createMathExpr`**：算式验证码生成（`+`/`-`/`+-` 随机），配套 `random.ts` 新增 `mathExpr` 原语
  - 全部新增/增强模块补齐 vitest 测试（ai 降级/重试/流式/截断、semaphore 并发与超时、task-manager 状态机与事件、captcha 算式）

- **Playwright e2e 测试体系接入（关键页面回归）**：
  - 新增 `@playwright/test`（app devDependency）+ `app/playwright.config.ts` + `app/e2e/`（helpers/scripts/specs），根命令 `pnpm e2e`（app 内 `pnpm e2e`）
  - 专用隔离数据库 `fsdx_web_e2e`（与开发库彻底隔离）：`e2e/scripts/prepare.ts` 负责建库、重置 public/drizzle schema、直接执行 drizzle 迁移 SQL（迁移记录写入 `drizzle.__drizzle_migrations`，与 bootstrap 的 `runMigrations` 读取路径一致，避免服务启动时重跑迁移）并种子 root 管理员 / 客户端用户 / 预置角色，服务启动时 bootstrap 自动补齐预置配置/字典/翻译；webServer 运行在独立端口 3100，避免与本地 dev server 冲突
  - 前台 SSR 5 个 spec（首页/Hero/Header、登录、注册、忘记密码、Header 登录态）：注册/忘记密码通过 `seedCaptcha()` 直插 `captcha_code` 绕开图片验证码弹窗与 SMTP 邮件链路，确定性通过
  - 后台 SPA 5 个 spec（登录、管理员用户、客户端用户、管理端角色、客户端角色）：覆盖列表/搜索/新建（含权限选择器）/编辑/重置密码/删除
  - `biome.json` 纳入 `**/e2e/**`，`app/tsconfig.json` 纳入 e2e 类型检查；`.gitignore` 增加 `test-results/`、`playwright-report/`

- **`/health` 健康检查端点迁移至 Server Route 并升级为就绪探活**：
  - 由 Hono 自定义路由（`hono-app.ts`）迁移为 TanStack Start Server Route（`routes/health.tsx`），Hono 层保留为空壳预留自定义 API 路由
  - 响应升级为通用健康检查风格：`status / uptime / timestamp / version / checks`，`checks` 并发探测数据库连通（`SELECT 1`，含 `latencyMs`）与存储目录可写；全部可用返回 `200`，任一异常返回 `503`（readiness 语义），供 Docker healthcheck / Playwright 正确等待依赖就绪
  - 检查逻辑位于 `src/services/health/health.server.ts`（含 vitest 覆盖）；版本号由 Vite `define` 从 `app/package.json` 构建时注入 `__APP_VERSION__`（`env.d.ts` 声明、`vitest.config.ts` 同步注入测试值）

- **[infra] 移除 Hono 自定义 API 层，回归纯 TanStack Start**：
  - 删除 Hono（`hono` / `@hono/node-server` 依赖）与 `src/hono-app.ts`，`app/server.ts`（Nitro entry）回归薄壳：bootstrap + HTTP 指标埋点 + 直接透传 TanStack Start SSR
  - 自定义 API 一律走 Server Function / Server Route（`/health`、`/api/metrics`、下载端点已有先例）；将来出现开放 REST / webhook 等非自身前端消费场景时再按需引入
  - `http_requests_total` 入口埋点修复：指标注册表挂载于 globalThis，解决 Nitro 入口与 SSR 渲染器分别打包 metrics.ts 导致入口计数不可见的问题（配套 vitest 覆盖跨模块图共享）
  - 影响：依赖减少、入口分流逻辑简化；请求行为等价（未匹配路由仍由 Nitro 兜底）

- **[infra] 分层重构：单仓库多包 + `@fsdx/lib` + `src/shared-services/`（可被衍生项目吸收）**：把原混装「纯可复用逻辑 + app 绑定单例/DI + 业务 service」的 monorepo 拆为单向分层 DAG——`routes → services → shared-services → (lib → db)`：
  - **单仓库多包**：`src/` 整体移入 `app/src/`（`@fsdx/web`），根 `package.json` 为 `--filter` 编排壳；`server.ts`/`public/`/`drizzle/`/配置文件移入 `app/`
  - **`@fsdx/lib`（subpath exports、无根桶，原 `@fsdx/core`，`packages/core` → `packages/lib`）**：仅保留纯可复用逻辑——utils（ms/export/cn/match-permission/error-utils/date-format）、`@fsdx/lib/cache`（原 `cache-core`）、infra 通用非单例（captcha/semaphore/task-manager/batch-writer）+ `StorageAdapter` 纯契约（`@fsdx/lib/storage`）；**零全局态、不读 env/db、不做日志耦合**（错误向上抛出，警告经 `onEvent` 钩子或 `console`，如 `batch-writer`）；第三方依赖收敛为 clsx / tailwind-merge / opentype.js；新增 `@fsdx/ui-ssr`（shadcn button/card/badge/input/textarea + AutofillBlocker）与 `@fsdx/ui-spa`（antd 基础组件，antd 为 peerDependency）
  - **`src/shared-services/`（app 层，高共享 service 归属）**：承载 app 绑定单例——`logger` / `jwt` / `metrics` / `storage`（`LocalStorageAdapter` + 单例）/ `scheduler` / `mail` / `sms` / `request-context` + 系统级共享域 `config` / `dict` / `i18n`（含 `i18n.functions`）/ `ai`（含 `ai-providers.functions`）/ `query-utils` / `operation-log`；**只依赖 `lib`/`db`/本层，绝不引用 `services`**（依赖图无环；判断标准：一个 `services` 模块被大范围引用共享 → 具备成为 shared-services 的条件）；`app/src/lib/` 目录删除（track 并入 `services/track/track.ts`，其余并入 shared-services）
  - **去依赖注入透传**：`mail` / `sms` / `scheduler` 直接 `import { logger }`，`mail` / `sms` 直接 `import { getConfig }`（`shared-services/config/config.server`）；删除 `initMail` / `initSms` / `setSchedulerLogger` 与 `createGlobalDepsStore`（`shared-services/deps-store` 删除）；`bootstrap.ts` 清空依赖注入；跨 bundle 一致性靠 globalThis（metrics 注册表、config / AI provider 缓存）
  - **其它**：logger 改 `createLogger` 工厂；jwt 改 `createJwt` 工厂；`COOKIE_NAMES` 迁至 `src/constants/cookie-names.ts`；`matchPermission` 迁入 lib；`OperatorType` 下沉 `db/schema/operation-log`（`request-context` type-only 引用，拆除 `db → core` 反向依赖）；`antd-static` 迁入 ui-spa、app 删除 `#/components/antd-static` 壳；Tailwind 经 `@source` 扫描 ui 包源码类名；i18n 单模块化；npm 依赖迁移（`pino`/`pino-pretty`/`jose`/`nodemailer`/`cron`/`@alicloud/*` 自 lib 移入 app）
  - 影响：`app/src/lib` 与 `#/lib/*` 路径废弃；整体目录/包布局与 import 路径变更；方案文档 `.opencode/plan/lib-shared-services-layer-rework.md` / `shared-services-consolidation.md`

- PostgreSQL + Drizzle ORM（17 张表，uuid 主键，软删除，timestamptz）

- Vitest 测试（79 个测试文件，822 条测试）

- 迁移流程：`pnpm db:generate` + `pnpm db:migrate`（bootstrap 启动自动执行）

### Refactor

- **`@fsdx/ai-rich-editor` 对话区 UI 迁移至 Ant Design X + 两栏布局（[infra]）**：
  - 对话区渲染改用 **Ant Design X**：消息 `Bubble` / 输入 `Sender` / 空态 `Welcome`+`Prompts` / 思考 `Think` / 错误 `Alert`；数据流仍为 TanStack AI headless（`createChatHook` + `fetchServerSentEvents`，SSE 契约与 `/api/ai-chat` 不变）
  - 消息 markdown 渲染改用 **`@ant-design/x-markdown`** 的 `XMarkdown`（替换 `react-markdown`+`remark-gfm`+手写 `splitContentBlocks`；```html 代码块「应用到编辑器」保留，经 `components.code` 拦截）
  - 布局由三栏改为**两栏**：左=预览区、右=AI 对话面板（默认 420，min 400 / max 600）；「编辑器」（Monaco）改为顶栏开关项，打开后在左栏与预览并排（移除 `showChat`/`showPreview`，新增 `showEditor`）
  - 依赖：新增 `@ant-design/x`、`@ant-design/x-markdown`，移除 `react-markdown`、`remark-gfm`；移除 `ThinkingBubble` 导出（包内私用、host 未引用）
  - **`@source` Tailwind 扫描路径修正**：`app/src/styles/{admin,ssr}.global.css` 三条 `@source "../../packages/*/src"` 原从 CSS 文件解析到不存在的 `app/packages/...`，改为 `../../../packages/*/src` 正确指向仓库根；使三个 ui 包独有工具类正常生成（修复 `shadow-md` 等悬浮投影无效果）
  - 样式微调：空态去掉 `Welcome` 灰底块改居中纯文字，推荐指令由 `wrap` 两列改 `vertical` 纵向单列；XMarkdown 代码块 `lang` 判定放宽为 `startsWith("html")`；代码卡片跳过挂载首轮滚动（流式增量触底、完整代码块停在顶部）

- **`@fsdx/ai-rich-editor` 对话区改为 TanStack AI headless UI（`createChatHook`）**：
  - 对话区用 `@tanstack/ai-react/ui` 的 `createChatHook` 重构：模块作用域注册 `components`（`layout`/`message`/`input`）+ `partsComponents`（`text`→`MarkdownContent`、`thinking`→`ThinkingBubble`、`fallback`），替代原 `useAiChat` + `ChatPanel` 的手写 `UIMessage`→`ChatTurn` 映射与流式占位气泡
  - `UIMessage.parts` 由 `partsComponents` 自动分发；流式中的生成中消息直接存在于 `messages`，随 token 逐步渲染（无需单独流式占位）
  - 新增 `EditorCfgContext` 注入 `systemPrompt`/`requestMeta`/`onApplyHtml`；`endpointUrl`/`onComplete`（autoApply）走模块级 ref（单实例假设：一页一个编辑器）
  - 移除 `useAiChat`/`AiChatController`/`ChatTurn` 等导出；配套升级 `@tanstack/ai-react@^0.23.0`（新增 `/ui` 子路径）、`@tanstack/ai@^0.52.2`；服务端 `/api/ai-chat` 不变

- **`@fsdx/ai-rich-editor` 对话区按参考图重构（消息气泡 / 富文本渲染 / 输入框）**：
  - 用户消息：右对齐灰底圆角气泡（`bg-background-secondary` + `text-foreground`，不再依赖 `primary`/`primary-fg` 的暗色主题对比度问题）；助手消息：纯文本直接铺在背景上，去头像、去外卡片
  - 助手消息富文本：`MarkdownContent` 改用 `react-markdown` + `remark-gfm` 渲染（标题/加粗/行内代码灰底圆角块/有序无序列表/引用），```` ```html ```` 仍走专属「可复制/应用到编辑器」代码块
  - 空态：改为「为你推荐」竖排圆角建议卡片（预设指令，点击即发送），移除输入框上方快速指令 chips
  - 输入区：大圆角输入框（`rounded-2xl` 描边 + 阴影、无边框 textarea 随内容增高）+ 底部工具栏（快捷键提示 + 停止/清空 + 主色发送）
  - 依赖：`@fsdx/ai-rich-editor` 新增 `react-markdown` / `remark-gfm`；按参考图采用圆角（此为对话区单独偏离项目「圆角归零」约定）
  - 布局微调：对话区 `Splitter.Panel` 默认/最小宽度调至 400（原默认 300/最小 220），面板更舒展；空态/输入框间距与内边距优化

- **移除富文本 HTML 消毒（dompurify / isomorphic-dompurify）**：前台新闻详情正文改直接透传渲染，admin 富文本视为受信任内容，删除 `DOMPurify.sanitize` 调用与 `app/package.json` 两个直连依赖（monaco-editor 传递依赖的 dompurify 不受影响）

- **路由目录组织边界补强 + forgot-password 服务层收编**：
  - AGENTS.md「路由目录组织」补边界与决策矩阵：路由文件 = 可独立访问的视图（有 URL / 进菜单 / 可深链分享 / 前进后退可达），页面本体必须建成路由文件，禁止塞进 `-mods/`；`-mods/` 收纳范围 = 就近 SFn + 路由局部 schema + 组件（表单/弹窗/列定义）+ 纯函数/常量，`*.server.ts` 一律归 `services/`；单页 vs 子路由决策矩阵（单视图页内 Tab/state、≥2 静态视图每视图一路由共用 `-mods/`、动态数量视图参数路由 `$xxx.tsx`）替代原两行决策表
  - architecture / server-function skill 违规自查与 docs/architecture-overview.md 同步（`-mods/` 目录树去掉 `.server.ts`，补页面本体禁入 `-mods/` 与多视图拆分自查）
  - **forgot-password 残留 `-mods/*.server.ts` 收编**：`resetClientPassword` / `resetAdminPassword`（自助验证码重置）重命名为 `resetClientPasswordByEmail` / `resetAdminPasswordByEmail` 收编至 `services/client-user/` / `services/admin-user/`（与既有管理端重置他人密码同名函数区分），SFn 导入路径更新，测试随迁至 `services/<module>/__tests__/`，删除路由 `-mods/` 内 `forgot-password.server.ts`
  - 自助重置函数健壮性对齐：bcrypt rounds 10 → 12（与同文件 CRUD 重置一致），update 改 `.returning()` 校验影响行数——用户被删除时不再静默返回成功

- **routes/services 分层重构（服务层收 services，SFn 就近路由）**：
  - 分层契约：`services/<module>/` 收**服务层**（`server` 业务逻辑 + `schemas` zod 单一来源 + `cache` + `types`），被服务层 `z.infer` 派生或跨端复用的 schema 必须收 services，纯路由局部 schema 可随 SFn 留在路由；`routes/**/-mods/` 放 UI 组件 + **就近的 SFn**（RPC 边界随消费页面，跨端实体 SFn 各拆到所属端路由），仅无页面消费的跨端共享 SFn（auth/captcha/track SDK/message/dict 选项/客户端可见配置/初始化状态/文件上传列表查询）留在 services
  - **news / dict / config**：路由 `-mods/` 的 `server` 收编至 `services/<module>/`，消除 `ensureUniqueSlug` / `MAX_RECOMMENDED` 重复实现（`checkRecommendedLimit` 统一按「新增数量」校验，修正 update 允许第 6 条推荐的越界）；`dict.server.ts` 补齐原缺失的 update 分支；SFn 就近回到各自路由 `-mods/`（news 拆管理端 + 前台两端），实体 schema 收 `*.schemas.ts`
  - **admin-role / client-role / admin-user / client-user / dashboard / logs / operation-log / translations / track（event-meta / property-meta / analytics / query）**：`server` + `schemas` 收编至 `services/<module>/`；SFn 就近回到对应路由 `-mods/`
  - **file / init / 登录**：删除/转永久、初始化、登录 SFn 回到各自路由 `-mods/`；文件上传/列表查询、`checkInitStatusSFn`、`getCurrentAdminSFn` / `logoutSFn`、`getCurrentClientSFn` / `clientLogoutSFn` 等跨端共享 SFn 保留在 services
  - **认证登录**：`adminLoginSFn` / `clientLoginSFn` 回归路由 login `-mods/`（登录 schema 为纯路由局部，内联）
  - 相关测试同步随迁（importConfigs / importDicts / ensureUniqueSlug 随被测模块至 `services/<module>/__tests__/`；路由局部 schema 测试改从路由 functions 导入）；路由组件仅从就近路由 `-mods/*.functions` 导入 SFn
  - `dict` / `dashboard` 的导入导出类型与统计类型抽至 `*.types.ts`（消除 `.server.ts` 反向 import `.functions.ts` 的分层倒置）
  - **dict 缓存失效内聚**：`updateDictRecord` / `createDictItemData` / `updateDictItemRecord` / `deleteDictItemRecord` / `importDicts` 在 server 层内部统一调用 `loadDictCache()`，删除 SFn handler 中的外置缓存刷新，与 `createDict` / `deleteDict` 的缓存所有权一致
  - 同步改写 architecture / server-function / admin-crud 三个 skill（双份 hardlink 副本）的分层契约、SFn 放置规则、Schema 归属与违规自查；修正 server-function skill 中 `.functions.ts → .server.ts` 误标为禁止的 Import 边界（实际为允许，handler 客户端构建剥离）
  - 文档路径时效更新：`auth-permission-model.md` 中 admin-user / client-user 服务层路径改指 `services/`；db-sqlite / test-writing skill 中 `dicts.server` 路径与 schema 导入示例同步修正

- **components 目录规范化重组**：
  - `admin/` 按职责分层：表单/输入控件（DictSelect、DictTag、PermissionSelector、RichEditor、FieldTranslationDrawer、editor-type/、upload/）统一收进 `admin/forms/`，管理端 zustand store 就近收进 `admin/stores/`，并新增 `index.ts` 统一出口
  - `NavConfig.tsx` → `admin/nav-config.ts` 改纯数据（icon 存组件引用，渲染处实例化）；`AdminThemeContext`/`useAdminTheme` 自 AdminLayout 拆出至 `admin-theme.ts`
  - `global-store/` 与 `i18n-context.tsx` 合并为 `providers/`，`useLocale` 改从 `I18nContext` 读取解除模块级循环依赖
  - 埋点 SDK 自 `components/track/` 迁至 `lib/track/track.ts`
  - `client/`、`providers/`、`admin/` 新增目录级 barrel；Header/Footer 默认导出改具名导出；全库约 48 处导入收敛为短路径
  - 删除无消费方的 `hooks/use-sfn-call.ts`

- **ui 包按域分桶导出 + app 上传/验证码组件抽离**：
  - ui-spa exports 收敛：`./table`（ProTable + TableOperate）、`./editor`（CodeEditor + RichEditor）、`./upload`（文件/图片上传 + 文件库弹窗），删除逐文件导出；`json-import-button` 内部改引 `./editor`
  - ui-ssr exports 收敛：`./ui`（shadcn 五件套）、`./theme`（ThemeToggle + useThemeMode）、`./form`（AutofillBlocker + ImageCaptchaModal），`use-theme-mode` 测试随迁 `theme/__tests__/`
  - FileUpload / ImageUpload / SelectFileModal 迁入 ui-spa，上传与文件库查询改 SFn 回调注入；app 保留同名薄壳接 `uploadFileSFn`/`getFileListSFn`，删除 app `SelectFileModal.tsx`
  - 前台图片验证码弹窗迁入 ui-ssr `ImageCaptchaModal`（SFn/错误/消息回调注入 + 内置 SVG 刷新图标），CaptchaInput 改薄壳，ui-ssr 不新增 sonner/lucide-react 依赖

- **单元测试查漏补缺**：
  - 修复 3 处假测试：track / files / register 的 schema 测试本地复制副本 → 改为导出真实 schema 并 import（`trackEventSchema`、`sendCaptchaWithImageSchema` 新增导出，translations import schema 提取命名导出）
  - 修复 `tasks.test.ts` 死 mock 与用例顺序依赖，改为真实执行 handler 覆盖清理分支；精简 ms 模块重复测试（index/parse-strict 收敛为分发与代表性用例）；清理 storage 测试无关环境变量
  - 补齐核心缺口：`getAdminUserForAuth` / `getClientUserForAuth`（鉴权 RBAC 解析）、track 上报校验链路（频控/事件名校验/属性类型/时间钳制）、`uploadFile`、file-explorer 写保护全路径、i18n 缓存与导入导出、log-reader 真实文件读取、图片验证码与短信发送、config/dict/news 分支
  - 补齐 4 组 schema 测试（message / client-role / file-explorer / translations import），track 新增测试专用 `resetTrackMetaCacheForTest` 重置缓存状态
  - core 包新增 logger / jwt / ch-to-path 测试，scheduler onTick 真实执行修复假覆盖；ui-ssr 补 use-theme-mode 系统偏好联动与跨标签页同步、新增 theme-toggle 三态测试
  - 弱断言修复：`buildSortClause` / `notDeleted` 补语义断言（防排序注入）、file 状态筛选、i18n upsert 分支、config getConfigList
  - 测试约定对齐：schema 测试就近放置（路由/模块 `__tests__/`），移除集中 `sf-schemas.test.ts` 约定（AGENTS.md 与 skills 同步）

- **路由目录组织优化**：
  - 测试目录统一：admin news / translations 的路由层测试自 `-mods/__tests__/` 迁至路由目录 `__tests__/`（对齐 AGENTS.md「schema 就近放置」约定，admin-crud skill 同步改为路由目录表述）
  - 仪表盘 companion 重命名：`_admin/-mods/index.functions.ts` / `index.server.ts` → `dashboard.functions.ts` / `dashboard.server.ts`，消除 `index` 通用命名
  - 超限页面拆分（均入对应 `-mods/`）：
    - `dicts`：抽 `DictFormModal` / `DictItemFormModal` / `DictListPanel` / `dictColumns` / `dictUtils`（684 → 335 行）
    - `file-explorer`：抽 `FileModals`（新建/重命名/预览）/ `fileExplorerColumns` / `fileExplorerUtils`（613 → 353 行）
    - `config`：抽 `ConfigFormModal` / `configColumns`（472 → 307 行）
    - `news`：抽 `newsColumns`（405 → 217 行）
    - `messages/manage`：抽 `SendMessageModal` / `messageManageColumns`（400 → 253 行）

- **下载路由回归模块 + 下载响应统一服务**：
  - 读取/下载/流式响应路由自 `routes/api/download/` 迁至所属模块：`routes/file/r.$id.tsx`（`/file/r/$id`）、`routes/admin/_admin/logs/download.$id.tsx`（`/admin/logs/download/$id`）、`routes/admin/_admin/file-explorer/download.$.tsx`（`/admin/file-explorer/download/*`），删除 `routes/api/` 目录；⚠️ **URL 变化**：原 `/api/download/*` 全部变更，旧书签/外链需更新
  - 新增 `services/download/download.server.ts`：`toWebStream` + `createFileDownloadResponse`，Content-Disposition 统一走 RFC 6266 `filename` + RFC 5987 `filename*=UTF-8''` 双头，修正中文文件名编码不一致
  - `file/r/$id` 保持前台公共访问（无登录守卫），新增 `createCsrfMiddleware` 同源校验防跨站盗链（放行 `same-origin`/`none`，拒绝 `cross-site`/`same-site`）；`logs` / `file-explorer` 下载路由保留 `adminPermRouteGuard` 管理端权限
  - ui-spa 上传组件回调 `downloadUrl` 更名 `readUrl`（该 URL 全程用于内联预览/打开，`/file/r/` 语义），`ImageUpload` / `FileUpload` / `SelectFileModal` 同步

- **Drizzle 升级 v0 → v1（rc.4）+ 移除 Relational Queries v1**：
  - `drizzle-orm` / `drizzle-kit` 升至 `1.0.0-rc.4`（v1 最新 rc，drizzle-kit 移入 devDependencies）；迁移目录重建为 v3 结构（每迁移一文件夹，去除 journal.json），开发库重建基线（17 张表）
  - ⚠️ **既有环境升级注意**：迁移历史已整体重建，任何已应用旧 `0000/0001` 迁移的库（其他开发机、预发/生产）需先重置库（`DROP SCHEMA public CASCADE; CREATE SCHEMA public;` 并清空 `drizzle` schema 迁移表）再启动，否则 bootstrap 的 `runMigrations()` 会对已存在的表执行建表而 fail-fast 崩溃；如需保留数据，须手工将新基线迁移 hash 回填进 `__drizzle_migrations`
  - 移除 RQBv1：全库 54 处 `db.query/tx.query.*.findFirst/findMany` 改为标准 query builder（`db.select().from(...).where(...).limit(1)`），回调式 where 内联为 eq/isNull/inArray/or，`getFileInfo` 的 columns 投影改 select 投影；`db` 实例不再传入 schema
  - 测试 mock 重构：mockDb 统一为可 await 的 select 查询链（`mockRows` 控制行数组），20 个测试文件同步；test-writing / admin-crud skill 示例更新；`noThenProperty` 规则仅在测试文件范围关闭（有意实现的 thenable）；删除死代码 `test-utils/db-mock.ts`
  - `db:migrate` 改走程序化迁移（新增 `src/db/migrate-cli.ts`）：drizzle-kit v1.0.0-rc.4 的 migrate 命令存在 CREATE SCHEMA 断连 bug（ECONNRESET），程序化路径与生产 bootstrap 的 `runMigrations()` 完全一致
  - `drizzle.config.ts` 的 schema 指向 `src/db/schema/index.ts`：目录扫描会重复收集表导致 `drizzle-kit generate` 失败

- **用户/认证/日志/操作日志向 bom-easy 对齐**：
  - 中间件：新增 `clientPermRouteGuard`（客户端 Server Route 权限守卫，捕获 `ClientAuthError` 转状态码 JSON）；`/api/download/log/$id` 改用 `adminPermRouteGuard` 中间件，删除 `api-auth.ts`（`verifyAdminPerm`/`ApiAuthError`），`sf-error-logger` 同步移除 `ApiAuthError` 分支
  - 操作日志：`logExternalRequest()` 落库字段语义对齐——`module`=外部系统标识（调用方传入）、`action`=`login`/`request`（按请求类型）、`targetType`=接口来源类型（默认 `openapi`，调用方可指定）、`targetName`=接口路径，`detail` 含 system/success 并展开 extra
  - 鉴权：`getCurrentAdmin`/`getCurrentClient` 将未删除约束下沉到 SQL 层（`and(eq, isNull)`），保留 JS 侧防御校验；管理员找回密码重置后补 `clearAdminUserCache`
  - 基础设施：`sanitizeError()` 递归脱敏 `error.cause`（含非 Error 对象，防敏感字段透传 + 循环/深度防护）
  - 测试补强：操作日志 `logCrud`/`logExternalRequest` 覆盖（默认 admin、ALS 上下文、system 兜底），admin/client `getCurrent*` 的 where 条件哨兵断言（EQ + ISNULL 防 `&&` 吞条件）

- **埋点模块重构为神策简化模型（track 命名体系）**：表/服务/路由/权限码统一更名
  - 表：`event`→`track_event`（列 `event`→`name`）、`preset_event`→`track_event_meta`、`preset_property`→`track_property_meta`，Schema 合并为 `src/db/schema/track.ts`
  - 服务：`src/services/event/`→`src/services/track/`，`trackEvent()` 增加 per-session 频控（60 条/分钟）与时间钳制（过去 1 天 ~ 未来 5 分钟）
  - 路由：`/admin/events/*`→`/admin/track/*`（`/admin/track/query`、`/admin/track/analytics`、`/admin/track/event-meta`、`/admin/track/property-meta`），菜单「预设事件/预设属性」→「元事件/元属性」
  - 权限码：`event:view/query/manage`→`track:view/query/manage`
  - SDK 入参：`trackEventSFn` payload 字段 `event`→`name`
  - 预置清单裁剪：元事件 9→5、元属性 16→11，`ensurePreset*` 增补清理逻辑

- **管理端角色改名 `role`→`admin_role`**：表、`admin_user.role_id`→`admin_role_id`、模块 `src/services/admin-role/`、路由 `/admin/admin-roles`、权限码 `role:*`→`admin-role:*`、审计模块名 `admin_role`

- **DB 迁移基线重置**：统一 generate+migrate（移除 db:push），重建 `drizzle/0000_initial.sql`（17 张表全量建表，允许清库）

- **主题体系重构（对齐 bom-easy）**：
  - 具名主题注册表 `app/src/theme/themes.ts`：每个端一个主题预设（`ThemePreset`），`data-theme` 承载完整主题名（如 `admin-brown-light`）；管理端棕 `#795548`、前台中性灰
  - CSS 令牌链路：新增 `shared-tokens.css` 共享中性令牌（`--t-*`），两端 `--t-brand-*` 品牌色阶 → `--s-*` 语义令牌 → `@theme` 映射；`@custom-variant dark (&:is([data-theme$="-dark"] *))` 统一暗色变体，废弃 `.dark` class 双轨
  - `use-theme-mode` 重写为 `useSyncExternalStore`（跨标签页 + 系统主题联动），签名改为 `useThemeMode(preset)`，返回 `scheme`（dataTheme + antd 主色）
  - 管理端品牌色由绿 `#00b96b` 换棕 `#795548`（暗色 `#a1887f`），antd `colorPrimary`/`colorInfo` 从注册表读取（`colorInfo` 派生 Link 链接色）；`borderRadius: 0` 直角风格，Tailwind radius 全 0（保留 `rounded-full`）
  - 管理端侧边栏主题按钮保持三态循环（亮/暗/跟随系统）
  - `AdminRootDocument` 补齐主题 init 脚本（修复首屏闪烁），两个 `<head>` 增加内联 `@layer` 顺序声明；init 脚本由 `themes.ts` 注册表推导 storageKey 与 dataTheme，杜绝脚本与注册表手工双写漂移
  - `use-theme-mode` 的 DOM 应用改为直接读取 localStorage/媒体查询最新值（规避 SSR 水合首帧用服务端快照覆盖主题），`storage` 监听按主题键过滤
  - 硬编码颜色清理：`#1677ff`→`var(--s-primary)`、`zinc/blue/gray`→语义令牌类；Monaco 暗色检测改 `data-theme` 判断；内联非零圆角归零
  - 管理端 logo/favicon 蓝 `#1677ff`→棕 `#795548`；前台 storageKey `theme`→`client-theme`

- **AdminPageContent 挪回 app**：布局组件（标题栏 + 内容区）自 `@fsdx/ui-spa` 迁至 `app/src/components/admin/AdminPageContent.tsx`，26 处路由页面导入改 `#/components/admin/AdminPageContent`，ui-spa 移除对应导出；标题栏定高改 CSS 变量 `--admin-header-height`，内容区高度按 `calc(100vh - var(--admin-header-height))` 计算内部滚动，便于子元素按已知高度布局

- 目录分层：新增 `src/constants/`、`src/validators/`、`src/utils/`、`src/types/`；`lib/query` 类型迁入 `types/query.ts`；删除 `format-date` 改用 dayjs 内联

- 缓存拆分：`lib/cache/cache.ts`→`core.ts` + 按模块 `*.cache.ts` 实例文件，新增 `adminUserCache`

- 新增 `lib/request-context`（AsyncLocalStorage 操作者身份）+ `lib/buffer/batch-writer`（通用缓冲写入器，event/operation-log 复用）

- 操作日志：`logCrud()` 一行式审计封装 + `logExternalRequest()`（从 ALS 读操作者），`operation_log` 新增 `operator_type` 列；32 处 CRUD 审计调用迁移

- 中间件统一：`resolveAdminAuthContext()` 一步校验 + `adminPermRouteGuard`（Server Route）+ api-auth 复用；中间件不直接查 DB，委托 `getAdminUserForAuth()`/`getClientUserForAuth()`（带缓存）

- 新增客户端 RBAC 框架：`client_role` 表 + `client-permissions.ts` + `clientAuthGuard`/`clientPermGuard`，init 种子 `client-super-admin`/`normal-user`，注册分配默认角色

- Schema 单一来源：admins/clients/admin-role 服务输入类型改 `z.infer` 派生，消除 `as XxxInput` 桥接断言

- 分层违规清理：captcha/file/forgot-password 的 DB 逻辑从 `.functions.ts` 提取到 `.server.ts`；news `generateSlug` 去重（消除循环依赖）

- antd-static 桥接：message/modal/notification 经 `App.useApp` 捕获，31 处静态 message 调用迁移；AdminProvider 加 `<StyleProvider layer>` + 品牌色 `#00b96b`

- 样式分层：两份 global.css 预声明 `@layer theme, base, antd, components, utilities` + 裸 `a` 语义色兜底

- 新增 `sfn-helpers.ts`（safeSfnCall/unwrapSfn）+ `hooks/use-sfn-call.ts` + `PermissionTags` + `useCrudPage`

- **权限模块迁至顶层 `src/permissions/`**：权限码从 `src/constants/permissions/` 提升为顶层领域模块（与 `src/db/` 同级），30 处 `#/constants/permissions/*` 引用改为 `#/permissions/*`，同步更新 AGENTS.md 与 skill 文档路径

- **权限命名全对称（破坏性重构）**：`permissions.ts` → `admin-permissions.ts`，符号全量加 `Admin` 前缀（`PERMISSIONS`→`ADMIN_PERMISSIONS`、`PermissionDef`→`AdminPermissionDef`、`hasPermission`→`hasAdminPermission` 等），与 `client-permissions.ts` 的 `Client*` 命名对齐

- **权限码分隔符规范化**：`file_explorer:*`→`file-explorer:*`、`dict:*_item`→`dict:*-item`；审计模块名 `file_explorer`/`admin_role` 同步为 kebab（`operation_log.module` 数据格式变更）

- **组件命名规范化**：`components/admin/nav-config.tsx` → `NavConfig.tsx`

### Fix

- **`@fsdx/ai-rich-editor` 对话状态与自动应用修复**：
  - **「思考中/已思考」按消息判定**：思考气泡的 loading/标题由全局 `chat.isLoading` 改为按「该消息是否为正在流式生成的最后一条」判定（经 `MessageStreamContext` 注入），避免已完成消息在后续生成期间误显示「思考中…」、与进行中的串了
  - **`autoApply` 取最后一个 HTML 代码块**：流结束回调改为取回复中最后一个代码块（而非第一个），修改类回复（先贴旧/分块再给最终产物）能正确应用改动后的完整片段；新增 `lastHtmlFragment` 纯函数与单测
  - **提取失败可感知**：`autoApply` 开启但回复未检测到 HTML 代码块时，经 `notify` 提示「已跳过自动应用」，不再静默不生效
  - **发送后过渡 loading**：发送消息后、首个 assistant 内容到达前，消息区末尾显示「请求中…」加载占位（TanStack AI 的 assistant 消息为惰性创建，等待期 messages 末尾仍是 user），消除模型反馈前的空白等待
  - **HTML 代码块流式实时同步**：`autoApply` 开启时，AI 流式生成中的 HTML 代码块累计新增达到阈值（默认 200 字符）即同步到编辑器与预览，边生成边看到成型效果；新增 `currentHtmlFragment`（支持未闭合代码块提取）纯函数与单测

- **[infra] 修复 OpenAI 兼容（Chat Completions）推理模型思考内容被丢弃**：
  - **根因**：`@tanstack/ai` 的 OpenAI 兼容适配器在默认 Chat Completions 面上 `extractReasoning` 为空实现，而 DeepSeek-R1/Qwen3/Moonshot 等厂商的思考增量在 `delta.reasoning_content`（部分为 `delta.reasoning`/`reasoning_details`）而非 `delta.content`，故被静默丢弃——导致 `@fsdx/ai-rich-editor` 无「思考中…」气泡，且推理阶段前端全程静默、思考结束后正文才涌入，观感呈「伪流式」（实际服务端/客户端流式链路无缓冲）
  - **修复**：新增 `shared-services/ai/ai.reasoning-adapter.ts`（`ReasoningCompatibleChatAdapter` 子类重写 `extractReasoning`，兼容 `reasoning_content`/`reasoning`/`reasoning_details` 三种字段与 `{content|text}` 对象形态）；`ai.provider.ts` 由 `openaiCompatible()` 改为自建 OpenAI client + 统一返回该子类，非推理模型无该字段自然返回 undefined、零回归；`openai` 提升为 app 直接依赖
  - **能力位语义收敛**：`createModel`/`toModelDef` 能力位映射移除，`reasoning/jsonOutput/toolCalls` 等模型元数据保留供管理页展示与解析，`extractReasoning` 改为无条件尝试提取
  - 前端 `@fsdx/ai-rich-editor` 的 `ThinkingPart` 渲染链路与 `useChat` 已具备，无需改动

- **AI 厂商管理弹窗编辑模型不回显**：`AiProviderFormModal` 表单设了 `preserve={false}`，在 `Modal destroyOnHidden` 重挂载下会导致 `Form.List` 的模型行嵌套字段值丢失（真实浏览器复现：厂商字段回显、模型名/展示名为空）。修复为：移除 `preserve={false}`；外层按每次打开自增 `key` 重挂载内容组件（重建表单实例），编辑以当前厂商为 `initialValues`、新增预置一个空模型行；`Form.List` 改用标准解构 `({ key, name, ...restField })`（不再把 `key` spread 进 `Form.Item`）；模型名字段用 `Input` 保证回显

- **前台登录后 Header 登录态不刷新**：客户端登录成功仅 `navigate` 到首页，`ClientAuthProvider` 不重挂载导致 Header 仍显示未登录；登录页 `onSubmit` 成功后补充调用 `useClientAuth().refetch()`，使用户名/消息/退出入口即时更新

- **统一 Asia/Shanghai 时区基准（定时任务/日志切割/按天查询）**：
  - `@fsdx/lib` 新增 `@fsdx/lib/date-format`（dayjs 实现）：`DEFAULT_TASK_TIME_ZONE`（`Asia/Shanghai`）、`DATE_ONLY_REGEX`、`toDateString` / `parseDateOnly` / `toDayRange`，天边界解析不依赖服务器时区（`TZ=UTC` 下已验证）
  - 定时任务：`registerTask` 支持 `timeZone` 字段，`CronJob` 默认按 `Asia/Shanghai` 调度（原依赖服务器本地时区，UTC 服务器上「每天 3:00」会偏成北京时间 11:00）
  - 日志体系：pino 日志文件名按天切割与 `cleanExpiredLogs()` 清理截止统一按 `Asia/Shanghai` 计算，与任务调度时区一致
  - 按天查询：operation-log 列表、埋点事件列表与事件分析的 `startDate/endDate` 边界改用 `toDayRange`（原 `new Date("YYYY-MM-DD")` 按 UTC 解析导致窗口偏移，事件查询页传 `endOf("day")` 再 +1 天造成边界溢出）；schema 增加 `YYYY-MM-DD` 格式校验；事件查询/分析页改传 date-only，与操作日志一致

- **中间件 import-protection 告警**：`resolveAdminAuthContext`/`resolveClientAuthContext` 下沉到 `middleware/*.server.ts`，中间件 guard 在 `.server()` 回调内动态导入；客户端构建剥离回调后不再残留 `.server` 依赖（此前 admin 侧因函数被 export 无法被死代码消除而告警）

- **AdminRootDocument `<title>` 告警**：`{siteName} 管理后台` 两个 children 改为模板字符串，消除 React title 数组警告

- **登录/注册/找回密码页 tsc 报错**：`form.Subscribe` 的 `selector` 泛型推断被 `NoInfer` + 默认值阻断（TS 6），改为全量 FormState 订阅（去掉 selector），`state.canSubmit`/`state.isSubmitting`/`state.values.email` 直接读取，消除 FormState 类型不匹配

### Docs

- **文档体系边界治理（对齐 bom-easy documentation-architecture）**：
  - 新增 `docs/documentation-architecture.md` 作为文档边界模型 SSOT：六层体系（AGENTS → guide → skills → commands → checklists → docs）、内容性质→归属映射表、事实 SSOT 表、引用图、文档元信息块约定、维护规则
  - AGENTS.md 新增「文档体系」章节（L0-L5 分层 + 归属判定 + 事实不复制 + 引用单向可追踪），README 文档索引补收录
  - 新增 `.agents/guide.md` 任务导航：任务 → skills/docs/commands/checklists 映射 + 文档索引
  - docs/ 6 篇平台类文档头部补元信息块（定位 / SSOT / 引用关系 / 更新触发）
  - 数量/清单类事实收敛：README 与 docs 中「17 张表」「9 个缓存实例」「61 个权限常量」等改为「当前值 + 以代码为准」标注，数字准确性由权威文档兜底

- **文档全面校准 + 去重收敛**（对齐请求 ID 贯通、Prometheus 指标、routes/services 分层重构、i18n/track 服务拆分、TS 7 / Biome 2.5 等代码现状）：
  - 事实校准：AGENTS / README 技术栈版本（TypeScript 7、Biome 2.5）、删除已移除的 `pnpm changeset` 命令、README 命令表精简为常用项；缓存实例数 8 → **9**（新增 track 频控 `sessionRateCache`）；迁移失败行为按代码改为 `try/catch` + `logger.warn` 容错（非 fail-fast）；Server Route 例外补充 `routes/api/metrics.tsx`；`operation_log` ER 图补充 `request_id` 列并注明该表 camelCase 列命名例外；`dict` 缓存启动加载描述修正为懒加载；`configTranslationCache` 归属修正为 `shared-services/config/`；i18n 拆分后路径更新（`i18n-ui.server.ts` / `i18n-content.server.ts`）；track 服务子文件索引（meta/validate/analytics）；SF 错误日志移除已删除的 `ApiAuthError`、补充 `ClientAuthError` 与埋指标/`toClientError` 归一化；环境变量补充 `DB_POOL_*` 连接池参数；文件存储物理路径修正为 `{STORAGE_DIR}/uploads/{date}/{name}`；登录时序图 SFn 命名统一 `SFn` 后缀
  - 新增基础设施入文档：请求 ID 贯通（requestIdMiddleware / `x-request-id` / `operation_log.request_id`）与 Prometheus 指标（`/api/metrics`、3 个预置指标、进程内聚合边界）写入 AGENTS / architecture-overview / deployment-ops / architecture skill
  - 去重收敛：技术栈版本、命令表、缓存实例清单、中间件执行链路、单实例一致性边界、服务层三层契约等重复声明各收敛为单一事实来源 + 交叉引用（auth-permission-model / server-function skill / cache-system / deployment-ops 各为权威载体，其余改链接）
  - skills 同步：cache 实例表 8→9 并与 cache-system 互标同步提示；server-function 全局错误日志改 `AdminAuthError`/`ClientAuthError` + `toClientError`；architecture 补 `lib/metrics`、请求 ID、Prometheus；permission 补权限清单引用

- **新增数据库迁移 skills（db-sqlite / db-mysql）**：
  - 沉淀 PostgreSQL → SQLite 完整迁移指南为 `db-sqlite` skill：基于 drizzle v1.0-rc.4 + node:sqlite 异步驱动基态，覆盖驱动选型、pg-core→sqlite-core 类型映射、约束差异（部分唯一索引/ON UPDATE CASCADE/降序索引）、**事务同步化（node-sqlite 'sync' kind 事务回调必须同步，否则提前提交）**、时间序列 SQL 改写、日期类型 Date→number、测试 mock 终结符适配与迁移执行流程
  - 新增 `db-mysql` skill：mysql2 异步驱动，事务与普通查询全部保持 await、日期保持 Date，迁移面最小；覆盖 uuid→char(36)、jsonb→json、json 列默认值限制等 MySQL 特有差异
  - db-schema skill 相关链接、AGENTS.md 数据库章节同步补齐目标库速查与 drizzle v1 基态说明

- **子包文档补齐 + 文档/技能对齐**：
  - 新增三个子包 README（`packages/lib/README.md` / `packages/ui-ssr/README.md` / `packages/ui-spa/README.md`），含 subpath 导出清单、宿主集成约束与依赖边界；根 README、AGENTS.md、architecture-overview 建立对子包文档的引用
  - 删除已完成的历史方案 `docs/monorepo-restructure.md`（其包边界内容由三个子包 README 承接）
  - docs 事实对齐：README（17 张表 / 8 个缓存实例 / `db:push`→`db:generate`+`db:migrate`）、cache-system（`@fsdx/lib/cache-core` 与实例路径、启动时序）、database-design（`admin_role_ids` / `client_role_ids` JSONB 多角色，无外键）、auth-permission-model（客户端 RBAC、61 个权限常量、`resolveAdminAuthContext` 现状实现）、event-tracking（预置 5 事件 / 11 属性、路径与函数名）、deployment-ops（core 基础设施路径、env 位于 `app/`）
  - skills 对齐：8 个 skill 修正过时路径与流程（core subpath 迁移、`@fsdx/ui-spa/table` 与 `antd-static` 导入、`logCrud` 一行式审计、mockDb 17 张表清单、`db:generate`+`db:migrate` 迁移流程）
  - **文档瘦身**：AGENTS.md 552 → 276 行（与 skill 重复的细节压缩为「硬规则 + skill 链接」，删除已修复的历史节；`src/services/` 准入门槛、就近原则、Server Route 例外补入 server-function skill，jsonb `$type` 约定补入 db-schema skill，`logExternalRequest` 字段语义补入 architecture skill）；`auth-permission-model.md` 640 → 552 行（删除重复性角色关系/客户端缓存 flow 与散乱文字，保留并时效修正整体架构、管理员登录、客户端注册登录、系统初始化四张图，按查考级组织）
  - 文档 review 修正：README 快速开始 env 路径指向 `app/.env.example`；i18n skill「支持的语言」片段去掉与导入重复的本地声明；cache-system 启动时序图更正 dict 缓存为懒加载（仅 config/track 元数据启动热加载）

- **文档引用源与事实校准（`.agents` 为引用权威，`.opencode` 不再作为文档引用来源）**：
  - AGENTS 命令表 `/deploy` 与 CHANGELOG 条目中 `.opencode/commands/*` 引用改为 `.agents/commands/*`；软链机制描述保留并明确内容以 `.agents/` 为准
  - 事实修正：缓存清单口径统一（`sessionRateCache` 位于 `track.validate.ts`，AGENTS / cache-system / README 三处一致）；`operation_log` 操作者列名 `operator_id`→`operatorId`（camelCase 例外）；auth-permission-model 登录/初始化页路径补 `index.tsx`、bcrypt cost 表述补自助重置=12（明确排除 init 的 cost=10）；deployment-ops init 页路径修正
  - 规则层补全：db-schema skill 补 `track_event_meta` / `track_property_meta` varchar 主键例外；test-writing skill 补按子模块/子功能拆分测试文件命名说明；命令表补 `/check-architecture`；documentation-architecture skills 清单补全至 10 个（AGENTS core 目录树模块明细已移交给 core README，见下条收敛记录）
  - 清理 `.opencode/` 未入库残留（node_modules / package.json / package-lock.json / .DS_Store），仅保留指向 `.agents/` 的软链视图

- **工程结构描述收敛（消除重复罗列）**：
  - AGENTS「工程结构」树去重：`lib/` 段删文件明细（薄壳名保留在注释）、core 段删模块明细只留 `utils/i18n/cache/infra` 四桶分层（导出清单指向 core README），避免与包 README 双份维护
  - architecture-overview 删除「目录职责矩阵」与「关键文件索引」两节（前者职责/规则与 AGENTS 树及既有章节重复，后者前 10 行即 AGENTS 树注释、后 9 行系文档导航）：改为「目录职责」引用段（指向 AGENTS 工程结构/包边界/依赖方向）+「相关文档」导航表，文件级职责不再重复罗列
  - architecture-overview「系统分层架构」图与「路由分层」树收敛为概览：删除 services 22 个模块名、core 模块清单与「17 张表 + 9 个缓存」等易漂移枚举（图内改指向 `src/services/`、core README、database-design、cache-system），路由树改分组概览并以 `src/routes/`（`routeTree.gen.ts`）为 SSOT

- **文档体系统一治理（doc:check 守门补强 + markdown 风格成文）**：
  - CHANGELOG 结构重整：历史积压条目按分类拆分为版本段并合并重复分类标题，恢复「每个分类仅一个块」规则；AGENTS / deploy command 的 CHANGELOG 规则一致
  - doc:check 守门补强：新增 skill 数量事实（`computeFacts` 扫描 `.agents/skills`，拦截「N 个 skill」漂移），扫描范围扩展至 `.agents/` 规则文档、子包 README 与 deploy README（CHANGELOG 为历史记录不参与当前事实比对）
  - documentation-architecture 新增「markdown 风格规范」章节（文件结构/标题层级/表格/代码块/中文排版/CHANGELOG 结构/skill 与 command 结构模板），AGENTS 文档体系章节补引用；修正 skill 清单 10→12（补 derive-project / upstream-sync）
  - deploy command 补 H1 标题，与其余 command 结构对齐

### 依赖升级

- **major 版本升级（批次 C）**：
  - **typescript 6→7.0.2**：原生 Go 移植编译器（约 10x 加速），仅使用 CLI `tsc --noEmit` 无程序化 API 依赖，tsconfig 无已弃用选项（bundler 解析/显式 types/无 baseUrl）零适配，app 全量 tsc 降至约 1s
  - **openai 6→7.4.0**：要求 Node 22+（运行时 v24 满足），`ai.ts` 调用无需改动
  - **nodemailer 8→9.0.4**：破坏性变更仅涉远程内容 TLS 校验与 `NoAuth`→`ENOAUTH` 错误码，`mail.ts` 不受影响（@types/nodemailer 保持 8.x 兼容）
  - **lucide-react 0.577→1.29.0**：1.x 为 0.x 重编号，peer 兼容 React 19，所用图标名全部保留
  - **jsdom 28→30.0.1**：3 处 `@vitest-environment jsdom` 测试验证通过
  - **@types/node 22→24**：对齐 node v24 运行时（非 26，避免超前类型）
  - **@biomejs/biome 2.4.5→2.5.7**：新规则自动修复（`organizeImports` 导出排序、`useOptionalChain` 5 处语义等价变换），schema 同步 2.5.7

- **批量升级 patch + minor 依赖（29 个）**：
  - TanStack 全家桶：react-router 1.170.21、react-start 1.168.38、router-plugin 1.168.26、react-form/react-form-start 1.33.3、router-devtools 1.167.1、react-devtools 0.10.9、devtools-vite 0.8.3
  - React 生态：react/react-dom 19.2.8、@types/react 19.2.18、@vitejs/plugin-react 6.0.5、vite 8.2.1
  - antd 生态：antd 6.5.3、@ant-design/icons 6.3.2
  - 核心库：i18next 26.3.6、react-i18next 17.0.11、jose 6.2.8、hono 4.13.0、@hono/node-server 2.1.0、pg 8.22.0、dompurify 3.4.13、isomorphic-dompurify 3.22.0、@alicloud/dysmsapi20170525 4.6.0
  - 构建/工具：tailwindcss 4.3.3、vitest 4.1.10、tsx 4.23.9、monaco-editor 0.56.0、nitro 260610-beta、@radix-ui/react-slot 1.3.3、@types/pg 8.20.4、@types/nodemailer 8.0.1

- **antd 6.5.3 已官方修复 Card/Image 复合组件 JSX 声明缺陷**：删除 `app/src/types/antd-fix.d.ts` 与 `packages/ui-spa/src/antd-fix.d.ts`，移除 `Select`/`DictSelect` 的 `role="combobox"` 及 `UploadFile` aria 空串等绕过

- **workspace peer 对齐单实例**：ui-spa/ui-ssr 的 `react`/`react-dom` peer 收紧至 `^19.2.8`，ui-spa 的 `antd`/`@ant-design/icons`/`@tanstack/react-router`/`monaco-editor` peer 同步对齐 app 实际版本

- **共享依赖上移根 package.json**（私有 monorepo，版本统一在根管理）：
  - `dependencies`：`react`/`react-dom`/`i18next`（app + ui 包 / core 多包直接使用）；`devDependencies`：共享工具链 `vitest`/`@types/react*`/`@types/node`/`@testing-library/*`/`jsdom`
  - app 删除 16 个冗余声明（`pino`/`jose`/`openai` 等仅经 `@fsdx/lib` 间接使用，不直接 import）
  - core/ui-ssr/ui-spa 移除 `react`/`react-dom` peer 声明，单实例由根 `node_modules` 唯一副本保证（依赖根 hoisting 隐式解析）
  - ui-spa 保留 `antd`/`@ant-design/icons`/`@tanstack/react-router`/`monaco-editor`/`@wangeditor/*`/`dayjs` peer（单实例约束不变）

- **移除 changeset 工具链**：库包全部 `private: true` 不发布，删除根 `changeset`/`version`/`release` 脚本、`@changesets/cli` 依赖与 `.changeset/` 目录

### Breaking Changes

- **单人多角色改造（双端 RBAC）**：`admin_user.role_id` / `client_user.client_role_id` 单角色外键 → `admin_role_ids` / `client_role_ids`（jsonb string[]，多角色权限取并集）
  - 迁移 `0001_curious_maximus.sql`：新增 jsonb 数组列并回填旧单角色数据后删除旧列
  - 管理员/客户端用户管理页角色字段改多选；新增 `/admin/client-roles` 客户端角色管理页（含 `client-role:view/create/edit/delete` 权限码与菜单项）
  - `AdminUser.roleName` → `roleNames: string[]`；`getAdminRolePermissions` / `getClientRolePermissions` 改为按角色 id 数组合并权限

## 历史版本

- [v1.0.0 - 2026-06-23](docs/archive/changelog/v1.0.0.md)
