# peaks-solo — Triage Decision Table

> 关键词 → leaf skill 快速映射。peaks-solo 在 §3 triage 决策流里先扫本表做"启发式预判",再用 `peaks skill search --query "<NL>"` 做精确匹配。
> 匹配规则:case-insensitive substring(命中即行;同 NL 多行命中 → AskUserQuestion 多选,至多 4 个选项)。

| keyword | → | leaf skill |
|---|---|---|
| code / 代码 / 改 bug / 写功能 / 全流程 / 端到端 / PR / 改 src | → | /peaks-code |
| 小而清晰的改动 / "直接改,别走全流程" / 一个文件的 bug | → | /peaks-race-code |
| 产品想法 / 需求分析 / 需求梳理 / PRD 之前 / 多个需求 / 需求文档 | → | /peaks-idea |
| 单个需求值不值得做 / 怎么做 / 一句话需求 | → | /peaks-race-idea |
| 设计治理 / UI 治理 / 设计系统 / 页面风格不一致 / 设计 UI / 从零设计界面 / 还原原型 / 原型转代码 / 按设计稿实现 | → | /peaks-design |
| 单个页面 / 组件改 UI / 这个页面看着不对 / 调间距 / 还原这个页面 / 按原型改这个页面 | → | /peaks-race-design |
| 方法论 / 业务模型 / 评测 / 90 分 / 设计打分 / Builder 怎么选 / 选方法论 | → | /peaks-methodology |
| 部署 / 上线 / SRE / 可观测 / 告警 / 回滚 / 事故 / SLO / 成本 / 生产稳定性 | → | /peaks-ops |
| PMF / 定价 / 售卖 / GTM / ICP / 客户 / 渠道 / 单位经济 / 商业模型 / 留存 | → | /peaks-sell |
| 文档 / article / blog / 内容 / 写稿 / 内容工作流 / 公众号 / 长文 | → | /peaks-content |
| 健康 / health / 体检 / audit / 报告 / doctor report / 项目诊断 | → | /peaks-doctor |
| issue / 修 issue / sweep / 批量修 / open issue 处理 | → | /peaks-issue-fix-orchestrator |
| SOP / 流程 / 工作流 / 审批 / 门禁 / 标准操作 | → | /peaks-sop |
| 沉淀 skill / 导出 / 导入 / 克隆 / 改改这个 skill / 技能包 | → | /peaks-maker |
| 目标审计 / 6 维审计 / 先审目标再开工 | → | /peaks-audit |
| 性能 / perf / 慢 / 优化 / latency / 响应时间 | → | /peaks-perf-audit (or 自规划) |
| 安全 / security / 漏洞 / vulnerability / OWASP | → | /peaks-security-audit (or 自规划) |
| 状态 / status / 进度 / 现在到哪 / 当前在哪一步 | → | /peaks-status |
| 跑测试 / test / vitest / 测试覆盖 | → | /peaks-test |
| 恢复 / resume / 继续 / 接上次 | → | /peaks-resume |
| IDE 配置 / hooks / 状态栏 / 换 IDE | → | /peaks-ide |
| 不知道 / 随便 / 帮我 / 你帮我决定 / 我想做点东西 | → | peaks-solo triage (this skill) |
| 24h / 通宵 / 通宵跑 / 夜跑 / 夜机 / 不计成本 / 不停机 | → | 不决定路由;session 状态见 SKILL.md §5.3 |
| 切片 / slice / 拆解任务 / 大任务拆小 | → | /peaks-slice-decompose |
| 最终审查 / final review / 验收 / 4-dim evidence | → | /peaks-final-review |
| 研究 / research / 信息查询 / GitHub trending / top 10 / 调查 | → | (no leaf) → 自规划(deep-search / WebSearch) |
| 一次性小事 / 单次性 / 跑个命令 / 查个东西 | → | peaks-solo 自规划兜底 |

## 使用说明

1. **先语义判断,再用表,search 只做交叉验证。** 表是 LLM 语义路由的落点;`peaks skill search` 用 1–3 个短关键词(不是整句)做验证。两者不一致或 search 为空时,**以 LLM 语义判断为准**并说明原因——v1 的 search 是整串 substring,整句 NL、中文和 `visibility: internal` 的 skill 都会漏。
2. **多行命中 → AskUserQuestion 多选,**模板见 SKILL.md §3.1。**每问至多 4 个选项**(3 个候选 + "都不对"),候选更多时取命中强度前 3。
3. **"都不对" → 自规划兜底。** 走 SKILL.md §4。
4. **空表条目:** "研究 / 信息查询 / GitHub trending / top 10" 等一次性信息查询,**当前 skill 池没有专属 leaf**,peaks-solo 直接走自规划(deep-search / WebSearch)。
5. **本表是 opportunistic 表,**不是 exhaustive 表;dogfood 中发现新关键词就补一行,并在同一轮把 SKILL.md §3.3 的 5 行摘要同步。
6. **24h keyword row (rid-020b, updated 2026-12-03):** 24h 是 session 级状态,不是 leaf 的参数,也不改变路由。`24h` / `通宵` 一类词只说明"想连续跑";路由仍按任务本身。状态处理见 SKILL.md §5.3:未激活时**不在分诊层问**,交给 leaf 在自己的入口决定;已激活且 driver 是别人时,转交前由 LLM 运行 `peaks session 24h-mode claim --skill <目标 skill> --take-over`。**不要要求用户加 flag,也不要问用户"要不要加 24h 参数"。**
7. **24h special cases:** `24h dispatcher` / `24h triage` → peaks-solo(自己);`24h 内容` / `24h 公众号` / `24h 博客` → /peaks-content;`24h 体检` / `24h doctor` → /peaks-doctor。路由与平时完全一样,唯一区别是若 24h 已激活,转交前做一次 claim 移交。
8. **飞书链接不是一条跑道。** 用户贴 `larksuite.com` / 飞书文档链接时,按内容性质路由(需求 → idea 跑道,文章 → content 跑道,PRD → peaks-prd),由该跑道通过 `peaks-feishu` 能力读取;peaks-solo 自己不做抓取,读不到时按该跑道的回退规则说明原因。
9. **internal skill 也在这张表里。** `peaks-doctor` 与 `peaks-ide` 的 `visibility` 是 `internal`,不在 `peaks skill search` 的默认池中;表仍路由它们,因为分诊看的是"这件事该由谁做",不是"search 能否搜到"。
