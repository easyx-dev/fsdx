# 数据库设计

> 定位：平台机制类 · 人类阅读
> 单一事实来源：`src/db/schema/`（index.ts 汇总全部表定义）
> 引用关系：← 被 architecture-overview 引用、README「文档」索引、AGENTS「数据库」章节链接；→ 引用数据表代码单一事实来源
> 更新触发：数据表 / 列定义 / 约束 / 预置数据变更时

## 表总览

> 完整清单与数量以 `src/db/schema/index.ts` 为准，本文件仅说明分组与设计意图。

按用途分为三组（分组归属为设计意图，表清单与数量以代码为准）：

### 业务表

| 表名 | 主键 | 软删除 | 核心职责 |
|------|------|--------|----------|
| `admin_user` | UUID | `deleted_at` | 管理端用户（含 root），`admin_role_ids`（JSONB 角色数组） |
| `client_user` | UUID | `deleted_at` | 前台注册用户，`client_role_ids`（JSONB 角色数组） |
| `admin_role` | UUID | `deleted_at` | 管理端 RBAC 角色，`permissions` 为 JSONB 字符串数组 |
| `client_role` | UUID | `deleted_at` | 客户端 RBAC 角色，`permissions` 为 JSONB 字符串数组 |
| `message` | UUID | `deleted_at` | 通用消息（站内信），`user_type` + `user_id` 定位接收用户（无外键） |
| `news` | UUID | `deleted_at` | 新闻文章，`content` 为 TipTap JSON |
| `dict` | UUID | `deleted_at` | 字典类型（`name` + `slug`） |
| `dict_item` | UUID | `deleted_at` | 字典条目，`dict_slug` FK → dict.slug，唯一约束 `(dict_slug, value)` |
| `client_org` | UUID | `deleted_at` | 客户端组织（扁平），`code` 未删除行内唯一 |
| `client_dept` | UUID | `deleted_at` | 组织内部门树，自引用 `parent_id` + 物化路径 `path`；`(org_id, code)` 未删除行内唯一 |
| `client_user_dept` | UUID | —（关系行） | 用户与部门关联（多部门 + `is_primary` 主部门），唯一约束 `(user_id, dept_id)` |

### 系统表

| 表名 | 主键 | 软删除 | 核心职责 |
|------|------|--------|----------|
| `file` | UUID | `deleted_at` | 文件元数据，`sha256` 索引支持秒传 |
| `system_config` | UUID | `deleted_at` | 键值配置（`key` 唯一），含 AI / 站点 / 推送运维收件人等设置；邮件与短信凭据在推送渠道表 |
| `ui_translation` | UUID | — | UI 固定文案翻译，唯一约束 `(locale, key)` |
| `content_translation` | UUID | — | 实体字段翻译，唯一约束 `(entity_type, entity_id, field_name, locale)` |
| `captcha_code` | UUID | — | 验证码记录（邮箱/SMS/图形） |

### 推送表

| 表名 | 主键 | 软删除 | 核心职责 |
|------|------|--------|----------|
| `push_channel` | UUID | `deleted_at` | 传输通道（邮件/短信/机器人/HTTP），`code` 未删除行内唯一，凭据在 `secret`，配置在 `config` |
| `push_policy` | UUID | `deleted_at` | 场景 → 渠道阶梯（`stages`：组内并行、组间降级）+ 失败告警与静默窗口 |
| `push_template` | UUID | `deleted_at` | 本地内容模板，`{{变量}}` 占位符，`is_system` 预置可编辑不可删 |
| `push_delivery` | UUID | —（日志性质） | 单条「渠道 × 接收人」投递尝试，`batch_id` 串链路，终态保留 30 天后硬删 |

### 埋点与审计表

| 表名 | 主键 | 软删除 | 核心职责 |
|------|------|--------|----------|
| `track_event` | UUID | — | 埋点原始事件，`name` 为事件名，`properties` 为 JSONB |
| `track_event_meta` | name (varchar) | — | 元事件定义，`is_preset` 标记是否系统预置 |
| `track_property_meta` | key (varchar) | — | 元属性定义，`data_type` 声明值类型 |
| `operation_log` | UUID | — | 操作审计日志（仅用户操作），`operatorType`（camelCase 列）区分 admin/client/system，`request_id` 贯通请求链路，`detail` 为 JSONB |

---

## ER 图

```mermaid
erDiagram
    admin_user {
        uuid id PK
        varchar username UK
        varchar email UK
        varchar password_hash
        varchar avatar
        jsonb admin_role_ids "角色 id 数组，多角色"
        boolean is_root "部分唯一索引"
        varchar status "active/disabled"
        timestamp last_login_at
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }

    admin_role {
        uuid id PK
        varchar name UK
        varchar slug UK
        jsonb permissions "字符串数组，如 ['news:*','admin:view']"
        text description
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }

    client_user {
        uuid id PK
        varchar username UK
        varchar email UK
        varchar password_hash
        varchar avatar
        jsonb client_role_ids "角色 id 数组，多角色"
        varchar status "active/disabled"
        boolean email_verified
        timestamp last_login_at
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }

    client_role {
        uuid id PK
        varchar name UK
        varchar slug UK
        jsonb permissions "字符串数组，客户端权限码"
        text description
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }

    client_org {
        uuid id PK
        varchar code "未删除行内唯一"
        varchar name
        text description
        int sort_order
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }

    client_dept {
        uuid id PK
        uuid org_id FK
        varchar code "(org_id, code) 未删除行内唯一"
        varchar name
        uuid parent_id FK "自引用，NULL 为组织内根级"
        varchar path "物化路径 /祖/…/自身/，支持子树前缀查询"
        int sort_order
        uuid leader_user_id FK "部门负责人"
        text description
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }

    client_user_dept {
        uuid id PK
        uuid user_id FK
        uuid dept_id FK
        boolean is_primary "部分唯一索引：每人最多一个主部门"
        timestamp created_at
        timestamp updated_at
    }

    message {
        uuid id PK
        varchar user_type "admin/client"
        uuid user_id "无外键"
        varchar title
        text content
        varchar type "system/..."
        varchar status "unread/read"
        varchar related_link
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }

    news {
        uuid id PK
        varchar title
        varchar slug UK
        text description
        text content "TipTap JSON"
        text external_url
        uuid cover_image_id FK
        boolean is_published
        timestamp published_at
        boolean is_pinned
        boolean is_recommended
        int sort_order
        uuid created_by_id FK
        uuid updated_by_id FK
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }

    dict {
        uuid id PK
        varchar name
        varchar slug UK
        text description
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }

    dict_item {
        uuid id PK
        varchar dict_slug FK "CASCADE"
        varchar label
        varchar value
        int sort_order
        varchar status "active/disabled"
        varchar extra_type
        text extra
        varchar color
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }

    file {
        uuid id PK
        varchar sha256 "索引"
        varchar original_name
        varchar stored_name
        varchar mime_type
        bigint size
        varchar path
        varchar status "temp/permanent"
        varchar created_by_type
        uuid created_by_id
        timestamp expired_at "临时文件过期时间"
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }

    system_config {
        uuid id PK
        varchar key UK
        text value
        boolean client_visible
        varchar value_type
        varchar group_name "索引"
        text description
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }

    ui_translation {
        uuid id PK
        varchar locale
        varchar key
        text value
        varchar value_type
        timestamp created_at
        timestamp updated_at
    }

    content_translation {
        uuid id PK
        varchar entity_type "索引"
        varchar entity_id "索引"
        varchar field_name
        varchar locale "索引"
        text value
        varchar value_type
        timestamp created_at
        timestamp updated_at
    }

    track_event {
        uuid id PK
        timestamp time "索引"
        uuid user_id "索引"
        varchar session_id "索引"
        varchar name "索引"
        jsonb properties
        timestamp created_at "索引"
    }

    track_event_meta {
        varchar name PK
        varchar label
        varchar category
        text description
        boolean is_preset
        timestamp created_at
        timestamp updated_at
    }

    track_property_meta {
        varchar key PK
        varchar label
        varchar data_type
        text description
        boolean is_preset
        timestamp created_at
        timestamp updated_at
    }

    operation_log {
        uuid id PK
        varchar request_id "请求关联 ID（x-request-id 透传/生成，贯通日志与审计）"
        uuid operatorId "索引"
        varchar operatorName
        varchar operatorType "admin/client/system"
        varchar module "索引"
        varchar action
        varchar targetType
        varchar targetId
        varchar targetName
        jsonb detail
        timestamp createdAt "索引"
    }

    captcha_code {
        uuid id PK
        varchar type "email/sms/image"
        varchar target
        varchar code
        boolean used
        timestamp expired_at
        timestamp created_at
    }


    admin_role ||..o{ admin_user : "admin_role_ids (jsonb 数组，无外键)"
    client_role ||..o{ client_user : "client_role_ids (jsonb 数组，无外键)"
    dict ||--o{ dict_item : "dict_slug FK (CASCADE)"
    file ||--o{ news : "cover_image_id FK"
    admin_user ||--o{ news : "created_by_id / updated_by_id FK"
    client_org ||--o{ client_dept : "org_id FK"
    client_dept ||--o{ client_dept : "parent_id FK (自引用)"
    client_user ||--o{ client_dept : "leader_user_id FK (部门负责人)"
    client_user ||--o{ client_user_dept : "user_id FK"
    client_dept ||--o{ client_user_dept : "dept_id FK"
```

---

## 列命名约定

所有表统一遵循以下规则：

| 用途 | 数据库列名 | JS 属性名 | Drizzle 类型 | 备注 |
|------|-----------|----------|-------------|------|
| 主键 | `id` | `id` | `uuid().defaultRandom()` | 一律 UUID |
| 创建时间 | `created_at` | `createdAt` | `timestamp({ withTimezone: true }).defaultNow()` | 自动设置 |
| 更新时间 | `updated_at` | `updatedAt` | `timestamp({ withTimezone: true }).defaultNow().onUpdateNow()` | 自动更新 |
| 软删除 | `deleted_at` | `deletedAt` | `timestamp({ withTimezone: true })` | 非 NULL 表示已删除 |
| 描述 | `description` | `description` | `text()` | — |
| 排序 | `sort_order` | `sortOrder` | `integer().default(0)` | — |
| 外键 | `xxx_id` | `xxxId` | `uuid().references(() => table.id)` | — |

要点：
- 所有列**必须**显式指定数据库列名（如 `createdAt: timestamp("created_at", { withTimezone: true })`）
- timestamp 列**必须**加 `{ withTimezone: true }`
- 新增/修改 Schema 后运行 `pnpm db:generate` 生成迁移文件，审查 SQL 后执行 `pnpm db:migrate`（禁止 `db:push`），重命名列时选择 `rename column`
- **例外**：`operation_log` 为历史表，多数列未显式指定数据库列名（DB 列名即 JS 属性名的 camelCase，如 `operatorId`），仅 `request_id` 为显式 snake_case 映射；新增该表列时按全库约定显式指定 snake_case 列名

---

## 关键约束

### 唯一约束

| 表 | 约束 | 索引类型 |
|----|------|----------|
| `admin_user` | `is_root = true` 仅一条 | 部分唯一索引 `WHERE is_root = true` |
| `admin_user` | `username`, `email` | 普通唯一 |
| `client_user` | `username`, `email` | 普通唯一 |
| `admin_role` | `slug` | 普通唯一 |
| `client_role` | `slug` | 普通唯一 |
| `news` | `slug` | 普通唯一 |
| `dict` | `slug` | 普通唯一 |
| `dict_item` | `(dict_slug, value)` | 复合唯一 |
| `client_org` | `code`（未删除行内） | 部分唯一索引 `WHERE deleted_at IS NULL` |
| `client_dept` | `(org_id, code)`（未删除行内） | 部分唯一索引 `WHERE deleted_at IS NULL` |
| `client_dept` | 同级 `name` 不重名 | **服务层校验**（根级 `parent_id` 为 NULL，普通唯一索引约束不到 NULL） |
| `client_user_dept` | `(user_id, dept_id)` | 复合唯一 |
| `client_user_dept` | 每个用户最多一个主部门 | 部分唯一索引 `(user_id) WHERE is_primary = true` |
| `system_config` | `key` | 普通唯一 |
| `ui_translation` | `(locale, key)` | 复合唯一 |
| `content_translation` | `(entity_type, entity_id, field_name, locale)` | 复合唯一 |

### 软删除策略

以下表使用 `deleted_at` 软删除：
`admin_user`、`client_user`、`admin_role`、`client_role`、`client_org`、`client_dept`、`message`、`news`、`dict`、`dict_item`、`file`、`system_config`

查询时通过 `notDeleted(col)` 工具函数过滤（`isNull(deleted_at)`）。

以下表不设软删除（写入后不可删除或仅逻辑删除）：
`track_event`、`track_event_meta`、`track_property_meta`、`operation_log`、`captcha_code`、`ui_translation`、`content_translation`、`client_user_dept`

`client_user_dept` 为归属关系行：解除归属即物理删行（软删会与「主部门部分唯一索引」冲突），注销用户时一并清理；删除部门前由服务层校验是否仍有引用。

### 外键关系

| 子表 | 列 | 父表 | CASCADE |
|------|----|------|---------|
| `news` | `cover_image_id` | `file.id` | 否 |
| `news` | `created_by_id` | `admin_user.id` | 否 |
| `news` | `updated_by_id` | `admin_user.id` | 否 |
| `dict_item` | `dict_slug` | `dict.slug` | 仅 UPDATE |

> 用户与角色的关联**无外键**：`admin_user.admin_role_ids` / `client_user.client_role_ids` 为 JSONB 角色 id 数组（多角色，角色被删时数组遗留失效 id，查询时按 id 过滤）。`message` 与 `operation_log` 的接收者/操作者列同样无外键（`userId`、`operatorId`、`user_id` 指向不同类型用户），避免跨表约束。

---

## 预置数据

系统启动时通过 `ensurePreset*` 函数自动初始化以下预置数据：

| 预置类型 | 入口函数 | 数据内容 |
|----------|----------|----------|
| 字典 | `ensurePresetDicts()` | 预置字典类型和条目 |
| 系统配置 | `ensurePresetConfigs()` | 预置配置项（站点/SMTP/AI/短信，数量以代码为准） |
| 元事件 | `ensurePresetEvents()` | 预置元事件（PageView、FormSubmit、Login、Register、Logout），清理被裁剪项 |
| 元属性 | `ensurePresetProperties()` | 预置元属性（含 `$` 系统属性，数量以代码为准），清理被裁剪项 |
| 客户端角色 | `initSystem()` | `client-super-admin`（`**`）与 `normal-user`（空权限） |
| UI 翻译 | `ensurePresetTranslations()` | 英文翻译种子数据 |

预置数据标记 `is_preset = true`，在管理端不可删除。

---

## 关键文件索引

| 文件 | 职责 |
|------|------|
| `src/db/schema/index.ts` | 全部表统一导出（清单以代码为准） |
| `src/db/index.ts` | Drizzle 客户端懒加载实例 |
| `src/db/schema/*.ts` | 各表 Drizzle Schema 定义 |
| `drizzle/` | 迁移 SQL + meta snapshot（`pnpm db:generate` 生成，bootstrap 启动自动执行） |
| `app/.env.example` | 环境变量模板（`DATABASE_URL`） |
| `app/drizzle.config.ts` | Drizzle Kit 配置（dialect、schema 路径） |
