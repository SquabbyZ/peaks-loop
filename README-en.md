<div align="center">

# peaks-loop

**AI-written code, without the "looks about right" sign-off.**

State the goal. peaks-loop runs audit, discovery, implementation, tests, and final review through gates — and stops to ask when the evidence is not there.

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

> **TL;DR** — Engineering workflow installed on the AI coding tool you already use. You state the goal or make a choice; it runs audit → discovery → PRD → implementation → QA → final review gate by gate, and stops when the evidence falls short; a working flow sediments into a reusable skill.
>
> **For** — individual developers already coding with AI who are accountable for the result.
>
> Runs locally; no server of its own, no extra upload of your code.

---

## What it looks like (illustrative)

The tiring part of coding with AI is often not the writing:

- It says "fixed", and your review finds tests never ran — or another module got changed along the way.
- The same pitfall you flagged last week shows up again this week.
- Getting it to follow a process means repeating the instructions every time, and a long chat forgets them.

With peaks-loop, one change looks like this:

```text
You > Fix the payment-callback timeout, and check for the same risk elsewhere.

peaks-loop > Audit ✓  Discovery ✓  PRD ✓  Implementation ✓  QA ✗
             Gate stopped at QA: the retry strategy has no evidence.
             A. Keep the current strategy and add tests, or B. switch to exponential backoff?
```

You answer A or B. Commands, JSON, and forms are handled by the LLM.

What you end up with is not a one-line "done", but a record of what changed, which checks ran, what evidence is still missing, and why it stopped there.

---

## What it is

peaks-loop is a workflow layer installed on top of the AI coding tool you already use. It splits a request into stages with gates: the model writes, and the gates read real artifacts and measurements; unreadable, failed, or missing output is treated as an error, never as the model's self-report.

It is tool-agnostic: one skill set defines the discipline, and an adapter connects it to each tool's native capabilities.

<details>
<summary>What it checks (click to expand)</summary>

A 6-dimension audit, immutable handoffs, Karpathy review, security and performance audits, mutation testing, regression matrices, 4-dimension business acceptance, and evidence sedimentation.

</details>

---

## Quickstart

1. Requires **Node ≥ 24**. Install once:

   ```bash
   node -v   # needs v24 or later
   npm i -g peaks-loop
   ```

   On an older version, upgrade Node first (the project uses its built-in `node:sqlite`).

2. Open the AI tool you already use, start a new session, and say something ordinary:

   ```text
   Fix the login timeout in this repository, and check whether the same bug exists elsewhere.
   ```

   If nothing picks the sentence up, enter `/peaks-compose` and send it again — it reads what you are asking for, then hands the work to the right flow, so you do not need to remember any other name.

3. When it reaches a point that needs your call, reply with an option or a sentence. **You never run a `peaks` command.**

How to tell it was picked up: it starts the first stage of the flow, or asks you a multiple-choice question first (for example, "which of these is closest to the result you want?"); where the tool supports a statusline, it shows `Peaks ● <flow> → peaks-loop`. The first successful path ends in one of three outcomes: a small change or issue handled; the flow stops for missing evidence and offers 2–4 plain-language options; or a research question reaches a conclusion. If it just answers like an ordinary chat and stops, nothing picked it up — send the sentence again with the fallback above.

The first run records this session in the background, installs the statusline where the tool supports one, briefly explains in plain words what happens next (once, never repeated), and writes the process record under `.peaks/_runtime/<sessionId>/`. Plain directories and empty projects work too.

---

## How a request moves

```mermaid
flowchart LR
  A["You state the goal"] --> B["Dispatch"]
  B --> C["Audit"]
  C --> D["Discovery / PRD"]
  D --> E["Implementation"]
  E --> F["QA"]
  F --> G["Final review"]
  G --> H["Your acceptance / release"]
```

Every stage has a gate. Gates read artifacts and measurements, not the LLM's self-report; unreadable, failed, or missing output is an error. No audit, no discovery; no PRD handoff, no implementation; no QA verdict, no release.

---

## Three ideas

- **The human only speaks or chooses.** Only decisions that affect your assets come to you; technical details stay with the LLM, and commands or forms never land on your desk.
- **Gates release on evidence.** When the evidence does not meet the condition, the line stops; "I think it's fine" does not count.
- **A successful run stays.** A working flow sediments into a skill, tactic, or SOP, and sedimentation must pass measurement rather than self-report.

---

## Skill family

Most of the time, just say what you want and the entry point chooses for you. If you want to name one, start with these three:

| What you want | Start here |
| --- | --- |
| Fix a bug, add a feature, deliver end to end | `peaks-code` (small-change fast lane: `peaks-race-code`) |
| Shape a product idea or requirement | `peaks-idea` (quick judgement: `peaks-race-idea`) |
| Design governance or content production | `peaks-design` / `peaks-content` |

<details>
<summary>Full skill table (click to expand)</summary>

| What you want | Skill |
| --- | --- |
| End-to-end code | `peaks-code` |
| Not sure which lane / spans several lanes | `peaks-compose` |
| Read-only research / one-off question | `peaks-solo` |
| Small change, fast lane | `peaks-race-code` |
| Product discovery | `peaks-idea` / `peaks-race-idea` |
| Design governance | `peaks-design` / `peaks-race-design` |
| Visualization (charts / dashboards / knowledge graphs / 3D canvas) | `peaks-canvas` / `peaks-race-canvas` |
| Methodology / evaluation | `peaks-methodology` |
| Production operations / SLO | `peaks-ops` |
| Go-to-market / selling | `peaks-sell` |
| Content production | `peaks-content` |
| Project health | `peaks-doctor` |
| Batch issue fixing | `peaks-issue-fix-orchestrator` |
| Custom gated flow | `peaks-sop` |
| Sediment a skill | `peaks-maker` |
| Audit / acceptance | `peaks-audit` / `peaks-final-review` |

Internal roles (`peaks-prd` / `peaks-rd` / `peaks-qa` / `peaks-ui` / `peaks-sc` / `peaks-txt`) are dispatched by the orchestrators and never face the user directly.

</details>

Full list → [`skills/`](./skills/).

---

## 24h mode

A running state of the same loop, not a new skill. The human rests, the AI keeps working; it stops for exactly four things: keep / revert, destructive or outward-facing actions, visual direction, and decisions you explicitly reserved. Context compaction is automatic; it never asks you to run `/compact`.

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
