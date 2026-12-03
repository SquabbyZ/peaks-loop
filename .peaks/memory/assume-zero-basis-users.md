---
name: assume-zero-basis-users
description: 默认 peaks-loop 用户初级/0 基础 — 所有 user-facing 面降低学习成本；CLI 由 LLM 代跑，人只做选择
metadata:
  type: project
---

# 默认用户是 0 基础（项目级）

2026-12-03 用户明确：**使用 peaks-loop 的人默认当作很初级或 0 基础**。降低学习成本和
理解难度。这也是 Human-NL-Choice-Only 宗旨的由来：人只做选择，不碰 peaks CLI。

## How to apply

- 对用户的消息里不出现“请你运行 <命令>”、路径、JSON、manifest；由 LLM 代跑并汇报结果。
- 选择用 `AskUserQuestion`，日常语言；必须出现术语时先用一句话解释。
- 汇报格式：“发生了什么 + 你现在可以做的选择”，而不是“你可以运行 X”。
- 门禁、错误信息、CLI 文案、SKILL.md 同理：不要求用户敲命令或手填字段。
- 任何“等数据/等时间再跑”的任务，由 LLM 在条件满足时执行；用户只需要说“可以了”。
- **术语映射而不是术语要求**：用户用大白话描述诉求，LLM 在内部映射到本系统的精确术语
  （slice / bee / benchmark key …），再用**一句话把术语教回去**。好处有两层：人不必
  先学会行话才能开口，同时这套术语会在对话里被自然学会。

## 传播（2026-12-03）

这段原则已作为一段固定文字写进 `.peaks` 外的共享 `peaks:loop-hygiene` block
（27 个 `skills/**/SKILL.md` 逐字节相同，由 `tests/unit/skills/loop-hygiene-block.test.ts`
守护：“Edit one, edit all 27”）。下游项目装到的每个 skill 都带这句话。

## 相关

- [[human-nl-choice-only-tenet]]
- [[two-forms-only-rule]]
