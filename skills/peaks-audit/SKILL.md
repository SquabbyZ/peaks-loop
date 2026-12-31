---
name: peaks-audit
description: Gate autonomous LLM work on a 6-dimension audit + user-accepted goal. Use when a need is first expressed, or when an earlier audit was rejected or has drifted — run IMMEDIATELY, BEFORE any PRD/RD/QA work starts.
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

## Concurrency — parallel by default, serial only on a dependency

- **Independent reads run together — in parallel tools, not serial Bash.** Every serial tool call pays its own full model/tool round-trip (measured ~9–10 s per call here while the command itself ran in under 1 s), so issue independent probes as parallel `Read` / `Grep` / `Glob` tool calls (or parallel read-only readers), never one `Bash` tool call per independent probe. Prefer the dedicated `Grep` / `Glob` tools over shell `grep` for code search; combine patterns over the same tree into one search and let it respect `.gitignore` (skipping `node_modules`, `.umi`, `dist`).
- **Every command goes through one `peaks exec` manifest — a single command too.** Anything you would otherwise run in Bash goes into one `peaks exec --manifest <file> --json` manifest: one task for a single command, several tasks in parallel by default for independent ones (bounded OS-level concurrency, per-task cwd/argv, logs, timeouts, process-tree cleanup, structured summary; Go runner compiled once and cached per session, with a Node fallback). A session-scoped exec daemon makes a warm call ~0.16 s (first call in a session ~0.4 s), so the fixed cost is negligible next to any tool round-trip — measured: 10 serial Bash tool calls took 89 s wall for 0.67 s of command time, the same 10 tasks in one manifest ran in 2–5 s. One manifest per turn: never issue one `Bash` tool call per command, and do not hand-aggregate commands into one Bash with `&`/`wait`/`xargs -P` — it loses per-task exit codes, timeouts, logs and process-tree cleanup. Read a task's output from the `stdoutPath`/`stderrPath` the envelope returns (or use the dedicated `Read`/`Grep`/`Glob` tools for reads). Keep the harness Bash tool only for interactive or streaming work, commands that need shell state shared across calls (`cd`, exported env), or shell syntax you cannot express as argv (wrap it as `bash -c '…'` inside the manifest when you can). Order dependent commands with `serialGroup`; keep anything sharing writes, git index, ports, or daemon state serial. Minimal manifest:

  ```json
  {"schemaVersion": 1, "jobs": 2, "tasks": [
    {"id": "typecheck", "argv": ["pnpm", "typecheck"]},
    {"id": "lint", "argv": ["pnpm", "lint"]}
  ]}
  ```
- **Batch what the CLI batches.** `peaks mut asserts` over file batches, `peaks sub-agent dispatch --from-dag` waves, multi-pass decompositions: one call per batch, never one call per file.
- **A referenced document does not block the fan-out.** Hand an external fetch to its own reader and keep the rest of the work moving.
- **Serialise only on a real dependency:** a write after its read, an ordered step, shared mutable state, or a gate that must pass first.
- **Check the machine before adding a worker.** When the probe reports memory pressure or an active budget guard, lower concurrency instead of queueing more.
- **Writes fan out only over disjoint files.** Parallel units are read-only unless the task says otherwise.

## Terminal discovery — when more than one Claude terminal works in the same project

- **Who else is here.** `peaks terminal list --project <repo> [--all] [--json]` combines caller bindings, session metadata, active presence leases and current claims; it marks `current` and shows each terminal's caller id, session, active skill, last activity and held claims. Inactive sessions stay hidden unless `--all` is passed. The command is read-only and safe to run before any action.
- **Reserve a shared resource.** Before touching something two terminals could fight over (a port, a dev server, a worktree, a fixture DB, a request id), claim a key with `peaks terminal claim <key> --project <repo> [--ttl <seconds>] [--take-over] [--json]`. The same holder renews idempotently (keeps `claimedAt`, refreshes `renewedAt`); a live different holder is refused with `TERMINAL_CLAIM_CONFLICT` (exit 1); an expired claim is taken over by the next claim, and `--take-over` takes a live claim and records `takenOverFrom`. TTL defaults to 1800 seconds (maximum 604800).
- **Free the claim when done.** This takes no gate and no prompt: the holder frees it with `peaks terminal release <key> --project <repo> [--json]`; any other terminal gets `TERMINAL_CLAIM_NOT_HELD`, and an unknown key returns `TERMINAL_CLAIM_NOT_FOUND`. A claim key is 1-80 letters, digits, `.`, `_` or `-`, starting with a letter or digit.
- **Ownership.** Claims belong to the caller id when present, falling back to the session id only for a claim with no caller, so two terminals sharing a session id still see each other's claims as held by someone else.
- **The person never types these.** The LLM runs `peaks terminal ...` on the person's behalf and reports the outcome; the person only speaks or picks a choice. These commands are coordination, not a gate.

# Peaks-Loop Audit

`peaks-audit` is the **first** step in any peaks-* workflow. It turns a human-expressed need into a 6-dimension audit plus a proposed goal, and refuses to let autonomous LLM work proceed on a partial audit. Invoke it IMMEDIATELY after the need is expressed, before any PRD, RD or QA work.

## Precondition

**None.** `peaks-audit` is the entry point; no other peaks-* skill runs first. A raw need with no accepted goal is audited before anything else.

## Lane routing — ask once per request, at this entry

A need reaches `peaks-audit` before any other peaks-* skill. The lane question — full workflow (`peaks-code`) or fast lane (`peaks-race-code`) — is answered by the user, never presumed by the LLM.

| Situation | Behaviour |
|---|---|
| The user named no skill — just a need, in their own words | Ask once with `AskUserQuestion`. **No option is preselected.** |
| The user named a skill (`/peaks-code`, `/peaks-race-code`) | Ask once, with **the named lane preselected**: one Enter passes, and the other lane stays available. |
| The question has already been answered for this request | Do not ask again. |
| This session is already locked to a lane | Do not ask again. |

The phase rewrites the first two rows and nothing else. It is read from the tracked file `.peaks/race/lane-phase.json` and stated nowhere else in this file:

| `.peaks/race/lane-phase.json` says | Behaviour |
|---|---|
| `name-only` | **Do not ask.** An unnamed need runs the full workflow (`peaks-code`), and a named skill is respected. The question would be malformed: with the fast lane absent it carries a single answer, and `AskUserQuestion` requires two to four — do not re-add it "to be safe". |
| `offered-by-default` | The table above applies in full: ask even when a skill was named, with that one preselected, and the fast lane is an offered option. |

That file is **authoritative** and may hold exactly one key, `phase`, with exactly one of those two values. `src/services/race/lane-phase.ts` reads it and refuses anything else, and `tests/unit/skills/race-lane-phase-gate.test.ts` judges the value against the tracked evidence before this lane may be offered. Moving the phase means moving that one value, with the evidence behind it; leaving it at `offered-by-default` while its evidence fails turns that guard red.

**There is no silent lane.** `peaks-race-code` starts only on the user's word: they named it, or they picked it when asked. Never answer that question for them; hold there rather than choosing a lane on their behalf. **Mid-task, suggest; never re-ask:** when a task turns heavier than it looked, say so in one sentence and let the user keep going (a suggestion, not a popup or gate). What may take the fast lane and what "done" means are stated once in `../peaks-code/references/fast-lane-norm.md`.

## Hard contract — invoke IMMEDIATELY

When a workflow surfaces a human need (a sentence, ticket summary, voice note, a vague "I want X"), call `peaks-audit` BEFORE any other skill:

```text
need expressed  →  peaks audit goal  →  (user accepts goal)  →  peaks-prd  →  peaks-rd  →  peaks-qa
                       ▲
                       │
              you are here on first contact
```

Do not start PRD, RD or QA work on an unaudited need. The audit is what makes downstream skill boundaries verifiable.

## Sequence — first contact to handoff

1. **Input** — take the raw human need (a sentence, ticket summary, voice note, vague "I want X") as the audit input; write nothing yet.
2. **Audit** — call `auditGoal({ need }, llmRunner)`; it returns the validated `AuditGoalOutput` (all 6 dimensions).
3. **Persist** — write the approved object to `.peaks/_runtime/<sessionId>/audit-goal/<rid>.json`; this file is the handoff surface.
4. **Hand off** — pass that artifact path to `peaks-prd`; downstream roles read the same file rather than a chat transcript.

## Trigger conditions

Invoke `peaks-audit` when any of these is true:

- A human just expressed a software-development need and no accepted `proposedGoal` exists yet.
- A previous audit was rejected (a dimension missing, malformed JSON, or the user said "redo the audit").
- A drift detector (peaks-doctor, peaks-code) flagged that an in-flight slice lost its goal binding.
- The user typed `/peaks-audit` or said "audit this", "scope this", "what would this take", "is this a good idea".

Do NOT invoke peaks-audit when the user asks for a code review, a test run, or an operational go-live — those are downstream skills.

## Invocation

### Intended CLI form (L2.4 — not yet registered in `src/cli/commands/audit-commands.ts`)

```bash
peaks audit goal --need "<natural language description of the need>" --json
```

> **Deviation note:** only `peaks audit red-lines` and `peaks audit static` are registered as `peaks audit` subcommands today; `audit-goal` is **not yet wired** in `src/cli/commands/audit-commands.ts`. Callers reach the primitive through the TypeScript module below. The CLI registration is tracked separately and must not be conflated with the primitive.

### Service-layer form (authoritative, used today)

`peaks audit goal` wraps `auditGoal()` in `src/services/audit/audit-goal-service.ts`. Two integration paths exist:

**1. Direct TypeScript call** (used by `src/services/final-review/final-review-service.ts`, `src/services/slice/llm-arbitrator.ts`, `src/services/slice/multi-pass-orchestrator.ts`):

```typescript
import { auditGoal, IncompleteAuditError } from './services/audit/audit-goal-service.js';
import type { LlmRunner } from './services/audit/audit-goal-service.js';

try {
  const output = await auditGoal({ need }, llmRunner);
  // output is a fully validated AuditGoalOutput
} catch (err) {
  if (err instanceof IncompleteAuditError) {
    // code === 'INCOMPLETE_AUDIT'; autonomous work MUST NOT proceed — return to human
  }
  throw err;
}
```

**2. File-mediated handoff** (used by `final-review-service`): the approved goal is persisted at `.peaks/_runtime/<sessionId>/audit-goal/<rid>.json`, with the exact shape `AuditGoalOutput`. The writer is whatever upstream agent ran the audit.

## Output: `AuditGoalOutput`

`auditGoal()` returns a frozen object with EXACTLY these top-level fields (per `src/services/audit/audit-goal-types.ts`):

| Field | Type | Meaning |
|---|---|---|
| `summary` | `string` | 1–2 sentence restatement of the need. |
| `audit` | `readonly AuditDimension[]` | EXACTLY 6 entries, one per dimension. |
| `proposedGoal` | `string` | What success looks like for the work. |
| `successCriteria` | `readonly string[]` | Acceptance bullets QA can execute against. |
| `roughEffort` | `'small' \| 'medium' \| 'large' \| 'epic'` | T-shirt size, not hours. |
| `confidence` | `'high' \| 'medium' \| 'low'` | How certain the audit is of the need. |
| `rationale` | `string` | One paragraph tying findings to the proposed goal. |

Each `AuditDimension` has `dimension` (`correctness`, `completeness`, `scope`, `risks`, `alternatives`, `constraints`), `finding` (string) and `severity` (`info` | `concern` | `blocker`: healthy / suspicious / fatal). → see `references/6-dimensions.md`.

## One-shot accuracy (HARD contract)

The audit MUST be good enough that a human can accept the `proposedGoal` on the **first** review: `proposedGoal` is one sentence, not a paragraph; `successCriteria` are executable ("`peaks audit red-lines` exits 0", not "tests pass"); every dimension has a `severity` (`info` default, `concern` for things the human should weigh, `blocker` for unsafe-to-start); `rationale` ties findings to the goal in 3–6 sentences, no marketing; `roughEffort` is honest (say `large` if unsure); `confidence` is honest (say `low` if guessing).

If the audit comes back vague, re-prompt the LLM with the original `need` plus a reminder to be specific. Do not edit the audit output by hand — the service rejects malformed JSON or missing dimensions.

## Failure mode (BLOCKING — read before declaring a workflow started)

`auditGoal()` is the **unit of validation**. It rejects any LLM response that is not valid JSON, is missing any top-level field, or has an `audit` array not covering all 6 dimensions. When any triggers, the service throws `IncompleteAuditError` with `code === 'INCOMPLETE_AUDIT'`; autonomous work MUST NOT proceed on a partial audit.

- **Caller obligation** — on `IncompleteAuditError`, return the error to the human (or parent skill); do not retry silently, do not fill in the missing dimension yourself.
- **Runner unavailable — fallback** — if `auditGoal()` fails because the LLM runner is unavailable -> stop and ask the person for a one-sentence goal; record it with `confidence: 'low'` and never invent a missing dimension.
- **Downstream obligation** — `peaks-prd`, `peaks-rd`, `peaks-qa` MUST check that an accepted `AuditGoalOutput` exists before starting; if absent, refuse and route back to `peaks-audit`.

## NOT for — when to skip peaks-audit

Each bullet is a **STOP** signal. Do not delete or rewrite an accepted goal artifact in place: a replacement needs a fresh acceptance pick from the person.

- **The user has already accepted a goal** — do not re-audit; route to `peaks-prd` or `peaks-rd` directly.
- **The need is a refactor with no behavior change** — do not run the full 6-dim audit; route to `peaks-rd` with a `refactor-only` flag.
- **The need is operational (go-live, rollback, rotate secret)** — do not use the audit primitive; use `peaks-doctor` or a runbook skill.
- **Mid-slice goal drift** — re-trigger `peaks-audit` to re-bind the goal, then continue; never update the goal in place silently.

## References

| File | Coverage |
|---|---|
| `references/6-dimensions.md` | Per-dimension definition, severity rules, examples. |

Standards: this skill participates in Loop Engineering; the shared red lines it honors (RL-1 Human-NL-Choice-Only, RL-8 domain boundary) live at `.peaks/standards/loop-engineering-guidelines.md`.

## Output contract

- Produces: `.peaks/_runtime/<sessionId>/audit-goal/<rid>.json` holding the frozen `AuditGoalOutput`
- Format: JSON object with required fields `summary` (string), `audit` (array of 6 dimensions), `proposedGoal` (string), `successCriteria` (string array), `roughEffort` (string), `confidence` (string), `rationale` (string)
- Validate: check the service accepts exactly 6 `audit` entries and the file carries `proposedGoal` and executable `successCriteria`
