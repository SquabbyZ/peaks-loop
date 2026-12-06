<div align="center">

# peaks-loop

**极致的工程手段，把 AI 编程从一次性对话变成一条有门禁、有证据、可沉淀的工程循环。**

[![npm](https://img.shields.io/npm/v/peaks-loop?style=for-the-badge&logo=npm&logoColor=white&color=cb3837)](https://www.npmjs.com/package/peaks-loop)
[![ci](https://img.shields.io/github/actions/workflow/status/SquabbyZ/peaks-loop/ci.yml?style=for-the-badge&logo=githubactions&logoColor=white&label=ci)](https://github.com/SquabbyZ/peaks-loop/actions/workflows/ci.yml)
[![publish](https://img.shields.io/github/actions/workflow/status/SquabbyZ/peaks-loop/publish.yml?style=for-the-badge&logo=githubactions&logoColor=white&label=publish)](https://github.com/SquabbyZ/peaks-loop/actions/workflows/publish.yml)
[![license](https://img.shields.io/badge/license-MIT-blue?style=for-the-badge)](./LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A524-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://www.npmjs.com/package/peaks-loop)

[English](./README-en.md) · **简体中文**

</div>

<p align="center">
  <img src="https://raw.githubusercontent.com/SquabbyZ/peaks-loop/v5.0.0/assets/readme/hero.svg" width="100%" alt="peaks-loop 工程编排层示意：五阶段交付流水线（审计、PRD、RD、QA、终审）在 QA 门禁停下，要求用 A（保留并补测试）或 B（改指数退避）拍板；证据来自产物、测试和 verdict。"/>
</p>

> **TL;DR** — 把一整套工程纪律装在你现有的 AI 编程工具上。你只说目标或做选择；它按 审计 → 需求 → PRD → 实现 → QA → 终审 逐道门禁执行；不过就停；跑通的流程沉淀成可复用技能。
>
> **给谁** — 已经在用 AI 写代码，但不想把工程纪律交给运气的人。

---

## 用起来是什么样（示意）

```text
你 > 把支付回调的超时问题修掉，顺便看看同类风险。

peaks-loop > 审计 ✓  需求 ✓  PRD ✓  实现 ✓  QA ✗
             门禁停在 QA：重试策略没有证据。
             要 A. 保持当前策略并补测试，还是 B. 改成指数退避？
```

你只回答 A 或 B。命令、JSON、表单都由 LLM 处理。

---

## 它是什么

peaks-loop 是面向 AI 编程工具的**工程编排层**：把一次需求编译成一条可验证的交付流水线，以门禁作为阶段边界。

它把工程纪律变成可执行的基础设施：6 维审计、不可变 handoff、Karpathy 审查、安全 / 性能审计、变异测试、回归矩阵、4 维业务验收、证据沉淀。模型负责写，peaks-loop 负责让写出来的东西**过得了工程这门课**。

它与运行时无关：一套技能定义纪律，适配层负责把它翻译成各工具的原生能力。

---

## 30 秒上手

需要 **Node ≥ 24**。

```bash
npm i -g peaks-loop
```

打开你已经在用的 AI 工具，直接说：

```text
帮我把这个仓库的登录超时修掉，顺便看看有没有同类问题。
```

没有自动接住就点名 `/peaks-solo`。**你不需要运行任何 `peaks` 命令。**

第一次运行会自动绑定 session、装好 statusline，并把产物写进 `.peaks/_runtime/<sessionId>/`。普通目录和空项目也能用。

---

## 一条需求怎么走

```mermaid
flowchart LR
  A["你说目标"] --> B["分诊"]
  B --> C["审计"]
  C --> D["需求 / PRD"]
  D --> E["实现"]
  E --> F["QA"]
  F --> G["4 维终审"]
  G --> H["你验收 / 发布"]
```

每个阶段都有门禁。门禁读产物和测量，不读 LLM 的自评；读不到、跑失败、产物缺失都按错误处理。审计不过不进入需求，PRD 不交接不进入实现，QA 没 verdict 不能发布。

---

## 三条理念

- **人只说或选。** 不敲 CLI、不写 JSON、不填表；影响你资产的决策才问你，技术细节不问。
- **门禁真挡事。** 没有「我觉得可以」，只有「证据满足条件」。
- **一次成功不算能力。** 跑通的流程沉淀成技能 / 战术 / SOP；沉淀要过测量，不是自评。

---

## 技能家族

| 你要做的事 | 技能 |
| --- | --- |
| 端到端代码 | `peaks-code` |
| 不知道走哪条 | `peaks-solo` |
| 小改动快车道 | `peaks-race-code` |
| 产品发现 | `peaks-idea` / `peaks-race-idea` |
| 设计治理 | `peaks-design` / `peaks-race-design` |
| 方法论 / 评测 | `peaks-methodology` |
| 生产运维 / SLO | `peaks-ops` |
| 商业化 / 售卖 | `peaks-sell` |
| 内容生产 | `peaks-content` |
| 项目健康 | `peaks-doctor` |
| 批量修 issue | `peaks-issue-fix-orchestrator` |
| 自定义流程 | `peaks-sop` |
| 沉淀技能 | `peaks-maker` |
| 审计 / 验收 | `peaks-audit` / `peaks-final-review` |

内部角色（`peaks-prd` / `peaks-rd` / `peaks-qa` / `peaks-ui` / `peaks-sc` / `peaks-txt`）由编排器调度，不直接面向用户。完整清单 → [`skills/`](./skills/)。

---

## 24h 模式

同一个循环的状态，不是新技能。人歇 AI 不歇；只在这四类事停下来问你：保留 / 回退、破坏性或对外发布、视觉方向、你明确保留的决定。上下文压缩由系统完成，不会让你敲 `/compact`。

---

## 支持的运行时

Claude Code · Codex · Cursor · Trae（国际版 / 中国版）· Qoder · 通义灵码 · Hermes · OpenClaw · Z Code

hooks / statusline / agents 的支持程度按适配器不同。

---

## 边界

- 不替你做产品判断；需求值不值得做、风险接不接受、版本发不发，仍然是你决定。
- 不保证不出错；门禁降低风险，不消灭风险；证据缺失时它停下，不猜。
- 没有自己的服务器；不托管、不额外上传你的代码。

---

## 文档

- 全部技能 → [`skills/`](./skills/)
- 更新日志 → [`CHANGELOG.md`](./CHANGELOG.md)
- 标准 → [`.peaks/standards/`](./.peaks/standards/)
- 资产真源 → [`.peaks/docs/canonical-store.md`](./.peaks/docs/canonical-store.md)
- 开发命令 / 仓库宪法 → [`AGENTS.md`](./AGENTS.md)
- 问题 / 适配请求 → [GitHub Issues](https://github.com/SquabbyZ/peaks-loop/issues)

---

<div align="center">

MIT License · Made by [SquabbyZ](https://github.com/SquabbyZ) · 中文版 · [English](./README-en.md)

</div>
