<!-- peaks-memory:start -->
---
title: 2026-12-03 benchmark population 与首个 rd policy 落地
kind: lesson
date: 2026-12-03
session: 2026-12-02-session-d39beb
commits: [e531fbe3, 4b399fd9]
---

# benchmark population 与首个 rd policy

## 一句话

benchmark 的统计人口改为“检查型键”（纯 move 键记 `notApplicable`，不进分母），
冻结基线 `rd-first-pass-full`（175 键，score 8.79，holdout 9.43，rd 69.4%）；
第一个 policy 在 rd dispatch 注入“指向生成契约 + 测量反馈”的 block。

## 关键事实

- population 修正 `e531fbe3`：`isCheckBearing` = 布尔 `prereqOk` 或非 false 的
  `prereqEvaluated`；纯 move 键只计数，不参与 threshold 与 share。
- policy `4b399fd9`：`.peaks/policy/rd-dispatch.md` 是版本化策略文件，sha256 即
  policyVersion；block 仅 rd、fail-soft、≤2KB（含反馈后缀）、数值校验、
  确定性选择（最大文件名，非 mtime/localeCompare）；record 可选
  `rdPolicyVersion`/`rdPolicyBlockHash`。
- policy 文件不得复述 artifact contract：dispatch 已注入生成版
  `## Artifact contract`，静态副本会与之冲突（第一版被审查打回）。

## 流程陷阱

- BDD 测试契约：每个 `it()` 体必须以连续的 `// given:` / `// when:` / `// then:`
  开头；首个 policy 的两个测试文件因此被 ratchet 判红。
- 新增 src 文件必须跑 `node .husky/peaks-gate-baseline.mjs`；否则
  `file-size-cap` / `scope-shadow-coverage` / `silent-warning-scope-leg` 三处
  tree-invariant 测试红，QA 会 return-to-rd。
- `peaks scan diff-vs-scope` 不展开 brace 模式；in-scope 列表必须一条路径一个
  bullet，否则全部 unclassified。
- RD request 必须有 `## Status` + `- state:`；缺失会报 `STATE_ORDER_UNREADABLE`。
- QA 的合法终态是 `verdict-issued`；没有 `qa:handed-off`。

## 未完成

after 窗口从 policy 提交 `4b399fd9`（`2026-12-02T16:51:23Z`）起积累；达到
≥30 个检查型键后运行 `benchmark measure --phase after` → `evolution propose`
→ `evaluate`，最后人只做一次 keep/revert。此前不会伪造前后对比。
<!-- peaks-memory:end -->
