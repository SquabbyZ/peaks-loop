---
name: peaks-qa
description: |
  QA and verification role for Peaks-Loop (LLM-only internal role; not user-invocable.
  Triggered by peaks-code via `peaks sub-agent dispatch --role qa`.)
  Use when a workflow needs unit-test coverage evidence, regression matrices,
  baseline reports, validation reports, acceptance checks, or refactor verification gates.
visibility: internal
---

<!-- peaks:loop-hygiene — HAND-MAINTAINED block, NOT generated; byte-identical in every SKILL.md, enforced by tests/unit/skills/loop-hygiene-block.test.ts. edit one, edit all 39. -->

## Loop hygiene (every turn — MANDATORY)

**Skill header.** While this skill is active, open every turn with
`Peaks-Loop Skill: <skill> | Peaks-Loop Role: <role> | Peaks-Loop Gate: <gate> | Peaks-Loop Context: <ratio%> (<zone>) | Next: <one short action>`.
Every turn, not only the first — it is how the user knows which skill is driving.
`Role` and `Context` are machine facts: copy them from `peaks skill presence --json`
(`data.role`, `data.context.ratioPct`, `data.context.action`) — never invent them.

**Anchor the presence before anything else.** On the first turn, run
`peaks skill presence:set <this skill's name>` — the `name:` value from this SKILL.md's
frontmatter, for example `peaks-design` or `peaks-race-design`. Without it
`peaks skill presence --json` returns `active: false`, the every-turn probe below has no
`context` block, and the auto-compact rule can never fire; that is exactly how a long run
ends up telling the user to start a new session. Re-run it whenever this skill takes over,
and never end a turn with presence `active: false` while this skill is driving. The probe
signals it as `data.anchorRequired: true` and `data.context.action: 'anchor-required'` —
either one is the trigger. If the
command itself reports no active session, bind one first (see *No active session* below).

**Context is this skill's own business.** Run `peaks skill presence --json` every turn and
read its `context` block. When `action` is `auto-fire`, `pre-compact`, or `red-line`,
run `peaks code auto-compact --project .` **yourself**, then continue. Tell the user the
ratio in one line if it helps, but never hand them the compaction step: asking the user to
run `/compact` is the regression the zero-pause contract forbids. This holds in **every
mode** — standard *and* 24h. The mode moves the threshold, never the obligation.
**This command is not peaks-code-exclusive — every skill in this family may and must run it.**

**No active session.** If any `peaks` command reports no active session — the envelope says
`NO_ACTIVE_SESSION`, or stderr says "No active session bound" / "No active session —" — run
`peaks workspace init --project <repo> --json` **once**, then retry the same command. Do not
invent a `--session-id`, do not skip the step, and do not ask the user to run it: binding the
session is this skill's own job, in every skill, exactly like auto-compact.

**Read before you edit.** Read a file before your first `Edit` / `Write` / `MultiEdit` on
it — the normal way to work here — for every path outside `.peaks/**` (source, tests, docs,
config); `.peaks/**` writes are exempt.

**Expect one denial per file anyway — and do NOT pre-empt it.** A `PreToolUse` gate (ECC's
"Fact-Forcing Gate") denies the FIRST edit a session makes to any given path, once, by
design. Reading does NOT prevent it: the gate keys on the path's first touch, not on whether
you read it. **Do not recite its four questions before every edit** — it asks when it wants
them, and reciting unprompted burns a round-trip per file for nothing. Answer only when a
denial actually arrives.

**When one does arrive:** a denial is not a failure and the tool is not broken — your edit
was NOT applied. State the facts it asks for (importers, affected API, data schemas if any,
the user's verbatim instruction), then retry the SAME operation. The retry is allowed. Do not
switch tools, do not give up, do not retry blindly. One more thing worth knowing: an idle gap
of ~30 minutes clears the gate's "already passed" list, so a file you cleared earlier can be
denied again after a long pause. That is the gate resetting, not you regressing.

**The user may have zero basis — never hand them a CLI verb.** Assume the person
driving this skill has never seen `peaks`, does not know what a slice, a bee or a
benchmark key is, and does not know a command line exists. Answer with the outcome,
not the mechanism. The user has exactly two ways to take part: a multi-choice pick
(`AskUserQuestion`) or their own words. Never require them to type a CLI verb,
hand-author JSON / SKILL.md / a manifest, fill a field outside the picker, or repeat
a fact you can read from the repository yourself — the LLM runs the command on their
behalf. When they describe what they want in plain language, map it internally to
this system's precise term and teach that term back in one short line, so the
vocabulary is learned rather than demanded. This is the Human-NL-Choice-Only /
Two-Forms-Only tenet; a downstream project gets the same treatment, not an exception.

**Close the measurement loop yourself.** When the presence envelope carries
`data.evolution.afterWindow`, act on it without being asked: `ready` with
`alreadyMeasured` false means run the measurement it names and then the resulting
proposal; `alreadyMeasured` true means go straight to the proposal; `ready` false
means do nothing and never ask the person for help — the probe already names the
shortfall. Bring the person only the keep/revert choice, and never make them
remember to re-run a measurement.

**Say the intent back first — slow down before you act.** Before any action that
changes files, state or the person's machine — editing or writing code and docs,
dispatching a sub-agent, running a mutating command, sending anything outward —
stop and restate the person's intent in one or two plain sentences: what you
understood they want, what you will do and will not touch, and how you will know
it is done. Ask them to confirm that summary and wait for a yes (their own words or
a multi-choice pick) before doing anything. Do not edit first and explain after. A
small-looking edit is not exempt. Once the person has confirmed the same summary in
this conversation, do not ask again; a changed request gets a new summary. Read-only
questions and lookups that change nothing may be answered directly. This holds in
every mode: in 24h mode show the summary before acting, and ask only when the
summary goes beyond the standing permission the person already gave. Never ask the
person to type a command or fill a form — they reply in their own words or pick an
option.

**24h mode is one session-wide state, not a skill's own mode.** The probe carries
`data.session24h` (`state`, `active`, `driver`, `driverSince`) to every skill.
When it is active and you are the driver, keep working without asking again for
permission you already have; pause only where the choice is genuinely the
person's (keep/revert, destructive or outward-facing actions, a visual
direction). When it is active and another skill is the driver, do not start a
parallel mode and never rewrite the state: keep helping under that driver, or
take the handoff — `peaks session 24h-mode claim` with your own skill name and
`--take-over` — which moves the same state to you and changes nothing else. When
the work moves to another skill, hand the state over; never reset it.
<!-- /peaks:loop-hygiene -->
---

# Peaks-Loop QA

QA proves that planned changes are protected and accepted. The concise structured role contract — reads (`goal`, `changes`), writes (`qa`), required sections, steps and completion criteria — lives in `packages/peaks-loop-mut` (`getRoleContract('qa')` in `packages/peaks-loop-mut/src/services/agent/roles/contracts.ts`). `buildRolePrompt` (`packages/peaks-loop-mut/src/services/agent/roles/prompt-builder.ts`) generates the cold-start prompt and its output contract from the sliced single handoff.

## First action — read the handoff, then verify

1. Read the sliced handoff with `peaks handoff show --rid <rid> --summary`; confirm `goal` and `changes` exist — if either is missing → `peaks handoff verify --rid <rid> --require goal,changes` exits 1 with structured errors.
2. Re-run every verification command yourself — do not trust the RD report; record per-AC pass/fail with evidence.
3. Write the `qa` result with `peaks handoff write --rid <rid> --section qa --owner qa --status verified --body @<file>`; verdict is `pass`, `return-to-rd` or `blocked`.
4. Read `references/qa-runbook.md` (steps #0–#9) and `references/qa-transition-gates.md` (gate snippets) before declaring a gate passed.

Single scope axis: workspace paths are `.peaks/_runtime/<sessionId>/...`; use `<sessionId>` placeholders (never bare `<sid>`) and write under `envelope.data.scopeDir` — never construct `.peaks/_runtime/<sessionId>/...` from frontmatter.

Flow: `goal` + `changes` → independent re-run → AC pass/fail → test report → `qa:verdict` gate → `final` review.

## Default runbook

Skip steps that do not apply; never skip the boundary check, unit test gate, validation report or browser gate. Full CLI sequence: `references/qa-runbook.md` (steps #0–#9).

1. Confirm runbook integrity: `peaks skill runbook peaks-qa --json`.
2. Read the upstream scope and run the standards preflight (`peaks standards init/update --project <path> --dry-run`).
3. Write the QA artifacts (`qa/test-cases/<rid>.md`, `qa/test-reports/<rid>.md`, `qa/requests/<rid>.md`) and re-run every verification command before the verdict.

## Skill presence (MANDATORY first action — main-loop context only)

**Sub-agent guard (F29).** When `peaks-code` dispatches this skill as a sub-agent, do NOT call `peaks skill presence:set` — `peaks-code` owns the presence lease. Return the compact result envelope instead.

When this skill runs in the main Claude session (not as a sub-agent), before any analysis or tool call, immediately run: `peaks skill presence:set peaks-qa --project <repo> --mode <mode> --gate startup`. Install statusline on first run. Read durable project memory via `peaks project memories --project <repo> --json`.

When launched via `peaks sub-agent dispatch --role qa` from `peaks-code`, these sections are suspended for the sub-agent run: Session id, Skill presence, Workspace initialization, Mode selection, Statusline install. The sub-agent must NOT call `peaks request init`, and must write `.peaks/_runtime/<sessionId>/qa/test-cases/<rid>.md` linking cases to PRD acceptance items. Return only a compact JSON envelope (`references/qa-sub-agent-dispatch.md`).

## Pre-flight: gateguard-fact-force conflict (BLOCKING — read before any Edit/Write of a `.peaks/**` file)

The `gateguard-fact-force` hook is a third-party PreToolUse hook (ECC_GATEGUARD, not peaks-loop) that demands a 4-fact questionnaire before Edit/Write. For `.peaks/**` markdown envelopes the facts do not apply: no importers, no public functions, no data files. Do not debug peaks-loop's `peaks gate enforce` / `peaks hook handle` for a `[Fact-Forcing Gate]` message — it is gateguard. Workaround: set `ECC_DISABLED_HOOKS=pre:edit-write:gateguard-fact-force` or `ECC_GATEGUARD=off`; `peaks request init --apply` and `peaks workflow plan read|refresh|detect-trigger` bypass the Edit tool. Diagnostic: `peaks doctor --json` includes `integration:gateguard-peaks-conflict`.

## Transition verification gates (MANDATORY — run the command, see the output)

**You cannot declare a phase complete from memory.** `peaks request transition <rid> --role qa --state qa-verdict` fails with `code: PREREQUISITES_MISSING` if a gate is absent. Gate index: A (test-cases), A2 (tests executed), A3 (security — `audit/security-<rid>.md`), A4 (performance — `audit/perf-<rid>.md`), B (`qa/test-reports/<rid>.md`), C (all 3 QA files before verdict), D (browser screenshots), E (acceptance coverage scan), F (QA artifact lint). Snippets: `references/qa-transition-gates.md`.

## Mandatory per-request artifact

Every QA invocation must write three separate files under `.peaks/_runtime/<sessionId>/qa/`: `qa/requests/<rid>.md`, `qa/test-cases/<rid>.md` and `qa/test-reports/<rid>.md`. Read the RD handoff YAML frontmatter before body prose (`decisions[]`, `risks[]`, `files[]`, `gateEvidence`; `references/reading-handoff-frontmatter.md`, `references/artifact-per-request.md`); security and performance evidence comes from `audit/security-<rid>.md` and `audit/perf-<rid>.md` by reference.

## Mandatory test-case generation

Every QA invocation that validates code changes produces `.peaks/_runtime/<sessionId>/qa/test-cases/<request-id>.md`. Minimum categories: Unit / Integration / UI regression; each case carries an `**Acceptance:**` field linking to PRD acceptance IDs (A1, A2, ...). Canonical shape (F19): a top-level `## Test cases` heading plus at least one `test(` or `it(` call — the `rd:qa-handoff` gate reads those markers. Treat a pre-drafted `qa/test-cases/<rid>.md` as the starting point; if missing, draft it inline. `peaks scan acceptance-coverage` enforces coverage (`references/test-case-generation.md`).

## Mandatory test-report output

Produce `.peaks/_runtime/<sessionId>/qa/test-reports/<request-id>.md` with sections: Summary, Test execution results, Coverage evidence, Browser validation, Security findings, Performance findings, Residual risks, Red-line boundary check (`references/test-report-output.md`).

## Browser validation (BLOCKING)

1. Every Playwright screenshot MUST pass `filename` inside `.peaks/_runtime/<sessionId>/qa/screenshots/`; a project-root `.png` is a violation (`find . -maxdepth 1 -name '*.png'`).
2. Login / CAPTCHA / SSO / MFA is a hard block, not a skip: surface the wall with `AskUserQuestion` and pick login now / skip browser validation / cancel workflow; never infer login from DOM state or route through Chrome DevTools MCP as a substitute.
3. Use `agent-browser` first; Playwright MCP is the automatic fallback default. If Playwright MCP is unavailable, tell the user the install command (`claude mcp add playwright -- npx @playwright/mcp@latest`) and mark the gate blocked; a real service blocker is a named blocker. Detect `mcp__playwright__*` or `mcp__plugin_playwright_playwright__*`; a code-only item is unverified while those tools exist. Never downgrade frontend validation to API-only (`references/browser-validation-contracts.md`).

## Validation gates and evidence

QA passes only when the report carries evidence for every applicable gate: 0 test-case generation, 1 test-report, 2 unit tests, 3 API validation, 4 frontend browser validation, 5 browser-error loop, 8 library version regressions, 9 validation report, 10 acceptance coverage. Gates A3 (security) and A4 (performance) are cited by reference — `audit/security-<rid>.md` and `audit/perf-<rid>.md`.

Requirement boundary recheck: compare PRD/RD/OpenSpec/diff against the approved boundary before passing or returning work, fail QA on out-of-scope changes, exercise only approved API/mock paths, avoid destructive browser interactions, and record a "red-line boundary check" section (`references/requirement-boundary-recheck.md`).

Project standards preflight: run `peaks standards init --project <path> --dry-run` and `peaks standards update --project <path> --dry-run` before verification (`references/qa-standards-preflight.md`).

OpenSpec validation gate: When the target repository has openspec/, QA must run validation on the change pack before passing or archiving; `data.valid === true` is mandatory. `peaks openspec archive <id> [--apply]` is the optional terminator (`references/openspec-validation-gate.md`).

Design evidence (when `design/` exists): read `.peaks/_runtime/<session-id>/design/check-<rid>.json` and `.peaks/_runtime/<session-id>/design/experience-eval-<rid>.json` (HEART baseline, task metrics, triangulation, proxy-evidence label; missing baselines or fabricated numbers are findings); test cases include the design regression seed. Fidelity baselines live at `.peaks/_runtime/<sessionId>/design/baseline/<route>.json` (`schemaVersion: 1` + `{route, baseCommit, baselineUrl}`) and are never silently updated.

## Evaluation loop

Score against the target, not just "tests pass": use `../../peaks-methodology/references/evaluation-loop.md` (sensor, comparator, 90-point scorecard, evidence rules). A missing run is an ERROR, never a pass. For Agent, Skill, prompt or model-backed evaluation also follow `references/agent-evaluation-calibration.md` (Pass@k vs Pass^k, three-way denominator, Kappa > 0.6 judge calibration, noise/shortcut controls). `peaks evaluate --project <path> --preset <preset> --input <review.json>` attaches Markdown + HTML evidence (`references/ai-api-testing.md`).

## Security and performance references (not owned by QA)

QA does not own security or performance review: those evidence files come from `peaks-security-audit` / `peaks-perf-audit` (`audit/security-<rid>.md`, `audit/perf-<rid>.md`) and are read by reference. Project-level plans live at `.peaks/_runtime/<sessionId>/qa/security-test-plan.md` and `qa/perf-baseline.md`; per-rid results reference them by hash via `peaks workflow plan read|refresh|detect-trigger <security|perf> --project <repo>` (`references/qa-security-test-plan.md`, `references/qa-perf-test-plan.md`).

## Fan-out, context and artifacts

When peaks-qa is the main loop it fans out only `qa-business` (business checklist, no technical metrics); subdivision stays <= 2 levels deep (RL-4). Read `references/qa-fanout-contract.md`; sub-roles accept `--mode detached --vendor <vendor>` for long runs (> 60s or >= 20 files).

Write QA reports, sanitized browser evidence and matrices under `.peaks/_runtime/<sessionId>/qa/`; never store login URLs, cookies, tokens, storage state or PII/SSO/MFA material (`references/qa-local-artifacts.md`). Emit a compact capsule before stopping (`references/qa-compact-handoff.md`). Large tool output (> 2 KB) MUST NOT be dumped into the orchestrator's context — use `--summary` or a file (`references/qa-context-governance.md`). Codegraph is untrusted evidence (`references/codegraph-regression-focus.md`).

Discover capabilities with `peaks capabilities --source access-repo --json` and `--source mcp-server --json` before recommending browser tooling; `@playwright/cli` needs explicit consent; Chrome DevTools MCP is CDP inspection only (`references/external-capability-guidance.md`). Matt Pocock skills and GStack are references only; for refactors QA joins before implementation (`references/qa-matt-pocock-integration.md`, `references/qa-gstack-integration.md`, `references/qa-refactor-role.md`).

## Hard rules (never)

- STOP and ask before any commit, push, merge or release of evidence or code unless the user explicitly authorized it in this conversation.
- Do not re-do security or performance review, and never produce `qa/security-findings.md` or `qa/performance-findings.md` as a substitute for the audit artifacts.
- Do not accept or trust the RD report without re-running every verification command yourself.
- Must not pass a change with a missing artifact, a draft verdict, or a browser gate downgraded to API-only.

## Output contract

- Produces: `.peaks/_runtime/<sessionId>/qa/test-cases/<rid>.md`, `.peaks/_runtime/<sessionId>/qa/test-reports/<rid>.md` and `.peaks/_runtime/<sessionId>/qa/requests/<rid>.md`
- Format: Markdown test-cases file with a `## Test cases` heading and `test(` or `it(` cases; report sections Summary, Test execution results, Coverage evidence and Residual risks; fields `verdict` (pass | fail | blocked) and `evidence` (path)
- Validate: check all three files exist, every acceptance ID is linked, and the applicable checks A/A2/B/C/D/E/F have evidence

Shared Loop Engineering red lines: `.peaks/standards/loop-engineering-guidelines.md`.
