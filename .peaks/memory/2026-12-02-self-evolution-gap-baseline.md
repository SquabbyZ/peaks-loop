<!-- peaks-memory:start -->
---
title: 自进化差距探查基线（2026-12-02）
kind: investigation
date: 2026-12-02
session: 2026-12-02-session-d39beb
commits: [55b44c91]
---

# 自进化差距探查基线

## 一句话

peaks-loop 的传感器（事件流）与棘轮（`peaks evolution`）都在，缺的是把评测
输出做成 LLM 可直接执行的控制信号；人只在棘轮上做 keep/revert。

## 实测（10 个 session 的 metrics/slices.jsonl）

- 773 条 `slice-transition`，415 个 `(rid, state)` 键。
- 首次通过率：rd 25.7%（241 键）、qa 91.4%（140 键）、prd 50.0%（34 键）。
- 事件类别：`slice-transition` 773、`dispatch` 184、`gate` 127、`checkpoint` 28。
- `state.db` 的 `evolution_evaluation` 表 0 行：棘轮没有被喂过 measured 数据。
- 首次失败归因（owner skill）：peaks-qa 16、peaks-rd 11、peaks-security-audit 11。

## 关键陷阱

- 分母：同一 `(rid, state)` 的重复 transition 不能算返工；`stuck` 桶里混着
  “真的失败 / 会话结束 / 旧 schema 缺字段”，必须先拆开。
- `dispatch` 事件只记 `{requestId, ide, promptBytes}`；`prd`/`ui`/`sc`/`txt`
  不在 `OBSERVABILITY_SUBAGENT_ROLES`，role 标签被 schema 丢弃。
- `session-row` 是手动命令，compliance rate 没有自动读者。
- 报告：`.peaks/docs/self-evolution-gap-and-minimal-loop.md`。

## 最小闭环候选

Owner First-Pass Loop：把 `slice-transition` 投影成 per-owner 的
`firstPassRate / reworkBlocked / blockedArtifacts / unmeasured`，附 A1–A4
动作建议；LLM 读 envelope 直接改，`evolution` 棘轮消费 measured 的
before/after，人工只在 keep/revert 处出现。
<!-- peaks-memory:end -->
