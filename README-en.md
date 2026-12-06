<div align="center">

# peaks-loop

**Extreme engineering, applied to AI coding: turn a one-off conversation into a loop with gates, evidence, and memory.**

[![npm](https://img.shields.io/npm/v/peaks-loop?style=for-the-badge&logo=npm&logoColor=white&color=cb3837)](https://www.npmjs.com/package/peaks-loop)
[![ci](https://img.shields.io/github/actions/workflow/status/SquabbyZ/peaks-loop/ci.yml?style=for-the-badge&logo=githubactions&logoColor=white&label=ci)](https://github.com/SquabbyZ/peaks-loop/actions/workflows/ci.yml)
[![publish](https://img.shields.io/github/actions/workflow/status/SquabbyZ/peaks-loop/publish.yml?style=for-the-badge&logo=githubactions&logoColor=white&label=publish)](https://github.com/SquabbyZ/peaks-loop/actions/workflows/publish.yml)
[![license](https://img.shields.io/badge/license-MIT-blue?style=for-the-badge)](./LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A524-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://www.npmjs.com/package/peaks-loop)

**English** · [简体中文](./README.md)

</div>

<p align="center">
  <img src="https://raw.githubusercontent.com/SquabbyZ/peaks-loop/v5.0.0/assets/readme/hero-en.svg" width="100%" alt="peaks-loop engineering orchestration layer: a five-stage delivery pipeline (audit, PRD, RD, QA, review) stops at the QA gate and asks you to choose A (keep and test) or B (exponential backoff); evidence comes from artifacts, tests, and the verdict."/>
</p>

> **TL;DR** — A full engineering discipline, installed onto the AI coding tool you already use. You state the goal or make a choice; it runs audit → discovery → PRD → implementation → QA → final review gate by gate; a failed gate stops the line; a working flow sediments into a reusable skill.
>
> **For** — people already coding with AI who do not want to leave engineering discipline to luck.

---

## What it looks like (illustrative)

```text
You > Fix the payment-callback timeout, and check for the same risk elsewhere.

peaks-loop > Audit ✓  Discovery ✓  PRD ✓  Implementation ✓  QA ✗
             Gate stopped at QA: the retry strategy has no evidence.
             A. Keep the current strategy and add tests, or B. switch to exponential backoff?
```

You answer A or B. Commands, JSON, and forms are handled by the LLM.

---

## What it is

peaks-loop is an **engineering orchestration layer** for AI coding tools: it compiles a request into a verifiable delivery pipeline, with gates as stage boundaries.

It turns engineering discipline into executable infrastructure: a 6-dimension audit, immutable handoffs, Karpathy review, security and performance audits, mutation testing, regression matrices, 4-dimension business acceptance, and evidence sedimentation. The model writes; peaks-loop makes what it writes **pass the engineering bar**.

It is runtime-agnostic: one skill set defines the discipline, and the adapter layer translates it into each tool's native capabilities.

---

## Quickstart

Requires **Node ≥ 24**.

```bash
npm i -g peaks-loop
```

Open the AI tool you already use and say:

```text
Fix the login timeout in this repository, and check whether the same bug exists elsewhere.
```

If your runtime does not pick it up, name `/peaks-solo`. **You never run a `peaks` command.**

The first run binds a session, installs the statusline, and writes artifacts under `.peaks/_runtime/<sessionId>/`. Plain directories and empty projects work too.

---

## How a request moves

```mermaid
flowchart LR
  A["You state the goal"] --> B["Dispatch"]
  B --> C["Audit"]
  C --> D["Discovery / PRD"]
  D --> E["Implementation"]
  E --> F["QA"]
  F --> G["4-dimension final review"]
  G --> H["Your acceptance / release"]
```

Every stage has a gate. Gates read artifacts and measurements, not the LLM's self-report; unreadable, failed, or missing output is an error. No audit, no discovery; no PRD handoff, no implementation; no QA verdict, no release.

---

## Three ideas

- **The human only speaks or chooses.** No CLI, JSON, or forms; only decisions that affect your assets come to you, never technical details.
- **Gates must actually block.** No "I think it's fine" — only "the evidence meets the condition."
- **One success is not a capability.** A working flow sediments into a skill / bee / SOP; sedimentation must pass measurement, not self-report.

---

## Skill family

| What you want | Skill |
| --- | --- |
| End-to-end code | `peaks-code` |
| Not sure which lane | `peaks-solo` |
| Small change, fast lane | `peaks-race-code` |
| Product discovery | `peaks-idea` / `peaks-race-idea` |
| Design governance | `peaks-design` / `peaks-race-design` |
| Methodology / evaluation | `peaks-methodology` |
| Production operations / SLO | `peaks-ops` |
| Go-to-market / selling | `peaks-sell` |
| Content production | `peaks-content` |
| Project health | `peaks-doctor` |
| Batch issue fixing | `peaks-issue-fix-orchestrator` |
| Custom gated flow | `peaks-sop` |
| Sediment a skill | `peaks-maker` |
| Audit / acceptance | `peaks-audit` / `peaks-final-review` |

Internal roles (`peaks-prd` / `peaks-rd` / `peaks-qa` / `peaks-ui` / `peaks-sc` / `peaks-txt`) are dispatched by the orchestrators and never face the user directly. Full list → [`skills/`](./skills/).

---

## 24h mode

A state of the same loop, not a new skill. The human rests, the AI keeps working; it stops for exactly four things: keep / revert, destructive or outward-facing actions, visual direction, and decisions you explicitly reserved. Context compaction is automatic; it never asks you to run `/compact`.

---

## Supported runtimes

Claude Code · Codex · Cursor · Trae (international / China) · Qoder · Tongyi Lingma · Hermes · OpenClaw · Z Code

Support for hooks / statusline / agents varies by adapter.

---

## Boundaries

- It does not make product decisions for you; whether a need is worth building, whether a risk is acceptable, and whether to ship are still your call.
- It does not guarantee correctness; gates reduce risk, not eliminate it; when evidence is missing it stops rather than guesses.
- It has no server of its own; it does not host or additionally upload your code.

---

## Docs

- All skills → [`skills/`](./skills/)
- Changelog → [`CHANGELOG.md`](./CHANGELOG.md)
- Standards → [`.peaks/standards/`](./.peaks/standards/)
- Canonical asset model → [`.peaks/docs/canonical-store.md`](./.peaks/docs/canonical-store.md)
- Dev commands / constitution → [`AGENTS.md`](./AGENTS.md)
- Questions / adapter requests → [GitHub Issues](https://github.com/SquabbyZ/peaks-loop/issues)

---

<div align="center">

MIT License · Made by [SquabbyZ](https://github.com/SquabbyZ) · English · [简体中文](./README.md)

</div>
