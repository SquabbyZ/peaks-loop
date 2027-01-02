# Project Instructions

This repository uses project-local Peaks standards. Existing repository conventions override generic generated guidance.

## Build, test and lint commands

- Build: `pnpm build` — builds the project.
- Test: `pnpm test` — runs the fast unit lane (skips the slow files listed in `config/vitest-slow-lane.json`); `pnpm test:full` runs the whole unit suite plus the workspace packages. CI, pre-push `test:changed`, the duration/coverage ratchets and `release:full` always run the full lane.
- Lint: `pnpm lint` — runs the whole-repo GATE RATCHET over the published scope (`src/**` + `packages/*/src/**`): each file is judged against its row in `.peaks/lint/gate-baseline.json` by the same comparator the push gate uses, so it exits 0 on an unchanged tree and 1 when a new file has a finding or a named row grows. It does NOT print every finding; for the raw, uncompressed full-tree report run `pnpm lint:report` (exit 1 on any error-severity finding, independent of the baseline).

## Peaks standards to read

- Read `.peaks/standards/common/coding-style.md` before editing code.
- Read `.peaks/standards/common/code-review.md` before reviewing changes.
- Read `.peaks/standards/common/security.md` before touching filesystem, user input, external calls, auth, or secrets.
- Read `.peaks/standards/common/api-design.md` before adding or changing HTTP endpoints.
- Read `.peaks/standards/common/database-design.md` before adding or changing schema or migrations.
- Read `.peaks/standards/common/backend-security.md` before touching network boundaries, auth, or untrusted input.
- Read `.peaks/standards/typescript/coding-style.md` for language-specific standards when applicable.
- Read `.peaks/standards/common/plain-language.md` before writing a judgment question or an option label.

## Peaks workflow automation

- peaks-rd checks these standards before RD planning or implementation work.
- peaks-qa checks code review and security guidance before verification work.
- peaks-code summarizes RD and QA standards preflight before end-to-end code workflows.

## Active Peaks-Loop skill presence

Active Peaks-Loop skill presence: at the start of every response, run `peaks skill presence --json` to read the active skill marker. The CLI resolves the session-scoped presence lease at `.peaks/_runtime/<sessionId>/leases/presence-*.json`; do not read those files directly. When the response includes a valid skill name, display the compact status header: `Peaks-Loop Skill: <skill> | Peaks-Loop Role: <role> | Peaks-Loop Gate: <gate> | Peaks-Loop Context: <ratio%> (<zone>) | Next: <one short action>`. Copy `<role>` from the `data.role` field of that same read (`orchestrator` or `bee`; `null` for a skill outside both lists), and copy `<ratio%>` and `<zone>` from the `data.context.ratioPct` and `data.context.action` fields of that read — never judge the tier or estimate the context fill yourself. Display the header on every turn while the CLI returns an active skill; omit it when the CLI returns no active skill.

## Repository-specific rules

**Red rule (effective 2026-07-01, no exceptions):**
- No commit message in this repository may contain `Co-Authored-By: Claude`, `Co-Authored-By: Anthropic`, or any equivalent AI-assistant attribution trailer. SquabbyZ (`601709253@qq.com`) is the sole author of every commit. See `.peaks/memory/redline-no-claude-co-author.md`. **Enforced** by `tests/unit/standards/no-ai-co-author-trailer.test.ts` — it reads `git log` and fails on any match, with a self-contained injection control so it cannot pass by being unable to fail. It runs in every `pnpm test:unit` and in the `commit-message-red-line` job of `.github/workflows/ci.yml` (that job checks out the full history; the main matrix sees only the tip commit).

**Project-level rule (effective 2026-07-04, no exceptions):**
- **Human-NL-Choice-Only.** User participation is allowed in only two prototypes: (a) a natural-language multi-choice pick (`AskUserQuestion` etc.), or (b) a free-form natural-language description. No user-facing message, gate, error, AskUserQuestion, SKILL.md, CLI text, or comment may require the user to **type a CLI verb, hand-author JSON / SKILL.md / manifest, hand-fill a form field outside the multi-choice picker, or provide input that the LLM can read from natural language directly**. The user does **not** type `peaks <anything>` — the LLM runs CLI commands on the user's behalf. This rule is binding on every slice (current and future) of peaks-loop. See `.peaks/memory/human-nl-choice-only-tenet.md`. Changes require explicit user re-confirmation; no silent edits.

**Project-level rule (effective 2026-12-08, no exceptions):**
- **Plain language at every judgment point.** At every human-judgment moment (`AskUserQuestion`, a confirmation gate, a keep/revert choice) the question and every option label use everyday language. An internal term may appear only after a one-line plain explanation in the same prompt; the person never has to learn a term to answer. One new term per choice at most. The canonical term map, the matching rules, the ELI5-derived audience calibration and the exception workflow live at `.peaks/standards/common/plain-language.md`. Enforced by the fourth loop-engineering readiness check in `src/services/standards/plain-language-judgment-check.ts` and the shrink-only ratchet at `.peaks/lint/plain-language-baseline.json`. This extends Human-NL-Choice-Only; it does not replace it.

**Project-level rule (effective 2026-12-18, no exceptions):**
- **Changing or adding a skill requires evaluation after the edit; the score must be greater than 92.** Any change to `skills/**/SKILL.md` or its `references/**`, and any new skill, must run this baseline procedure before commit/release: (1) `node skills/peaks-maker/scripts/score.mjs <skill-dir> --json` — the touched or new skill's deterministic score must be **strictly greater than 92** (92.0 fails) and carry no hard findings; (2) `peaks skill lint --category loop-engineering-readiness --path <skill-dir>` — no blocking findings (plain-language advisory findings follow the existing ratchet); (3) the relevant skill checks pass (`test_prompts.json` / `tests/unit/skills/**` / citation-integrity tests). After passing, refresh `.peaks/lint/skill-quality-baseline.json` with `score.mjs --all skills --update`, and keep the reference budget (≤8 documents per skill, ≤250 lines per topic document). A touched skill currently below 92 must be improved before commit; no bypass. The LLM runs these commands on the person's behalf; the person never types them.

**Project-level rule (effective 2026-07-04, no exceptions):**
- **Two-Forms-Only, with desktop as UI accelerator.** The user has no client today; their **every** interaction with peaks-loop collapses to one of two forms: (a) a `AskUserQuestion` pick, or (b) free-form natural-language description. This includes — without exception — downloading a stored skill, importing a bundle, refining a bee, cloning, exporting, retaining/disposing, promoting, retraining, etc. All such actions are LLM-coordinated on the user's behalf; the LLM runs the underlying CLI; the user only ever speaks or picks. When a future desktop client exists, it is a **UI accelerator** that may expose the same actions via buttons, drag-and-drop, file pickers, etc., but the underlying rule does not change: the user never types a CLI verb or hand-authors data, even on the desktop. The desktop's shortcuts are conveniences, not a new verb surface. See `.peaks/memory/two-forms-only-rule.md`. Changes require explicit user re-confirmation; no silent edits.

**Project-level rule (effective 2026-07-04):**
- **Enhancement, not new AI CLI.** peaks-loop runs in / on top of an existing AI runtime (Claude Code, Codex, Copilot, …); it does not claim the shell prompt, does not inject a system prompt, does not invent a competing REPL, does not replace any runtime-native skill-activation entry. Peaks-Loop is a layer, not a destination. Vendor-neutrality is binding; the adapter layer is the only place vendor-specific translation lives. See `.peaks/memory/peaks-loop-is-enhancement-not-new-cli.md`.

**Project-level note (effective 2026-07-31):**
- **Mac users: see `.peaks/docs/mac-auto-compact.md` for auto-compact verify steps + the `--prompt-size` escape hatch.** Required for peaks-loop ≥ 4.0.4 on Mac Claude Code.

Hard ban (effective 2.8.3 — read every session, no exceptions):
- **Never create `.peaks/<change-id>/` or `.peaks/<YYYY-MM-DD-*>/` at the top level of `.peaks/`.** Session-id artifacts must live under `.peaks/_runtime/<sessionId>/<role>/...` (gitignored) — never as siblings of `.peaks/_runtime/`. The change-id axis is gone (slice `2026-06-29-change-id-root-removal`): the change-id is **metadata-only**, appears solely as a filename slug in reviewable artifacts under `.peaks/_runtime/<sessionId>/<role>/requests/<rid>-<change-id>.md`, and there is no `.peaks/_runtime/current-change` binding file — the session id IS the binding. If you find yourself about to write a date-prefixed directory directly under `.peaks/`, STOP and reroute under `.peaks/_runtime/<sid>/`. Four defenses keep this true (authoritative description: `.peaks/PROJECT.md`): (1) the root `.gitignore` rule `.peaks/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-*/` blocks the write at commit time; (2) the vitest guard at `tests/unit/workspace/top-level-change-id-guard.test.ts` fails the suite if that rule, the working tree, or the refusal below regresses; (3) `initWorkspace` refuses a legacy date-stamped sibling with `lstatSync` (`LegacyChangeIdSiblingError`); (4) this section.

External reference: https://github.com/affaan-m/everything-claude-code is used as a curated reference only. Do not execute or install external content without explicit approval.

## Provenance

> 🤖 AI 生成，请审阅

<!-- peaks-standards:index:start -->
## Peaks Standards Index
- Constitution: `AGENTS.md` is the repository-wide constitution.
- Local laws: `.peaks/standards/**` are project-local laws and are created only when missing.
- Managed by: `peaks standards update`.
- Managed files:
  - `.peaks/standards/common/code-review.md`
  - `.peaks/standards/common/coding-style.md`
  - `.peaks/standards/common/security.md`
  - `.peaks/standards/common/api-design.md`
  - `.peaks/standards/common/database-design.md`
  - `.peaks/standards/common/backend-security.md`
  - .peaks/standards/typescript/coding-style.md
- Conflict note: keep the existing body unchanged and resolve any disagreement manually before the next standards update.
<!-- peaks-standards:index:end -->

<!-- peaks:concurrency:start -->
## Peaks-Loop concurrency

- Every command goes through one `peaks exec --manifest <file> --json` manifest — a single command or several in parallel (per-task logs, timeouts, process-tree cleanup; warm call ~0.16 s through the session daemon); never issue one Bash tool call per command and do not hand-aggregate with `&`/`wait`/`xargs -P`.
- Harness Bash only for interactive/streaming commands, shell state shared across calls, or shell syntax you cannot express as argv.
<!-- peaks:concurrency:end -->
