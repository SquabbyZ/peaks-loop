# API Design Standards

Source: Peaks curated baseline; everything-claude-code reference: https://github.com/affaan-m/everything-claude-code
Scope: project-local standards for peaks-rd, peaks-qa, and peaks-code workflow preflight.
> 适用于本项目的所有 HTTP 接口。关键词：MUST / MUST NOT / SHOULD。
> 违规即实现缺陷；没有例外，除非用户在请求 artifact 中书面豁免。

## 0. 契约先行（Contract-first）

- OpenAPI 3.0/3.1（或等价的 JSON Schema 集）MUST 是唯一事实来源：先写契约，再写实现。
- 项目语言的类型与模型 MUST 由契约生成；MUST NOT 手写与契约重复的类型。
- CI MUST 校验：契约可解析、每个端点有请求/响应/错误 schema、实现响应通过 schema 校验。
- MUST NOT 存在未写入契约的端点、字段或错误码；`additionalProperties: false` MUST 默认开启。

## 1. 统一响应 envelope

- 成功：`{ "ok": true, "data": {}, "meta": { "traceId": "..." } }`。
- 失败：`{ "ok": false, "error": { "code": "STABLE_CODE", "message": "...", "nextAction": "..." } }`。
- MUST NOT 在失败响应里放 `data`；MUST NOT 在成功响应里放 `error`。
- `code` MUST 是稳定枚举（SCREAMING_SNAKE_CASE）并写入契约；MUST NOT 用自然语言当 code。
- `message` MUST 面向使用者、不含堆栈/SQL/内部路径/密钥/上游原文；`nextAction` MUST 可执行。

## 2. HTTP 状态码语义

- 200 成功有 body；201 创建成功并带 `Location`；204 成功无 body；405 方法不允许。
- 400 语法/参数格式错误；401 缺少或无效凭证；403 明确拒绝；404 资源不存在；409 冲突。
- 413 请求体过大；415 媒体类型不支持；422 语义校验失败；429 限流；500/502/504 服务端失败。
- MUST NOT 对用户输入错误返回 5xx；MUST NOT 对内部错误返回 4xx；429 MUST 带 `Retry-After`。

## 3. 幂等与并发

- 所有非幂等变更 MUST 支持 `Idempotency-Key`；同 key 同体 MUST 返回首次响应，异体 MUST 409。
- 中止/删除类操作 MUST 幂等：重复调用返回同一终态，不报错。
- 更新类 MUST 支持 `If-Match` 或版本号；冲突 MUST 409，MUST NOT 静默覆盖。

## 4. 分页与排序

- 列表 MUST 游标分页；`limit` MUST 有默认值与上限；MUST NOT 允许无限 limit。
- 排序 MUST 稳定（如 `(created_at, id)`）；游标 MUST 不透明；`meta` MUST 含 `nextCursor` 与 `hasMore`。

## 5. 演进与兼容性

- 路径 MUST 带主版本（`/v1/...`）；同一主版本内 MUST 只做兼容变更。
- MUST NOT 在同一主版本内删除/重命名响应字段、改变字段类型、把可选请求字段改成必填。
- 新增字段 MUST 可选并有服务端默认值；新增错误码与枚举值 MUST 有客户端兜底分支。
- 弃用 MUST 返回 `Deprecation` 与 `Sunset` 响应头；破坏性变更 MUST 开新主版本并给出迁移指南。
- 迁移 MUST 采用 expand-contract：先加可空列/表，再双写/回填，最后删旧列；发布 MUST 支持 N-1 回滚。

## 6. 发布清单（N-1 回滚与 expand-contract）

**expand-contract（先加可空列 → 双写/回填 → 再删旧列）**

- [ ] 先加可空列/表，默认值由服务端回填
- [ ] 双写并回填历史数据，抽样校验新旧一致
- [ ] 读路径切到新列/表
- [ ] 停止双写
- [ ] 再删除旧列/表（至少一个发布周期之后）

**N-1 回滚**

- [ ] 每个迁移都有 down，或记录不可逆原因与人工恢复步骤
- [ ] 上一版本进程能读取新 schema（expand 阶段保证）
- [ ] 预发环境完成一次回滚演练
- [ ] 回滚后数据无损，外键与索引恢复

## 7. 数据格式

- 时间 MUST 为 ISO 8601 UTC；MUST NOT 存本地时间字符串。
- 金额 MUST 为整数最小货币单位；MUST NOT 使用浮点。
- ID MUST 为不透明字符串或整数主键，同一主版本内格式不变。

## 8. 可执行校验规则 ID

| 规则 ID | 检查内容 |
|---|---|
| API001 | 统一 envelope 形状：成功/失败互斥 |
| API002 | 状态码语义（含 201 Location、204 无 body） |
| API003 | 错误码稳定枚举并写入契约 |
| API004 | 幂等键与重复请求语义 |
| API005 | 游标分页与 `limit` 上限 |
| API006 | 路径主版本 |
| API007 | `additionalProperties: false` |
| API008 | 端点完整性（operationId/请求/响应/错误 schema） |
| API009 | 429 带 `Retry-After` |
| API010 | 弃用响应头 `Deprecation` / `Sunset` |
| API011 | 响应禁止密钥明文 |
| API012 | 时间 ISO 8601 UTC |
| API013 | 金额整数最小货币单位 |

