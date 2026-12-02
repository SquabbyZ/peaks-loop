<!-- peaks-memory:start -->
---
title: 2026-12-02 first-pass projection v1 落地
kind: lesson
date: 2026-12-02
session: 2026-12-02-session-d39beb
commits: [1b823510]
---

# first-pass projection v1 落地

## 一句话

`slice-transition` 有两个 emitter：前置检查（`prereqEvaluated: true` +
`prereqOk`）与状态推进（`false`，无 `prereqOk`）。把后者当成失败，会把 rd 的
阻塞量放大约 90 倍。v1 只在前置检查事件上算 role first-pass，其余进显式
`unmeasured`。

## 关键事实

- 可测口径：键 = `(sliceRid, detail.to)`；取第一个 `prereqEvaluated === true`
  的事件；历史事件无标记时退回布尔 `prereqOk`。
- `unmeasured` reason：`prereq-not-evaluated`（只有 move 事件）、
  `session-ended`、`rid-missing`、`unkeyable-event`（无 `detail.to`）、
  `invalid-timestamp`。事件级与键级计数分开，share 只用键级分母。
- 阈值（版本化 spec）：`unmeasuredMaxShare 0.20`、`measuredMinKeys 30`、
  `improvementMinDeltaPp 5`；不达标返回 `insufficient-data`，不打扰人。
- 每轮运行 artifact 写到 `.peaks/_runtime/<sid>/observability/first-pass/`
  （gitignored）。tracked 的冻结基准留到棘轮切片，避免下游 `git add -A`
  提交 session 数据。
- 实测（2026-12-02 提交后）：10 streams / 543 events；measured 214 events /
  170 keys；unmeasured 139；qa 98.02%（101）、rd 72.13%（61）、prd 100%（8）；
  verdict `insufficient-data`。

## 流程陷阱

- QA 角色的合法终态是 `verdict-issued`，没有 `qa:handed-off`；不要尝试
  transition 到不存在的状态。
- 提交前的 `peaks workflow verify-pipeline` 会把过期的 backCompat 当硬失败
  （mut / design check），而 `request transition` 只当 warning。解法：
  `peaks design check --gate` 产出 `not-applicable`，并在
  `.peaks/lint/backcompat-expired-acceptance.json` 为 `mut/mut-report.json`
  写一条带 reason + 未来 `reviewBy` 的接受记录。
- `peaks observability first-pass` 是新命令，全局 PATH 的 `peaks` 二进制
  会报 `COMMAND_NOT_FOUND`；用 `node bin/peaks.js` 验证未提交源码。
- code review 的 HIGH 1 决策：运行产物与 tracked truth 必须分开；前者进
  `_runtime`，后者只在冻结基准时显式写入。
<!-- peaks-memory:end -->
