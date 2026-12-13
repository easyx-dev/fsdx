# 开放 API 与接入令牌

- 定位：第三方系统以程序化方式接管站内业务（基座提供骨架与端点工厂，具体业务端点由衍生项目按命名空间追加），统一走 OAuth2 client credentials 双轨令牌
- 代码入口：`app/src/services/api-client/`（凭证与令牌）、`app/src/middleware/api-token.ts`（鉴权）、`app/src/client/routes/api/{user,app}/`（业务端点）
- 端点清单与令牌类型以路由文件为准；本文只解释模型与接入方式

## 双轨令牌

| 令牌 | 创建方 | 身份 | 权限 |
|---|---|---|---|
| 用户令牌 `client_type=user` | 站内用户自助（门户「集成」） | 令牌携带绑定用户 | 实时继承该用户角色权限（`matchPermission`），只能访问本人数据 |
| 应用令牌 `client_type=application` | 管理端「应用令牌」（`api-client:manage`） | 无用户身份（app-only） | 等价系统管理员（`["**"]`），访问/操作全局数据 |

对应业内口径：用户令牌是 **delegated token**（代表用户），应用令牌是 **application token**（app-only / M2M）。应用本身是标准 OAuth client（`client_id` / `client_secret`），换取令牌的 grant 为 `client_credentials`。

密钥交付：创建与轮换时回显一次；列表页可点「查看」按需请求读取（`reveal_secret` 写入操作审计，门户记本人、管理端记管理员）。

## 命名空间约定

- `/api/user/**` 只接受用户令牌，`/api/app/**` 只接受应用令牌；类型不符返回 403 `TOKEN_KIND_NOT_ALLOWED`
- `/api/oauth/**`：`token` 免鉴权、`me` 接受两种令牌
- **单数/复数约定**：`/api/user` 表示「当前令牌身份」，用户资源用 `/api/users/**`（复数），不嵌套在 `/api/user` 之下
- 业务端点一律 **POST 且路径不带参数**：资源 id 与筛选条件放 body，schema 是类型派生与 SDK 生成的单一来源
- OAuth 端点用 GET，凭证走 `Authorization: Basic`（或 `X-Client-Id` / `X-Client-Secret`），不进 query

## 换取令牌

```bash
curl -H "Authorization: Basic $(printf '%s' 'CLIENT_ID:CLIENT_SECRET' | base64)" \
  https://<你的域名>/api/oauth/token
```

```json
{
  "success": true,
  "code": "OK",
  "message": null,
  "data": { "access_token": "...", "token_type": "Bearer", "expires_in": 7200 },
  "requestId": "…",
  "traceId": "…"
}
```

令牌有效期 2 小时，到期重新换取；后续请求带 `Authorization: Bearer <access_token>`。

## 响应信封与链路追踪

所有开放端点返回同一信封：`{ success, code, message, data, requestId, traceId }`。

- `code`：`OK` 或错误码（`INVALID_PARAMS` / `UNAUTHORIZED` / `INVALID_CREDENTIALS` / `TOKEN_INVALID` / `APP_DISABLED` / `USER_DISABLED` / `TOKEN_KIND_NOT_ALLOWED` / `PERMISSION_DENIED` / `NOT_FOUND` / `CONFLICT` / `RATE_LIMITED` / `INTERNAL_ERROR`），定义见 `services/api-client/api-response.server.ts`
- `requestId`：与日志、操作审计同源（响应头 `x-request-id` 亦回写）
- `traceId`：本次请求的 W3C trace-id；上游若带 `traceparent` 则延续，响应头会回写 `traceparent`
- 每个开放请求都会透传/生成 trace-id 并在响应头与信封回写；**只有请求内部真正发生出站调用时才落一条 `source=open-api` 的调用链**（纯查询请求不产生空链），链内出站调用挂在同一链上；指标为 `open_api_requests_total` / `open_api_duration_seconds`

## 失效语义

- 权限变更按请求重算，不把权限写进令牌；用户角色解析带 5 分钟缓存（`client_user` 鉴权上下文缓存），撤权最迟 5 分钟后生效
- 停用应用或软删：已签发令牌在下一次请求即被拒绝（`APP_DISABLED`）
- 停用绑定用户：用户令牌立即失效（`USER_DISABLED`）
- 轮换 `client_secret`：旧 secret 无法再换令牌，**已签发令牌仍有效至过期**
- 权限变更实时生效：令牌不携带权限快照，每次请求都按用户当前角色计算

## 新增一个开放能力的四步

1. 在 `services/<域>/` 里写门面函数，显式接收调用主体（不读 cookie / 全局态）
2. 在 `*-open.schemas.ts` 里定义 body schema（用户令牌与应用令牌各一套）
3. 在 `routes/api/user|app/` 下建路由文件，用 `defineUserApiRoute` / `defineAppApiRoute` 包裹
4. 在本文与 `AGENTS.md` 补一句命名空间归属，并确认令牌类型声明正确

## 与出站观测的关系

`external_target`（`shared-services/external-observability`）是**出站**调用的策略档案（超时 / 重试 / 采集 / 告警），与入站凭证模型正交：本模块管「谁可以调用我们」，出站观测管「我们如何调用外部」。webhook 出站的签名密钥取接入应用的 `client_secret`（`getSigningSecret`）。
