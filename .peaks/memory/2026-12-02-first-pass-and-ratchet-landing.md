<!-- peaks-memory:start -->
---
title: 2026-12-02 first-pass 与纵向棘轮两片落地
kind: lesson
date: 2026-12-02
session: 2026-12-02-session-d39beb
commits: [1b823510, f20eb620]
---

# first-pass 与纵向棘轮两片落地

## 一句话

快环（role first-pass 投影）与慢环（纵向 benchmark + measured-score 棘轮守卫）
已落地。没有 replay：before/after 是两个窗口按同一采样规则的对比，holdout 是
每个窗口最后 20% 的漂移检查；policy 目标拒绝自报分数，记录从事件流重推导。

## 交付

- `1b823510`：双 emitter 的 `prereqEvaluated` 标记；`peaks observability
  first-pass --json`；runtime artifact 在 `.peaks/_runtime/<sid>/observability/
  first-pass/`；`rd:qa-handoff` 与 `checkpoint done` 的 best-effort 触发。
- `f20eb620`：`benchmark freeze|measure`（80/20 时间切分、tracked baseline、
  runtime record + hash）；`evolution propose` measured 模式（policy 拒绝自报、
  校验 id/phase/hash/spec、从 stream 重推导）；`evolution evaluate
  --holdout-measurement`（记录在案、hash 校验、回退强制 revert，重评不带 flag
  也不能清除）。

## 流程陷阱

- RD request 必须有 `## Status` + `- state:` 行；缺失时 transition 报
  `STATE_ORDER_UNREADABLE`，不会猜。
- 提交前的 `verify-pipeline` 把过期的 backCompat 当硬失败；`peaks design check
  --gate` 产出 `not-applicable`，`mut/mut-report.json` 需要在
  `.peaks/lint/backcompat-expired-acceptance.json` 有一条按 path 的接受记录。
- 修复后必须 `git add` 再复审：Karpathy reviewer 读的是 `git diff --cached`，
  worktree 里的修复不会进复审；cycle 2 因此先 fail 后 pass。
- QA 的合法终态是 `verdict-issued`，没有 `qa:handed-off`。
- 新增的证据测试要写进 RD request 的 changedPath，否则 scope 扫描会报
  unclassified（tests/unit/evolution 白名单通常兜住，但声明更稳）。

## 未做 / 下一提案

首个 policy 目标是 rd 阶段的 dispatch prompt + context slice；本两片只交付测量
与棘轮守卫，policy 本身未改。剩余 LOW：legacy 错误优先级、after 窗口的自由选择、
测量记录会随窗口后续事件变旧、runtime 测量写非原子。
<!-- peaks-memory:end -->
