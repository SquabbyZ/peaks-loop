---
name: peaks-loop-pitch-facts-sources
description: peaks-loop 对外提报数字的可复算来源与两个已知坑（4.2.0 口径）
metadata:
  type: project
  node_type: memory
  originSessionId: 14196a19-af20-498a-9f63-b08229fb457f
  modified: 2026-11-06T03:11:08.883Z
---

2026-11-06 做 4.2.0 提报文案时核对过的事实口径：125 个顶层命令（`peaks --help` 实测）、25 个 SKILL.md（16 入口 + 9 内部角色）、1,363 源文件 / 99 服务域、772 测试文件 ≈7,500 用例（静态 grep 计数）、599 条记忆（364 hot + 235 warm）、131 个发布版本 / 2,632 次提交。物理拒绝 = `gate enforce` 写 `permissionDecision:"deny"` + 退出码 2（`gate-commands-enforce.ts`、`hooks/output.ts`、`ide/hook-protocol.ts`）。

两个坑：① `.peaks/docs/capability-overview.md` 是 v4.1.12 旧快照（技能数/测试规模/包数/记忆数都已过时，实际 workspace 包 5 个），引用前必须重算；② 本地 `peaks doctor` 91 passed / 1 failed 是 memory index 陈旧（`peaks memory reindex --apply` 可修），非产品缺陷；本地无 node_modules，测试用例数只能静态计数。

**Why:** 这些数字会反复出现在对外文案里，引用旧文档会报错。

**How to apply:** 每次出文案前用附录 A 的复算命令重跑一遍关键数字。相关：[[promo-copy-must-be-terse]]
