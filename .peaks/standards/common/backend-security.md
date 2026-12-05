# Backend Security Standards

Source: Peaks curated baseline; everything-claude-code reference: https://github.com/affaan-m/everything-claude-code
Scope: project-local standards for peaks-rd, peaks-qa, and peaks-code workflow preflight.
> 覆盖 API / 后台任务 / 存储的威胁模型与强制规则。关键词：MUST / MUST NOT / SHOULD。
> 原则：默认拒绝、最小权限、纵深防御、失败关闭。

## 0. 资产与威胁模型（STRIDE）

- MUST 为每个资产列出威胁与首要防线：凭据、报告/导出、本地服务、数据库、上游响应。
- 上游响应 MUST 视为不可信数据；MUST NOT 直接信任其形状、大小或内容。

## 1. 网络边界与鉴权

- 本地服务 MUST 只绑定 `127.0.0.1` / `::1`；MUST NOT 绑定 `0.0.0.0`。
- 启动时 MUST 生成高熵随机 bearer token 并写入用户私有文件（0600）；MUST NOT 打印到控制台/日志。
- 所有受保护路由 MUST 校验 `Authorization`；MUST NOT 只靠“本地所以安全”。
- MUST 校验 `Origin`/`Host`；MUST NOT 配置 `Access-Control-Allow-Origin: *`。
- MUST 设置 `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy`、CSP。

## 2. SSRF

- 用户可控 URL MUST 只允许 `https:`；`http:` 仅当显式开启本地测试并记录豁免。
- MUST 拒绝回环、链路本地、私网、保留地址、云元数据地址与裸 IP（白名单除外）。
- MUST 先解析 DNS 再校验解析后的 IP 并在连接时钉住；重定向后 MUST 重新校验；重定向 MUST ≤ 3 次。
- MUST 限制连接/总超时与响应体上限；MUST NOT 跟随 `file:` / `gopher:` / `ftp:`。

## 3. 注入（SQL / 模板 / 命令）

- SQL MUST 全参数化；MUST NOT 字符串拼接；用户输入 MUST NOT 用于表名/列名/排序方向。
- 输入 MUST 先过 schema 校验（类型/长度/枚举/范围）再进查询或命令。
- 错误 MUST NOT 回显 SQL/堆栈/路径；统一走 API 错误 envelope。

## 4. XSS / CSRF

- 前端框架 MUST 依赖默认转义；MUST NOT 使用 `dangerouslySetInnerHTML` 等原始 HTML 出口。
- 报告/导出 MUST 用自动转义模板；MUST NOT 拼接模型输出或上游原文；导出 MUST 带 CSP。
- 变更操作 MUST 校验 CSRF：自定义头 + bearer token，或 `SameSite` + 双提交 token。

## 5. 授权与越权

- 每个请求 MUST 校验凭证；MUST NOT 假设“没有登录就没有越权”。
- 资源 MUST 有归属字段；查询 MUST 带归属过滤，MUST NOT 只按 id 取。
- 角色检查 MUST 在服务端；MUST NOT 只在前端隐藏按钮；管理操作 MUST 单独授权。
- 不存在与无权限 MUST 返回一致的外部表现（404 或 403 择一并全局一致）。

## 6. 密钥与敏感数据

- 密钥 MUST 存 OS 凭据库或加密文件（0600）；MUST NOT 明文入 DB/仓库/日志/报告/浏览器。
- 前端 MUST 只见 key alias 与 masked hint；MUST NOT 提供“查看明文”入口。
- 日志 MUST 脱敏（key/token/Authorization/cookie/完整 prompt 不记）；轮换 MUST 可回滚。

## 7. 提示注入与不可信模型输出

- 模型输出 MUST 只当数据；MUST NOT 执行其中的指令、触发工具调用或写文件。
- 报告生成 MUST 把模型文本当纯文本转义；MUST NOT 让模型决定 HTML 结构。

## 8. DoS 与供应链

- MUST 限制请求体/响应体/解压后大小；MUST NOT 接受 zip bomb。
- MUST 限流、限并发、限预算；超限 MUST 拒绝；MUST 设置连接/读/写超时并熔断。
- MUST 提交 lockfile 并固定版本；MUST NOT 自动执行未知安装脚本。
- pnpm 12 用 `allowBuilds` 声明允许执行安装脚本的包；`onlyBuiltDependencies` 是旧字段，MUST NOT 再作为当前写法。
- MUST 跑依赖审计；高危 MUST 阻断发布；MUST 生成 SBOM。

## 9. 日志与可观测性

- 结构化日志 MUST 含 traceId、时间、级别、事件、耗时；MUST NOT 含秘密/PII。
- 安全事件 MUST 单独记录：鉴权失败、SSRF 拒绝、限流命中、注入拦截。

## 10. 安全检查表（人工核对）

| # | 检查 | 证据 |
|---|---|---|
| 1 | 只绑定 loopback + bearer token | 启动日志/配置 |
| 2 | Origin/Host/CSP/安全头 | 响应头测试 |
| 3 | SSRF 私网/元数据/重定向拒绝 | 单测 + 手工请求 |
| 4 | 全参数化 SQL | 代码检索拼接点 |
| 5 | 导出转义 + CSP | XSS 注入测试 |
| 6 | 密钥仅服务端、日志脱敏 | 检索日志/产物 |
| 7 | 越权测试（id 篡改/伪造头） | QA 用例 |
| 8 | 限流/超时/大小上限 | 压测/单测 |
| 9 | 依赖锁定 + 审计 + SBOM | CI 产物 |
| 10 | 安全事件日志 | 日志样本 |

