# Database Design Standards

Source: Peaks curated baseline; everything-claude-code reference: https://github.com/affaan-m/everything-claude-code
Scope: project-local standards for peaks-rd, peaks-qa, and peaks-code workflow preflight.
> 适用于本项目的所有持久化。关键词：MUST / MUST NOT / SHOULD。违规即缺陷。
> 第一版只要求 SQLite；其他方言保留可插拔接口，不实现半支持。

## 0. 原则

- Schema 即代码；迁移是唯一的变更方式。MUST NOT 在生产库上手写 DDL。
- 所有 SQL MUST 参数化；MUST NOT 拼接用户输入，MUST NOT 动态表名/列名（白名单映射除外）。
- 默认拒绝：列 MUST NOT NULL 除非有书面理由；外键 MUST 开启；删除 MUST 有显式策略。

## 1. 连接与 PRAGMA

- 连接建立时 MUST 逐条执行 `foreign_keys=ON`、`journal_mode=WAL`、`synchronous=NORMAL`、
  `busy_timeout`、`trusted_schema=OFF`，并断言生效；MUST NOT 依赖默认值。
- 写事务 MUST `BEGIN IMMEDIATE`；`SQLITE_BUSY` MUST 有限指数退避重试，MUST NOT 无限重试。

## 2. 命名

- 表名 MUST `snake_case` 且复数；外键列 MUST `<table>_id`。
- 索引 MUST `idx_<table>_<cols>`；唯一 MUST `uq_<table>_<cols>`；检查 MUST `ck_<table>_<rule>`。
- MUST NOT 使用 SQL 保留字；MUST NOT 大小写混写。

## 3. 类型与精度

- 主键 MUST 为 `INTEGER PRIMARY KEY` 或 TEXT ULID；MUST NOT 用可变自然键做 PK。
- 时间 MUST 为 INTEGER（UTC epoch ms）；金额 MUST 为 INTEGER 最小货币单位；计数 MUST 为 INTEGER。
- 布尔 MUST 为 INTEGER + `CHECK (x IN (0,1))`；枚举 MUST 为 TEXT + `CHECK (x IN (...))`。
- JSON MUST 为 TEXT + `CHECK (json_valid(x))` + `schema_version`；MUST NOT 存无版本 JSON。
- 每个业务表 MUST 有 `created_at`、`updated_at`；文本 MUST 有长度上限。

## 4. 约束

- 主键 MUST 存在；外键 MUST 声明，`ON DELETE` MUST 显式（默认 RESTRICT，拥有关系才 CASCADE）。
- 自然键 MUST 有唯一约束；状态机字段 MUST 有 CHECK 枚举；数值 MUST 有范围 CHECK。
- MUST NOT 依赖应用层保证唯一/外键；MUST NOT 允许孤儿行。

## 5. 索引

- 每个外键 MUST 建索引；高频 WHERE/ORDER BY/JOIN 路径 MUST 有索引。
- 复合索引 MUST 等值列在前、范围列在后；软删除 MUST 用部分索引。
- 列表分页 MUST 走 `(created_at, id)` 复合索引；MUST NOT 深 offset；MUST NOT 建冗余索引。

## 6. 迁移

- 文件 MUST `NNN_description.up.sql` + `NNN_description.down.sql`；一个逻辑变更一个迁移。
- 迁移 MUST 在事务中执行且幂等；`schema_migrations` MUST 记录版本、文件名、校验和、应用时间。
- 校验和不匹配 MUST 拒绝启动；空库 MUST 能从头应用全部迁移并得到同一 schema。
- 迁移前 MUST 备份并跑完整性检查；破坏性删除 MUST 单独一个发布。

## 7. 并发与事务

- 单写者：MUST NOT 开多个写连接；读可并发（WAL）。事务 MUST 短小，MUST NOT 在事务中做网络 I/O。
- 批量写入 MUST 单事务 + 预编译语句；账本类 MUST 追加写，MUST NOT 就地改历史金额。

## 8. 安全与保留

- DB 文件与目录 MUST 0600；MUST NOT 放进仓库；MUST NOT `ATTACH` 用户可控路径。
- 密钥 MUST NOT 以明文入 DB；DB 只存 key alias 与 masked hint。
- 样本/原始响应 MUST 不可变；报告 MUST 版本化；保留期与清理策略 MUST 明确且走受控任务。

## 9. 可执行校验规则 ID

| 规则 ID | 检查内容 |
|---|---|
| DB001 | 表名 snake_case 复数 |
| DB002 | 外键列名 `<table>_id` |
| DB003 | 索引/唯一/检查约束命名前缀 |
| DB004 | 主键 |
| DB005 | 外键声明 |
| DB006 | 外键索引 |
| DB007 | `ON DELETE` 显式 |
| DB008 | NOT NULL 理由 |
| DB009 | CHECK 枚举/范围 |
| DB010 | 金额必须 INTEGER |
| DB011 | 时间必须 UTC epoch ms INTEGER |
| DB012 | 布尔 INTEGER + CHECK |
| DB013 | JSON 列 `json_valid` + `schema_version` |
| DB014 | `created_at` / `updated_at` |
| DB015 | 文本长度上限 |
| DB016 | 迁移成对 up/down |
| DB017 | 迁移幂等 |
| DB018 | `schema_migrations` 校验和 |
| DB019 | 连接 PRAGMA |
| DB020 | down 迁移可回滚 |
| DB021 | 空库可应用全部 up |
| DB022 | 软删除部分索引 |
| DB023 | 账本 append-only |
| DB024 | 仓库内不得存放数据库文件 |

