<div align="center">

# peaks-loop

**AI 写的代码，不用再靠“看着像对的”来验收。**

你说目标，它按门禁走完审计、需求、实现、测试和终审；证据不够就停下来问你。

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

> **TL;DR** — 把工程流程装进你已经在用的 AI 编程工具。你只说目标或做选择；它按 审计 → 需求 → PRD → 实现 → QA → 终审 逐道门禁执行，证据不够就停；跑通的流程沉淀成可复用的技能。
>
> **给谁** — 已经在用 AI 写代码、自己要对结果负责的个人开发者。
>
> 本地运行，没有自己的服务器，不额外上传你的代码。

---

## 用起来是什么样（示意）

用 AI 写代码，最累的常常不是让它写：

- 它说“修好了”，你 review 才发现测试没跑，或者顺手动了别的模块；
- 上周刚提醒过的坑，这周又踩了一遍；
- 想让它按流程来，每次都得重新嘱咐一遍，聊久了还会忘。

用了 peaks-loop 之后，一次改动会变成这样：

```text
你 > 把支付回调的超时问题修掉，顺便看看同类风险。

peaks-loop > 审计 ✓  需求 ✓  PRD ✓  实现 ✓  QA ✗
             门禁停在 QA：重试策略没有证据。
             要 A. 保持当前策略并补测试，还是 B. 改成指数退避？
```

你只回答 A 或 B。命令、JSON、表单都由 LLM 处理。

最后拿到的不是一句“改好了”，而是一份过关记录：改了哪里、跑过哪些检查、哪些证据还不够、为什么停在这一步。

---

## 它是什么

peaks-loop 是装在现有 AI 编程工具上的一层工程流程。它把一次需求拆成几道带门禁的阶段：模型负责写，门禁负责读真实产物和测量结果；读不到、跑失败、产物缺失都按错误处理，不采信模型的自评。

它和具体工具无关：同一套技能定义纪律，适配层把它接到各工具的原生能力上。

<details>
<summary>具体会做哪些检查（点开看）</summary>

6 维审计、不可变 handoff、Karpathy 审查、安全 / 性能审计、变异测试、回归矩阵、4 维业务验收、证据沉淀。

</details>

---

## 30 秒上手

1. 需要 **Node ≥ 24**，装一次：

   ```bash
   node -v   # 需要 v24 或更高
   npm i -g peaks-loop
   ```

   如果版本低于 24，先升级 Node（项目用到了它内置的 `node:sqlite`）。

2. 打开你已经在用的 AI 工具，新建会话，直接说一句日常话：

   ```text
   帮我把这个仓库的登录超时修掉，顺便看看有没有同类问题。
   ```

   没有自动接住的话，输入 `/peaks-compose` 把这句话再发一次——它会先读懂你要做什么，再把事情交给对应的流程，其他名字不用记。

3. 跑到需要你拍板的地方，回选项或一句话就行。**你不需要运行任何 `peaks` 命令。**

怎么知道接住了：它开始走第一道流程，或者先问你一个选择题（比如“这件事最后要的结果更接近哪一种？”）；在支持状态栏的工具里，状态栏会显示 `Peaks ● <流程名> → peaks-loop`。第一次走通会以三种结果之一结束：完成一次小改动或问题处理；流程因证据不足停下，给出 2–4 个白话选项；查资料得到结论。如果它只是像普通聊天一样答完就结束，就说明这句没被接住，用上面的兜底再发一次。

第一次运行会在后台记下这次会话、在支持状态栏的工具里装好状态栏，并用一两句白话说明接下来怎么走（只说明一次，之后不再重复），过程记录放进 `.peaks/_runtime/<sessionId>/`。普通目录和空项目也能用。

---

## 一条需求怎么走

```mermaid
flowchart LR
  A["你说目标"] --> B["分诊"]
  B --> C["审计"]
  C --> D["需求 / PRD"]
  D --> E["实现"]
  E --> F["QA"]
  F --> G["终审"]
  G --> H["你验收 / 发布"]
```

每个阶段都有门禁。门禁读产物和测量，不读 LLM 的自评；读不到、跑失败、产物缺失都按错误处理。审计不过不进入需求，PRD 不交接不进入实现，QA 没 verdict 不能发布。

---

## 三条理念

- **人只说或选。** 影响你资产的决策才会问你，技术细节由 LLM 自己处理；命令和表单不会落到你手上。
- **门禁按证据放行。** 证据不满足条件就停下；“我觉得可以”不算数。
- **跑通一次就留下来。** 成功的流程会沉淀成技能 / 战术 / SOP，沉淀前要过测量，不靠自评。

---

## 技能家族

大多数时候直接说你要做什么就行，入口会自己选。想点名时，从这三条开始：

| 你要做的事 | 从这里进 |
| --- | --- |
| 修 bug、加功能、端到端交付 | `peaks-code`（小改动快车道：`peaks-race-code`） |
| 产品想法、需求梳理 | `peaks-idea`（快速判断：`peaks-race-idea`） |
| 设计治理、内容生产 | `peaks-design` / `peaks-content` |

<details>
<summary>完整技能表（点开看）</summary>

| 你要做的事 | 技能 |
| --- | --- |
| 端到端代码 | `peaks-code` |
| 不知道走哪条 / 跨几条跑道 | `peaks-compose` |
| 只是查资料 / 一次性研究 | `peaks-solo` |
| 小改动快车道 | `peaks-race-code` |
| 产品发现 | `peaks-idea` / `peaks-race-idea` |
| 设计治理 | `peaks-design` / `peaks-race-design` |
| 可视化（图表 / 看板 / 知识图谱 / 3D 画布） | `peaks-canvas` / `peaks-race-canvas` |
| 方法论 / 评测 | `peaks-methodology` |
| 生产运维 / SLO | `peaks-ops` |
| 商业化 / 售卖 | `peaks-sell` |
| 内容生产 | `peaks-content` |
| 项目健康 | `peaks-doctor` |
| 批量修 issue | `peaks-issue-fix-orchestrator` |
| 自定义流程 | `peaks-sop` |
| 沉淀技能 | `peaks-maker` |
| 审计 / 验收 | `peaks-audit` / `peaks-final-review` |

内部角色（`peaks-prd` / `peaks-rd` / `peaks-qa` / `peaks-ui` / `peaks-sc` / `peaks-txt`）由编排器调度，不直接面向用户。

</details>

完整清单 → [`skills/`](./skills/)。

---

## 24h 模式

同一个循环的运行状态，不是新技能。人歇 AI 不歇；只在这四类事停下来问你：保留 / 回退、破坏性或对外发布、视觉方向、你明确保留的决定。上下文压缩由系统完成，不会让你敲 `/compact`。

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
