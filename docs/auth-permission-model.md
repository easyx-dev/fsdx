# 身份认证与权限模型

> 定位：平台机制类 · 人类阅读
> 单一事实来源：`src/middleware/admin-auth.ts`（adminPermGuard）与 `src/middleware/client-auth.ts`（clientAuthGuard/clientPermGuard）、`src/permissions/`（权限码）、`src/db/schema/admin-role.ts` / `client-role.ts`（角色表）
> 引用关系：← 被 architecture-overview 引用、AGENTS「鉴权中间件」章节链接；→ 引用权限码代码单一事实来源
> 更新触发：认证/授权中间件、RBAC 模型、角色表或权限码变更时

## 概述

本项目采用**双用户体系 + RBAC + JWT** 的认证授权架构：

| 用户体系 | 入口路由 | Cookie 名 | 是否支持 RBAC | 注册方式 |
|----------|----------|-----------|---------------|----------|
| 管理端 (admin) | `/admin/login` | `admin_token` | 是（admin_role 表） | 仅管理员手动创建 |
| 客户端 (client) | `/login` | `client_token` | 是（client_role 表） | 公开注册 + 邮箱验证码 |

两套体系使用**独立的 Cookie**，允许同一浏览器同时登录管理员和前台用户。

---

## 整体架构

```mermaid
flowchart TB
    subgraph Browser["浏览器"]
        direction LR
        AdminPage["/admin/*"]
        ClientPage["前台页面"]
    end

    subgraph TanStackStart["TanStack Start"]
        subgraph RequestMiddleware["请求中间件"]
            Locale["localeMiddleware"]
            CSRF["createCsrfMiddleware<br/>(仅 ServerFn)"]
        end

        subgraph ServerFunctions["Server Functions"]
            direction TB
            subgraph AdminSF["管理端 SF"]
                Login["adminLoginSFn"]
                CurrentAdmin["getCurrentAdminSFn"]
                Protected["其他受保护 SF"]
            end
            subgraph ClientSF["客户端 SF"]
                ClientLogin["clientLoginSFn"]
                ClientRegister["clientRegisterSFn"]
                CurrentClient["getCurrentClientSFn"]
            end
        end

        subgraph AuthMiddleware["鉴权中间件"]
            PermGuard["adminPermGuard<br/>权限校验工厂"]
            Resolver["resolveAdminAuthContext()<br/>登录校验 + 权限校验一步完成"]
        end
    end

    subgraph DB["PostgreSQL"]
        AdminTbl["admin_user"]
        RoleTbl["admin_role<br/>(permissions: JSONB)"]
        ClientTbl["client_user"]
        ClientRoleTbl["client_role<br/>(permissions: JSONB)"]
        CaptchaTbl["captcha_code"]
    end

    Browser --> RequestMiddleware
    RequestMiddleware --> ServerFunctions
    AdminSF --> AuthMiddleware
    Protected -.->|".middleware([adminPermGuard(PERM)])"| PermGuard
    PermGuard --> Resolver
    Resolver --> AdminTbl
    Resolver --> RoleTbl
    ClientSF --> ClientTbl
    ClientSF --> ClientRoleTbl
    ClientSF --> CaptchaTbl
```

---

## 数据库模型

### ER 图

```mermaid
erDiagram
    admin_role {
        uuid id PK "defaultRandom()"
        varchar name UK "角色名称"
        varchar slug UK "角色标识"
        jsonb permissions "权限码数组，如 ['news:*','admin:view']"
        text description "角色描述"
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at "软删除"
    }

    admin_user {
        uuid id PK "defaultRandom()"
        varchar username UK "用户名"
        varchar email UK "邮箱"
        varchar password_hash "bcrypt 哈希"
        varchar avatar "头像"
        jsonb admin_role_ids "角色 id 数组（多角色，无外键）"
        boolean is_root "是否超级管理员(仅一个)"
        varchar status "active/disabled"
        timestamp last_login_at
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at "软删除"
    }

    client_role {
        uuid id PK "defaultRandom()"
        varchar name UK "角色名称"
        varchar slug UK "角色标识"
        jsonb permissions "客户端权限码数组"
        text description "角色描述"
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at "软删除"
    }

    client_user {
        uuid id PK "defaultRandom()"
        varchar username UK "用户名"
        varchar email UK "邮箱"
        varchar password_hash "bcrypt 哈希"
        varchar avatar "头像"
        jsonb client_role_ids "角色 id 数组（多角色，无外键）"
        varchar status "active/disabled"
        boolean email_verified "邮箱是否验证"
        timestamp last_login_at
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at "软删除"
    }

    captcha_code {
        uuid id PK "defaultRandom()"
        varchar type "email/sms/image"
        varchar target "目标(邮箱/手机/图形token)"
        varchar code "验证码值"
        boolean used "是否已使用"
        timestamp expired_at "过期时间"
        timestamp created_at
    }

    admin_role ||..o{ admin_user : "admin_role_ids (jsonb 数组)"
    client_role ||..o{ client_user : "client_role_ids (jsonb 数组)"
```

### 关键约束

- `admin_user.is_root` 有**部分唯一索引**：`CREATE UNIQUE INDEX idx_admin_user_single_root ON admin_user (is_root) WHERE is_root = true`，从数据库层面保证全局仅一个 root 管理员。
- 角色关联使用 `admin_role_ids` / `client_role_ids`（JSONB 字符串数组），支持**多角色**，多角色权限取并集（任一角色含某权限即拥有）；与角色表**无外键约束**。

### `admin_role.permissions` 字段

权限以 `jsonb` 格式存储，值为字符串数组：

```json
["news:*", "admin:view", "admin:create", "dict:*", "dashboard:view"]
```

支持三种通配形式：
- `"**"` — 超级通配符，匹配所有权限
- `"news:*"` — 分组通配符，匹配该模块下所有操作
- `"news:view"` — 精确匹配

### `admin_user` vs `client_user` 差异

| 特性 | admin_user | client_user |
|------|------------|-------------|
| 角色关联 | `admin_role_ids`（JSONB 多角色） | `client_role_ids`（JSONB 多角色） |
| is_root | 有（部分唯一索引） | 无 |
| 邮箱验证 | 无 | `email_verified` 字段 |
| 注册入口 | 管理员手动创建 | 公开 `/register` |
| 认证缓存 | `adminUserCache`（5 分钟 TTL） | `clientUserCache`（5 分钟 TTL） |
| 中间件保护 | `adminAuthGuard` / `adminPermGuard` / `adminPermRouteGuard` | `clientAuthGuard` / `clientPermGuard` / `clientPermRouteGuard` |

---

## 身份认证流程

### 管理员登录时序

```mermaid
sequenceDiagram
    participant Browser as 浏览器
    participant LoginSF as adminLoginSFn<br/>(Server Function)
    participant Server as adminLogin()<br/>(.server.ts)
    participant DB as PostgreSQL
    participant JWT as signToken()

    Browser->>LoginSF: POST { username, password }
    LoginSF->>Server: adminLogin(username, password)

    Server->>DB: SELECT * FROM admin_user WHERE username = ?
    DB-->>Server: user row

    alt 用户不存在 / 已删除 / 状态非 active
        Server-->>LoginSF: { success: false, message: "用户名或密码错误" }
        LoginSF-->>Browser: 错误信息
    else 用户校验通过
        Server->>Server: bcrypt.compare(password, passwordHash)
        alt 密码错误
            Server-->>LoginSF: { success: false, message: "用户名或密码错误" }
        else 密码正确
            Server->>DB: UPDATE admin_user SET last_login_at = now()
            Server->>JWT: signToken({ userId, username, userType: "admin" })
            JWT-->>Server: JWT Token (HS256, 7 天有效)
            Server-->>LoginSF: { success: true, user, token }
            LoginSF->>Browser: setCookie("admin_token", token, httpOnly)
            Browser->>Browser: 跳转 /admin
        end
    end
```

### 客户端注册与登录流程

```mermaid
sequenceDiagram
    participant Browser as 浏览器
    participant RegisterSF as clientRegisterSFn
    participant LoginSF as clientLoginSFn
    participant Server as clientAuth.server.ts
    participant DB as PostgreSQL
    participant Captcha as captcha.server.ts
    participant JWT as signToken()

    Note over Browser,Captcha: === 注册流程 ===

    Browser->>RegisterSF: POST { username, email, password, captcha }
    RegisterSF->>Server: clientRegister()

    Server->>Captcha: verifyCaptcha("email", email, captcha)
    alt 验证码无效或过期
        Captcha-->>Server: false
        Server-->>RegisterSF: { success: false, message: "验证码错误或已过期" }
    else 验证码有效
        Server->>DB: 检查用户名/邮箱唯一性
        alt 已存在
            Server-->>RegisterSF: { success: false, message: "用户名或邮箱已存在" }
        else 可用
            Server->>DB: INSERT INTO client_user
            Server->>DB: 分配默认普通用户角色（按 slug="normal-user" 固定查询，init 种子预置）
            Server-->>RegisterSF: { success: true }
            Browser->>Browser: 跳转 /login
        end
    end

    Note over Browser,Captcha: === 登录流程 ===

    Browser->>LoginSF: POST { username, password }
    LoginSF->>Server: clientLogin()
    Server->>DB: SELECT * FROM client_user WHERE username = ?
    Server->>Server: bcrypt.compare(password, passwordHash)
    Server->>JWT: signToken({ userId, username, userType: "client" })
    Server-->>LoginSF: { success: true, user, token }
    LoginSF->>Browser: setCookie("client_token", token, httpOnly)
```

---

## JWT Token

| 字段 | 说明 |
|------|------|
| 算法 | HS256（`jose` 库，`#/shared-services/jwt`） |
| 密钥 | `process.env.JWT_SECRET`（app 惰性单例壳缓存为 `Uint8Array`） |
| 有效期 | 7 天 |
| 载荷 | `{ userId: string; username: string; userType: "admin" \| "client" }` |

`userType` 字段用于区分管理端和客户端 token，防止跨体系 token 滥用。`verifyToken` 失败时返回 `null`（不抛异常）。

---

## 权限模型 (RBAC)

### 权限码体系

> 完整清单以 `src/permissions/admin-permissions.ts` 与 `src/permissions/client-permissions.ts` 为准。

权限码格式：`{模块}:{操作}`，按模块分组（清单以 `src/permissions/` 为准）：

| 模块 | 权限码 |
|------|--------|
| `news` | `view`, `create`, `edit`, `delete`, `publish`, `export`, `import` |
| `admin` | `view`, `create`, `edit`, `delete` |
| `client` | `view`, `create`, `edit`, `delete` |
| `admin-role` | `view`, `create`, `edit`, `delete` |
| `client-role` | `view`, `create`, `edit`, `delete` |
| `dict` | `view`, `create`, `edit`, `delete`, `create-item`, `edit-item`, `delete-item`, `export`, `import` |
| `config` | `view`, `create`, `edit`, `delete`, `export`, `import` |
| `file` | `view`, `upload`, `edit`, `delete` |
| `file-explorer` | `view`, `upload`, `delete`, `rename`, `mkdir` |
| `log` | `view`, `download` |
| `dashboard` | `view` |
| `track` | `view`, `query`, `manage` |
| `message` | `view`, `send`, `delete` |
| `translation` | `view`, `manage`, `export`, `import` |
| `ai` | `test`, `chat`, `provider` |

每个权限常量通过 `definePermission(code, name, desc)` 创建，返回 `{ code, name, desc, group }` 结构（`group` 由 code 前缀自动推导）。

### 权限匹配算法

`matchPermission(rolePermissions, requiredCode)` 匹配纯函数在 `@fsdx/lib/match-permission`，三级优先级：

1. **`**` 超级通配符**：拥有全部权限，直接通过
2. **精确匹配**：如角色有 `news:create`，请求 `news:create` 通过
3. **分组通配符**：如角色有 `news:*`，请求 `news:create` / `news:edit` 等均通过

关键函数（管理端在 `src/permissions/admin-permissions.ts`，客户端同理）：
- `matchPermission(rolePermissions, requiredCode)` — 核心匹配逻辑
- `hasAdminPermission(rolePermissions, AdminPermissionDef)` — 单个权限校验
- `hasAnyAdminPermission(rolePermissions, AdminPermissionDef[])` — 任意满足（OR）
- `hasAllAdminPermissions(rolePermissions, AdminPermissionDef[])` — 全部满足（AND）

---

## 中间件与守卫

### 中间件执行链路

```
requestMiddleware                    functionMiddleware
┌───────────────────────┐     ┌─────────────────────────┐
│ requestIdMiddleware   │     │ sfErrorLogger           │
│ localeMiddleware      │     │ (覆盖所有 SF)            │
│ createCsrfMiddleware  │     │ 鉴权失败 warn / 异常 error│
│ (仅 ServerFn)         │     │ 埋耗时/结果指标           │
└──────────┬────────────┘     │ toClientError 归一化抛出  │
           ▼                  └─────────────────────────┘
  createServerFn.middleware([adminPermGuard(PERM)])
           │
           ▼
  resolveAdminAuthContext(token)        ← 单步完成登录校验 + 权限校验
  ┌──────────────────────────────────┐
  │ verifyToken → userType 校验      │
  │ getAdminUserForAuth (带缓存)      │
  │ isRoot → ["**"] / 合并多角色权限   │
  │ hasAdminPermission 校验           │
  │ runWithRequestContext 注入 operator
  └──────────────────────────────────┘
           │
           ▼
  handler() 执行业务逻辑
```

`adminPermGuard(permission)` 内部直接调用 `resolveAdminAuthContext()` 一步完成登录校验 + 权限校验。`adminAuthGuard`（仅登录）与 `adminPermRouteGuard`（Server Route 专用，捕获 `AdminAuthError` 转 HTTP 状态码）为同一定位于 `src/middleware/admin-auth.ts` 的兄弟中间件。

### `resolveAdminAuthContext` 逻辑

```mermaid
flowchart TD
    Start(["resolveAdminAuthContext(token)"])
    CheckToken{"token 存在?"}
    VerifyJWT["verifyToken(token)"]
    CheckJWT{"JWT 有效?"}
    CheckType{"userType === 'admin'?"}
    QueryUser["getAdminUserForAuth()<br/>查 admin_user + 角色（带 adminUserCache）"]
    CheckUser{"getAdminUserForAuth 结果"}
    CheckRoot{"isRoot ?"}
    SetAllPerms["设置 rolePermissions = ['**']<br/>（不查询 admin_role 表）"]
    MergePerms["合并 admin_role_ids 多角色权限（并集）"]
    CheckPerm{"adminPermGuard 场景：<br/>hasAdminPermission(rolePermissions, required)"}
    InjectContext["注入 context: { user, rolePermissions }"]
    Proceed(["执行 handler"])

    Start --> CheckToken
    CheckToken -->|否| Err401a["❌ 401: 未登录或登录已过期"]
    CheckToken -->|是| VerifyJWT
    VerifyJWT --> CheckJWT
    CheckJWT -->|否| Err401b["❌ 401: 未登录或登录已过期"]
    CheckJWT -->|是| CheckType
    CheckType -->|否| Err403a["❌ 403: 无权访问管理端"]
    CheckType -->|是| QueryUser
    QueryUser --> CheckUser
    CheckUser -->|"not_found"| Err401c["❌ 401: 用户不存在"]
    CheckUser -->|"disabled/删除"| Err403b["❌ 403: 账号已被禁用或删除"]
    CheckUser -->|"✅ 有效"| CheckRoot
    CheckRoot -->|是| SetAllPerms --> CheckPerm
    CheckRoot -->|否| MergePerms --> CheckPerm
    CheckPerm -->|"✅ 有权限"| InjectContext
    CheckPerm -->|"❌ 无权限"| Err403c["❌ 403: 权限不足"]
    InjectContext --> Proceed
```

### `adminPermGuard` 工厂函数

```typescript
// src/middleware/admin-auth.ts
export function adminPermGuard(required: AdminPermissionDef) {
  return createMiddleware().server(async ({ next }) => {
    const token = getCookie(COOKIE_NAMES.ADMIN_TOKEN);
    const ctx = await resolveAdminAuthContext(token); // 登录 + 权限校验一步完成
    if (!hasAdminPermission(ctx.rolePermissions, required)) {
      throw new AdminAuthError("权限不足", 403);
    }
    return runWithRequestContext(
      { operator: { id, username, email, type: "admin" } },
      () => next({ context: ctx }),
    );
  });
}
```

**使用示例**：

```typescript
// 仅需登录
export const myFn = createServerFn({ method: "GET" })
  .middleware([adminAuthGuard])
  .handler(async () => { ... });

// 需登录 + 特定权限
export const deleteNewsFn = createServerFn({ method: "POST" })
  .middleware([adminPermGuard(ADMIN_PERMISSIONS.NEWS_DELETE)])
  .handler(async () => { ... });
```

### `AdminAuthError`

自定义错误类，携带 HTTP 状态码：

| 错误信息 | 状态码 | 场景 |
|----------|--------|------|
| `"未登录或登录已过期"` | 401 | Cookie 不存在或 JWT 验证失败 |
| `"无权访问管理端"` | 403 | JWT 的 `userType` 不是 `"admin"` |
| `"用户不存在"` | 401 | JWT 对应的用户记录不存在（如已物理删除） |
| `"账号已被禁用或删除"` | 403 | 用户被软删除或状态非 active |
| `"权限不足"` | 403 | `adminPermGuard` 中权限匹配失败 |

---

## Root 管理员

### 特性

1. **全局唯一** — `admin_user` 表通过部分唯一索引 `idx_admin_user_single_root` 保证仅有一个 `is_root = true` 的记录
2. **自动拥有全部权限** — 在 `resolveAdminAuthContext()` 中，`isRoot` 用户直接设置 `rolePermissions = ["**"]`，**不查询角色表**。这意味着即使 root 关联的角色被删除或权限变更，root 仍保留全部权限
3. **不可禁用** — `src/services/admin-user/admin-user.server.ts` 中 `updateAdminUser` 禁止设置 root 用户 `status !== "active"`
4. **不可删除** — `src/services/admin-user/admin-user.server.ts` 中 `deleteAdminUser` 禁止删除 root 用户

### 系统初始化

```mermaid
sequenceDiagram
    participant Browser as 浏览器
    participant InitPage as /admin/init
    participant InitServer as init.server.ts
    participant DB as PostgreSQL

    Browser->>InitPage: 首次访问系统
    InitPage->>InitServer: checkInitStatus()
    InitServer->>DB: SELECT FROM admin_user WHERE is_root = true
    DB-->>InitServer: null（未初始化）
    InitServer-->>InitPage: false → 显示初始化页面

    Browser->>InitPage: 提交初始化表单
    InitPage->>InitServer: initSystem({ admin: { username, password, email }, siteName, smtp, ai })

    critical 数据库事务
        InitServer->>DB: BEGIN TRANSACTION
        InitServer->>DB: 再次检查 is_root = true 是否存在
        InitServer->>DB: INSERT INTO admin_role (name="超级管理员", slug="super-admin", permissions=["**"])
        InitServer->>DB: INSERT INTO admin_user (is_root=true, admin_role_ids=[新角色ID], ...)
        InitServer->>DB: INSERT INTO system_config (site_name, ai_*) + UPDATE push_channel（SMTP/短信凭据）
        InitServer->>DB: COMMIT
    end

    InitServer->>InitServer: loadConfigCache() 刷新配置缓存
    InitServer-->>InitPage: { success: true }
    Browser->>Browser: 跳转 /admin/login
```

- 首次访问 `/admin` 时，`/admin/init` 路由 `beforeLoad` 调用 `checkInitStatus()`（查询 `admin_user WHERE is_root = true`）；未初始化 → 停留在初始化页，已初始化 → 重定向 `/admin/login`
- `initSystem()` 在**数据库事务**内完成：二次校验 is_root（防并发）→ INSERT 角色（超级管理员，`["**"]`）→ INSERT root 用户 → INSERT 系统配置（站点名/SMTP/AI）；提交后刷新配置缓存，跳转 `/admin/login`
- 两条路由互为守门人（`/admin/init` 与 `/admin/login`），确保用户始终停留在正确页面

---

## 客户端认证

### 认证 Context

`ClientAuthProvider`（`src/client/components/site/ClientAuthProvider.tsx`）挂载时自动调用 `getCurrentClientSFn()` 获取当前登录用户，通过 React Context 向下传递；前台组件经 `useClientAuth()` 消费 `{ user, isLoading, refetch, logout }`。

### 客户端用户内存缓存

`getCurrentClient()` / `getClientUserForAuth()` 使用 5 分钟 TTL 的内存缓存（`clientUserCache`）减少重复数据库查询。缓存失效场景：
- 管理员修改客户端用户状态或角色时，`src/services/client-user/client-user.server.ts` 主动调用 `clientUserCache.delete(userId)`
- 管理员删除客户端用户时，同样清除缓存

### 管理员端认证状态

管理员端在 `/admin/_admin` 布局路由的 `beforeLoad` 中调用 `getCurrentAdminSFn`，返回值通过路由 context 传递给所有子页面。该布局设置 `ssr: false`，所有鉴权在客户端完成。

---

## 客户端组织与部门

客户端用户的归属维度：**组织（扁平）→ 部门（组织内的树）→ 用户（关联表存多部门 + 主部门）**。它与 RBAC 正交——权限决定「能做什么」，组织归属决定「属于谁」。

### 归属模型

| 层 | 表 | 关键约束 |
|----|----|----------|
| 组织 | `client_org` | `code` 未删除行内唯一；扁平无层级，`sort_order` 控制展示顺序 |
| 部门 | `client_dept` | 必属某组织（`org_id` NOT NULL）；`parent_id` 自引用成树；`(org_id, code)` 未删除行内唯一；同级 `name` 不重名由**服务层**校验（根级 `parent_id` 为 NULL，普通唯一索引约束不到 NULL） |
| 归属 | `client_user_dept` | `(user_id, dept_id)` 唯一；`is_primary` 上 `(user_id) WHERE is_primary = true` 部分唯一索引，DB 层保证「每人最多一个主部门」 |

### 物化路径与子树查询

`client_dept.path` 为 `/祖先id/…/自身id/`（uuid 段、含自身、尾斜杠），由此得到三点：**前缀匹配即子树**（一条 `LIKE` 查询，无需递归 CTE）、**段数即层级**（不存冗余 `level` 列）、**拖动换父只需重算自身与全部后代的路径**（同事务）。移动时拒绝移入自身或自身后代，且**不支持跨组织移动**（跨组织会让「用户所属组织」失去唯一含义）。

### 组织归属由主部门推导

`client_user` **不存 `org_id` / `dept_ids` 冗余列**：用户的组织归属恒等于主部门所在组织，列表页批量解析、筛选用子查询命中关联表，因此不存在双写与漂移。同一次归属的所有部门必须属于同一组织（服务层校验）。

### 部门归属可选

本期**不强制**「用户必须有部门」：关联表可为空，此时用户不属任何组织（组织列渲染 `—`）。该约束留待需要时再在服务层补齐；注销用户时其归属行一并物理清理，避免部门删除被残留引用拦死。

### 数据权限（未接入）

`path` + `getClientDeptSubtreeIds()` 已就绪，足以支撑「本部门及下级」范围过滤；`client_role` 的 `dataScope` 字段与业务查询接入属独立立项，本期不做。

### 管理端界面（三处，职责分离）

| 页面 | 职责 |
|------|------|
| `/admin/client-orgs` 客户端组织 | 组织的标准列表页 CRUD（编码 / 名称 / 部门数 / 成员数 / 说明 / 操作）；组织数量少，全量展示不分页 |
| `/admin/client-depts` 客户端部门 | 左栏「组织 → 部门」树（拖拽换序 / 换父 + 节点菜单）+ 右栏节点详情（字段详情与常显的 新建下级 / 编辑 / 删除 / 管理成员）；成员归属在该页「管理成员」抽屉内批量调整 |
| `/admin/users/clients` 客户端用户 | 左栏组织架构树作侧栏筛选（默认「全部」，选中组织看全组织、选中部门可含下级），右栏用户表；归属可由表单逐人设置 |

组织信息只在「客户端组织」页维护（部门页的树节点菜单不提供组织编辑 / 删除），部门结构只在「客户端部门」页维护。

### 权限码

组织与部门的读写、成员归属调整统一归 `client-org:view|create|edit|delete`（管理端权限码，语义已覆盖「查看组织架构与部门成员」）。客户端用户表单里的部门字段属修改用户资料，仍走既有 `client:edit`——**两处入口均可改归属，区别在入口所属域**。

## CSRF 保护

在 `src/start.ts` 中注册 `createCsrfMiddleware`：

```typescript
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});
```

- **仅对 Server Function 请求生效**，页面渲染请求不受影响
- 默认校验 `Origin`、`Referer`、`Sec-Fetch-Site` 头，拒绝跨站请求
- 位于 `requestMiddleware` 数组中，在 `requestIdMiddleware` 与 `localeMiddleware` 之后执行（`start.ts` 注册顺序 `[requestId, locale, csrf]`）

---

## 安全要点汇总

| 层面 | 措施 |
|------|------|
| 密码存储 | bcrypt 哈希（管理端 CRUD 创建/重置用 cost=12，客户端注册用 cost=10，管理员/客户端自助验证码重置 cost=12） |
| Token | HS256 JWT，7 天有效期，httpOnly Cookie |
| Cookie | 管理端/客户端独立 Cookie，避免相互覆盖 |
| CSRF | TanStack Start 内置 CSRF 中间件，仅 ServerFn 生效 |
| 权限 | RBAC + 三级权限匹配，root 自动绕过角色表 |
| 软删除 | 所有用户/角色表使用 `deleted_at`，查询始终过滤 |
| 防并发初始化 | 数据库事务内二次校验 is_root |
| 构建安全 | Vite 配置禁止 `bcryptjs` / `drizzle-orm` 进入客户端 bundle |
| Root 保护 | 数据库唯一索引 + 禁用/删除拦截 |

---

## 关键文件索引

| 文件 | 职责 |
|------|------|
| `src/shared-services/jwt` | JWT 签发/校验与应用级单例壳（惰性） |
| `src/constants/cookie-names.ts` | Cookie 名称常量（`COOKIE_NAMES`，模板中性默认 `admin_token` / `client_token`，项目更名集中修改点） |
| `src/permissions/admin-permissions.ts` | 管理端权限码常量（`ADMIN_PERMISSIONS` / `ADMIN_PERMISSIONS_BY_GROUP` / `hasAdminPermission` 等） |
| `packages/lib/src/match-permission/index.ts` | 权限匹配纯函数（`matchPermission`，`@fsdx/lib/match-permission`） |
| `src/middleware/admin-auth.ts` | `adminAuthGuard` / `adminPermGuard` / `adminPermRouteGuard` 中间件 |
| `src/services/client-org/client-org.server.ts` | 组织 CRUD、编码 / 名称查重、同级排序 |
| `src/services/client-dept/client-dept.server.ts` | 部门服务入口（re-export 汇总）：部门树 CRUD、移动（换父 + 路径重算）、成员数聚合、组织→部门合并树；实现按读 / 写分在 `client-dept.{query,mutation}.server.ts`，类型见 `client-dept.types.server.ts` |
| `src/services/client-dept/client-dept.tree.ts` | 部门树纯函数（路径、层级、子树、全路径），无 DB 依赖 |
| `src/services/client-user/client-user.server.ts` | 用户服务入口（re-export 汇总）：用户 CRUD + 部门归属读写（关联表唯一写者）；实现按读 / 写 / 归属分在 `client-user.{query,mutation,membership}.server.ts`，类型见 `client-user.types.server.ts` |
| `src/middleware/admin-auth.server.ts` | `resolveAdminAuthContext()` 登录校验 + 权限解析 |
| `src/middleware/client-auth.ts` | `clientAuthGuard` / `clientPermGuard` / `clientPermRouteGuard` 中间件 |
| `src/services/admin-auth/admin-auth.server.ts` | 管理员登录、当前管理员查询 |
| `src/services/client-auth/client-auth.server.ts` | 客户端登录、注册、当前用户查询（含缓存） |
| `src/client/sfns/client-auth.functions.ts` | 客户端认证 Server Function 包装器 |
| `src/services/init/init.server.ts` | 系统初始化（checkInitStatus / initSystem） |
| `src/services/admin-user/admin-user.server.ts` | 管理员 CRUD（含 root 禁用/删除拦截） |
| `src/services/client-user/client-user.server.ts` | 客户端用户 CRUD |
| `src/services/admin-role/admin-role.server.ts` | 管理端角色 CRUD |
| `src/services/client-role/client-role.server.ts` | 客户端角色 CRUD |
| `src/db/schema/admin-user.ts` | admin_user 表（含部分唯一索引） |
| `src/db/schema/client-user.ts` | client_user 表 |
| `src/db/schema/admin-role.ts` | admin_role 表（permissions JSONB） |
| `src/db/schema/client-role.ts` | client_role 表 |
| `src/client/routes/admin/_admin.tsx` | 管理端布局：beforeLoad 鉴权 |
| `src/client/routes/admin/login/index.tsx` | 管理端登录页 |
| `src/client/routes/admin/init/index.tsx` | 系统初始化页 |
| `src/client/components/site/ClientAuthProvider.tsx` | 客户端认证 Context |
| `src/start.ts` | CSRF 中间件注册 |
