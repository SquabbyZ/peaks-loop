# 未被流程引用的 CLI 命令清单（135）

> 测量日期：2026-12-29（v5.2.1）
> 复算：`node scripts/audit-capability-usage.mjs`（只读，退出码恒 0）→ `registered 386 / referenced 251 / unreferenced 135`，`matcher: OK`
> 配套：`docs/capability-triage.md`（分类与处置口径）、`.peaks/docs/system-baseline.md`（基线数字）

这份清单是 `docs/capability-triage.md` 的完整底表：审计报告的 135 个未被任何
`skills/`、`scripts/`、`.husky/` 面引用的已注册命令，按功能域分组。作用说明取自源码
注册处 `.description()` 原文（`src/cli/commands/**`）；注册位置是 `src/cli/` 下的相对路径。

「未引用」不等于死命令：`settle`、`reinject`、`outer-cache` 由 hook 在源码里调用；
`post-edit` 是 Claude Code `PostToolUse` 钩子的处理命令（由 `.claude/settings.json` 的钩子条目调用）；
`migrate*`、`repair-*` 之类是手工运维动词。分类口径见 `docs/capability-triage.md`。

本文件位于 `.peaks/docs/`（不在审计语料 `skills/`、`scripts/`、`.husky/` 内），写入它不会改变上面的数字。

## 一、编排 / 规划 / 治理（39）

| 命令 | 作用 | 注册位置 |
|---|---|---|
| `autonomous` | 自主工作流交接规划（dry-run） | `workflow-planning-commands.ts` |
| `autonomous-resume` | 管理自主工作流续跑产物 | `workflow-planning-commands.ts` |
| `autonomous-swarm` | 自主 RD 并行拆解 dry-run 规划 | `autonomous-swarm-commands.ts` |
| `swarm` | RD 并行拆解 dry-run 图 | `workflow-swarm-commands.ts` |
| `swarm-plan` | RD 并行拆解 dry-run 图（别名） | `workflow-swarm-commands.ts` |
| `tech` | 技术 dry-run 门规划与查看 | `workflow-planning-commands.ts` |
| `tech-plan` | 技术 dry-run 图生成 | `workflow-planning-commands.ts` |
| `tech-status` | 技术 dry-run 门状态 | `workflow-planning-commands.ts` |
| `refactor` | 重构 dry-run 规划（不改代码） | `workflow-planning-commands.ts` |
| `classify` | 5 级任务分类 + 审计日志 | `governance-classify-contract-commands.ts` |
| `complexity-estimate` | 复杂度等级估算（trivial/simple/…） | `complexity-commands.ts` |
| `slice-integrate` | 校验多个已完成 slice 契约能否干净整合 | `slice-integrate-commands.ts` |
| `wave-plan` | 文件冲突感知的波次排程 | `wave-plan-commands.ts` |
| `batch` | race 跑道批量并行诊断 | `batch-commands.ts` |
| `diagnose` | 对批次逐项做只读诊断 | `batch-commands.ts` |
| `fork` | fork 项目上游标签同步管理 | `fork-commands.ts` |
| `sync-plan` | 为给定上游标签生成同步计划 | `fork-commands.ts` |
| `sync-verify` | 标记同步验证成功/失败 | `fork-commands-sync-verify.ts` |
| `upstream-check` | 推荐可同步的稳定上游标签 | `fork-commands.ts` |
| `polyrepo` | 多仓库（子仓库各有 `.peaks/`）工作流 | `polyrepo-commands.ts` |
| `changeset` | changeset 硬门校验 | `changeset-commands.ts` |
| `user-touchpoints` | 列出所有必须用户审阅的 gate | `user-touchpoint-commands.ts` |
| `commit-boundary-actions` | 列出 5 个提交边界硬底线动作 | `user-touchpoint-commands.ts` |
| `gate-classify` | 按决策类型给单个 gate 分类 | `user-touchpoint-commands.ts` |
| `smoke` | 轻量回归关键路径管理（5–10 分钟） | `smoke-commands.ts` |
| `add-path` | 添加一条关键路径 | `smoke-commands-add-path.ts` |
| `define` | 定义项目关键路径（5–10 条） | `smoke-commands-define.ts` |
| `run-and-repair` | 等同 `smoke run --record`，失败时提示需修复 | `smoke-commands-run.ts` |
| `must-check` | 按改动文件返回必须检查清单 | `impact-commands.ts` |
| `spill-demo` | 24h 模式 spill/hydrate 往返演示 | `spill-demo-command.ts` |
| `ask` | 把自由提问路由给 peaks-solo 分诊 | `_super.ts` |
| `cancel` | 取消本会话在途派发记录并清理 | `cancel-commands.ts` |
| `ack` | 确认收到 envelope 的工作流节点 | `workflow-node-commands.ts` |
| `mark-lost` | 把工作流节点标记为丢失 | `workflow-node-commands.ts` |
| `skip` | 跳过工作流门 | `workflow-gate-commands.ts` |
| `pilot-gate` | race 试点门禁记录 | `race-pilot-gate-record-command.ts` |
| `pilot-status` | race 试点状态 | `race-commands.ts` |
| `legacy-detect` | 扫描目录中的遗留气味（TODO/FIXME/HACK 等） | `legacy-commands.ts` |
| `recommend` | 生成工作流 dry-run 推荐计划（compact 下另有同名子命令） | `workflow-swarm-commands.ts` |

## 二、会话 / 上下文 / 压缩 / 运行环境（20）

| 命令 | 作用 | 注册位置 |
|---|---|---|
| `compact` | 战略压缩原语父命令 | `compact-command.ts` |
| `dry-run` | 压缩复合预览（suggest + recommend + survival） | `compact-dry-run-command.ts` |
| `force` | 写 pre-compact 检查点 | `compact-force-command.ts` |
| `history` | 读本会话 compact-history 摘要 | `compact-history-command.ts` |
| `settle` | PostCompact hook 结算（hook 在调，审计看不见） | `compact-settle-command.ts` |
| `suggest` | 双信号压缩建议（上下文大小 + 工具调用数） | `compact-read-commands.ts` |
| `survival` | “压缩后什么会保留”静态表 | `compact-read-commands.ts` |
| `reinject` | 压缩后工程状态卡片（hook 在调） | `reinject-command.ts` |
| `outer-cache` | 外层会话缓存读写（hook 在调） | `outer-cache-commands.ts` |
| `layer` | 取上下文层 L0–L3 | `context-layer-command.ts` |
| `primer` | SessionStart 轻量预热（轮转 + presence 清理） | `primer-command.ts` |
| `mode` | 模式只读自省 | `code-mode-status-command.ts` |
| `lease` | presence 租约 housekeeping | `core/skill-presence-housekeeping-commands.ts` |
| `detect-marker-loss` | 检测活跃技能下是否丢了状态头 | `core/skill-heartbeat-commands.ts` |
| `profile` | 运行时 profile 管理 | `core/profile-command.ts` |
| `proxy` | 代理设置 | `core/proxy-command.ts` |
| `adapter` | vendor adapter 注册表 | `adapter-commands-s2a.ts` |
| `harness-window` | 查看 / 回滚自动压缩键 | `compact-harness-window-command.ts` |
| `tail` | 打印今日日志最后 50 行 | `log-commands.ts` |
| `get` | 读配置或单个键 | `config-commands.ts` |

## 三、观测 / 评测 / 基准 / 演化（26）

| 命令 | 作用 | 注册位置 |
|---|---|---|
| `benchmark` | 纵向 first-pass 基准（freeze/measure/after-window） | `observability-commands-benchmark.ts` |
| `measure` | 基准测量 | `observability-commands-benchmark.ts` |
| `after-window` | after 窗口基准 | `observability-commands-benchmark.ts` |
| `first-pass` | 角色 first-pass 确定性投影 | `observability-commands-first-pass.ts` |
| `hotspots` | 热点指标 | `observability-commands-hotspots.ts` |
| `near-miss` | 差一点通过率 | `observability-commands-near-miss.ts` |
| `session-row` | 写逐会话指标行并打印比率 | `observability-commands-session-row.ts` |
| `loop` | L4 Agent Loop 子功能（distill / preflight / detect-pattern / check-consistency） | `loop-commands.ts` |
| `distill` | 从过往会话提炼模式（委托 `peaks memory extract`） | `loop-commands.ts` |
| `eval` | 直接调用原生评测器 | `loop-eval-eval-command.ts` |
| `spec` | 读 / 初始化 rid 的 `spec.yaml` | `loop-eval-parents.ts` |
| `bootstrap` | 写默认 `spec.yaml`（拒绝覆盖） | `loop-eval-spec-commands.ts` |
| `check-monotonic` | 检查相邻 cycle 评测分是否回退 | `loop-eval-monotonic-command.ts` |
| `graph` | 工作流图读取命令 | `loop-eval-workflow-commands.ts` |
| `retrospective` | 读回顾索引 | `retrospective-commands.ts` |
| `artifact` | 审计产物写入 | `audit-commands.ts` |
| `prose-ratio` | 文本占比统计 | `audit-commands.ts` |
| `mark-keep` | 演化裁决：标记保留 | `evolution-verdict-commands.ts` |
| `revert` | 演化裁决：回滚 | `evolution-verdict-commands.ts` |
| `feedback` | 反馈父命令 | `feedback-commands.ts` |
| `check-unpromoted` | 检查未晋升反馈 | `feedback-commands.ts` |
| `dispose` | 结晶事件处置 | `asset-dispose-command.ts` |
| `freeze-update` | 更新冻结基线条目 | `baseline-freeze-commands.ts` |
| `run-guard` | 对冻结基线跑守护契约 | `baseline-guard-command.ts` |
| `rollback` | 回滚基线到历史版本 | `baseline-rollback-commands.ts` |
| `memory-index` | 读记忆索引（hot/warm 分层） | `project-memory-index-command.ts` |

## 四、技能 / 角色 / IDE / 设计 / 工具（17）

| 命令 | 作用 | 注册位置 |
|---|---|---|
| `ide` | IDE 适配层只读自省 | `ide-commands.ts` |
| `model` | IDE adapter model 面（`--current`） | `ide-commands.ts` |
| `role` | 轻量角色注册表（RBAC） | `role-commands.ts` |
| `add` | 注册新角色（`--preset senior-fe` 等） | `role-commands.ts` |
| `layout` | 构建 / 读取 / 重建 ASCII 布局图 | `design-layout-command.ts` |
| `mix` | 逐块替换布局，预检不通过就拒绝 | `design-layout-command.ts` |
| `uninit` | 移除生成的设计契约与治理标准 | `design-commands.ts` |
| `generate-skill` | 扫描 CLI 目录生成 SKILL.md 骨架 | `doc-commands.ts` |
| `changelog-suggest` | 按 git log 生成 changelog 建议 | `doc-commands.ts` |
| `help` | peaks-sc 帮助文本 | `sc-commands.ts` |
| `serve` | 只读 MCP server（stdio） | `mcp-commands.ts` |
| `setup` | 交互式 artifact repository 初始化 | `core/artifacts-command.ts` |
| `capability` | 能力目录查询（复数 `capabilities` 已被引用） | `capability-commands.ts` |
| `map` | 外部能力落地地图 | `capability-commands.ts` |
| `vendor-detect` | 检测本机 vendor CLI（claude / codex / copilot…） | `vendor-detect.ts` |
| `ready` | loop-engineering 就绪检查别名 | `skill-loop-engineering-readiness-commands.ts` |
| `post-edit` | PostToolUse 钩子处理：编辑后用项目自身的格式化与 lint 处理该文件 | `hooks-post-edit-command.ts` |

## 五、QA / 评审 / 发布（13）

| 命令 | 作用 | 注册位置 |
|---|---|---|
| `acquire-ocr-18` | 获取 OCR 1.x reviewer（可见 npx） | `code-review-commands.ts` |
| `detect-ocr-18` | 探测 OCR 1.x 运行环境（5 状态） | `code-review-commands.ts` |
| `archive-screenshots` | 把散落的 Playwright 截图移走归档 | `qa-archive-screenshots-command.ts` |
| `authorize` | 记录人工同意后的首写授权 | `quality-issue-commands.ts` |
| `match` | 场景关键词经 index.md 匹配到文档 | `quality-knowledge-command.ts` |
| `revise` | 给已有用例集打分并补扣分项 | `quality-testcase-generate-command.ts` |
| `check-blocks` | 校验 PRD 正文 4 个必填章节 | `prd-blocks-commands.ts` |
| `canary` | 推进到 canary 发布阶段 | `release-canary-command.ts` |
| `hotfix` | 启动 hotfix 发布（强制回滚 active release） | `release-hotfix-command.ts` |
| `retag` | 重设 request 产物类型 | `request-retag-command.ts` |
| `mark-qa-initiated` | 创建 `qa/.initiated` 标记（幂等） | `request-mark-qa-initiated-command.ts` |
| `rules` | 查看某文件集生效的 lint 规则 | `lint-commands.ts` |
| `detect-eslint` | 只读探测 ESLint 运行环境（5 状态） | `lint-commands.ts` |

## 六、迁移 / 修复 / 运维（20）

| 命令 | 作用 | 注册位置 |
|---|---|---|
| `migrate` | 配置 1.x→2.0 迁移 | `config-commands.ts` |
| `migrate-1-4-1` | 把旧版 per-session 文件搬到规范路径 | `migrate-1-4-1-command.ts` |
| `migrate-skill-name` | 重写 `.peaks/_runtime` 下旧技能名（默认 dry-run） | `session-migrate-skill-name.ts` |
| `migrate-v2-10-to-v2-11` | 给 v2.11 之前 session 加弃用横幅 | `migrate-v2-10-to-v2-11-command.ts` |
| `config-restore` | 从 `.bak` 恢复 codegraph 配置 | `codegraph-config-restore-command.ts` |
| `restore` | 从 `.bak` 恢复单个归档配置字段 | `config-commands.ts` |
| `repair-exclude` | 修复 codegraph exclude 规则并重建索引 | `codegraph-repair-commands.ts` |
| `repair-index` | 从零重建 codegraph 索引 | `codegraph-repair-commands.ts` |
| `reconcile-host` | 只读对账 host 创建的 worktree 与租约库 | `worktree-auth-manage-commands.ts` |
| `lease-status` | 单条租约详情与路径诊断 | `worktree-lease-status-command.ts` |
| `renew` | 延长活跃租约过期时间 | `worktree-lease-renew-command.ts` |
| `revoke` | 撤销当前会话所有未消费授权 | `worktree-auth-manage-commands.ts` |
| `prune` | 删除扫描点名的注释行（先证明只动注释） | `comments-commands.ts` |
| `files` | codegraph 文件列表 | `codegraph-proxy-commands.ts` |
| `query` | codegraph 查询 | `codegraph-proxy-commands.ts` |
| `sub-agent-shutdown` | 子代理关闭登记（forensic hook） | `sub-agent-shutdown-commands.ts` |
| `shutdown` | 登记父进程要清理的本地服务 | `sub-agent-shutdown-commands.ts` |
| `unregister` | 取消登记 | `sub-agent-shutdown-commands.ts` |
| `add-slice` | 给已有 job 追加一个 slice | `job-add-slice-command.ts` |
| `continue` | 继续运行 job | `job-run-commands.ts` |
