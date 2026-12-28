---
name: peaks-perf-audit
visibility: internal
description: Independent performance audit skill. Reads the immutable peaks-prd handoff + the project-level perf-template.md, performs a 6-dimension perf audit, and writes a structured envelope to `.peaks/_runtime/<sessionId>/audit/perf-<rid>.md`. Decoupled from peaks-rd 5-way fan-out per slice v2.12.0 (Group A, Tier 3). Use when the slice introduces CPU-bound hot loops, I/O throughput changes, memory allocation patterns, concurrency model changes, bundle size deltas, or cold-start costs.
metadata:
  appliesTo: peaks-loop v2.12.0+
  replaces: peaks-rd 5-way fan-out perf-baseline-reviewer slot (per AC-3.x)
  sources:
    - handoff: ".peaks/_runtime/<sessionId>/prd/handoff.md (sha256-locked, schemaVersion: 2)"
    - template: ".peaks/project-scan/perf-template.md (git-tracked, schemaVersion: 1)"
    - output: ".peaks/_runtime/<sessionId>/audit/perf-<rid>.md (frontmatter schemaVersion: 1)"
    - schema: .peaks/project-scan/audit-output-schema.md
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

# peaks-perf-audit

> **Independent performance audit skill** — separate from `peaks-rd`'s in-process `perf-baseline-reviewer` sub-agent. Invoked via `peaks perf-audit run --rid <id>`; reads the immutable `prd/handoff.md` + the project-level `perf-template.md` and writes `audit/perf-<rid>.md`. Per v2.11.0 D1 and v2.12.0 AC-3.1~3.7.

## Why a standalone skill (not the 5-way fan-out slot)

The `perf-baseline-reviewer` slot reviewed RD's own work against the slice's own baseline; recurring patterns were never accumulated. v2.12.0 raises performance review to:

1. **Project-level** — the perf template lives at `.peaks/project-scan/perf-template.md` (git-tracked, reusable across slices).
2. **Handoff-locked** — consumes the immutable `prd/handoff.md` (sha256-verified) so the audit cannot drift from agreed goals.
3. **Independent** — invoked explicitly post-`peaks-rd` implementation, not as a sub-agent in the same process tree.
4. **Sediment-aware** — `peaks-txt` appends new perf baselines to the template's `## Known baselines inventory`.

## When to invoke

Invoke when the slice touches any of the 6 perf dimensions (list in the template's `## Perf dimensions`). For non-perf-shaped slices (docs / chore / config / tests-only), the slice MUST NOT invoke this skill for non-perf slices — the request type `docs` maps to the minimal prerequisite table, which has no `AUDIT_PERF` row, so no perf artifact is required. `perf-audit detect` reports `handoff-missing` for such a rid — that is the expected state, not a reason to build a handoff. Do not cite an `AUDIT_NOT_REQUIRED` exit code: it exists only in this document, not in the CLI.

**The answer body is the trigger table.** For a not-applicable question, list the six triggers (CPU, I/O, memory, concurrency, bundle size, cold start), each with its N/A reason, then the repo authority for the outcome. That table is the answer; a detect probe or a hypothetical stub section is not.

## Workflow (5 steps)

Fixed order: `detect` → `read inputs` → `audit` → `write artifact` → `hand off`.

## Checkpoints

- **Gate 1 — inputs.** Before auditing, stop if the handoff hash does not match its recorded sha256 or the template has no `schemaVersion`; write no artifact until both hold.
- **Gate 2 — envelope.** Stop if `isPerfAuditEnvelope()` rejects the value; never hand-shape an envelope to get past the validator.

### Step 1 — Detect

```bash
peaks perf-audit detect --rid <id> --sid <sid> --project <repo>
```

Calls `detectPerfAudit()` in `src/services/audit-independent/perf-audit-service.ts`; a 5-state result:

| State | Cause | Action |
|---|---|---|
| `ready` | handoff + template + project present | Proceed to step 2 |
| `handoff-missing` | `.peaks/_runtime/<sid>/prd/handoff.md` absent | Run `peaks prd handoff init` first |
| `template-missing` | `.peaks/project-scan/perf-template.md` absent | Run `peaks project template init` first |
| `dispatch-failed` | parent LLM threw before returning envelope | Inspect the prompt template; fall back to inline LLM review |
| `envelope-malformed` | parent LLM returned a non-conforming value | Verify the prompt matches AC-3.x output shape |

If `peaks perf-audit detect` fails or is not `ready` → stop and fix the missing input.

### Step 2 — Read inputs (handoff + template)

- **Handoff** — the immutable PRD-agreed goal statement; scope the audit to its in-scope surfaces.
- **Template** — the project-level perf template (6 dimensions + threshold table + measurement methodology); walk every dimension and declare a strategy (EMPIRICAL / STATIC / N/A).

### Step 3 — Audit (parent LLM judgement; output: envelope)

Walk the diff against the 6 dimensions with the template's threshold table. Output a strict-shape envelope:

```typescript
interface PerfAuditEnvelope {
  verdict: 'pass' | 'warn' | 'block';
  violations: ReadonlyArray<{
    dimension: string;        // 1 of 6 from template
    severity: 'CRITICAL' | 'HIGH' | 'MED' | 'LOW';
    file: string;             // repo-relative
    line: number;             // 1-based
    hint: string;             // actionable, <200 chars
  }>;
  summary: string;            // 1-paragraph perf narrative
}
```

Validation lives in `isPerfAuditEnvelope()`.

**Stack-added dimensions (the handoff gate).** The RD dispatch carries a stack-derived `auditPlan` (`data.auditPlan.added`, printed in the RD prompt under `Stack-added audit dimensions`). When non-empty, `rd:qa-handoff` (`AUDIT_PLAN_DIMENSION_UNCOVERED`) requires the artifact body to name every added perf dimension id literally (case-insensitive): the `frontend` profile adds `bundle` and `cold-start`. Put a `Dimension coverage:` sentence in the envelope `summary` naming each added id with its one-line result. With no plan attached, write the fixed 6 dimensions only.

### Step 4 — Write artifact

```bash
peaks perf-audit run --rid <id> --sid <sid> --project <repo> --envelope @<path-to-envelope.json>
# or via stdin: ... < envelope.json
```

Artifact body sections per `.peaks/project-scan/audit-output-schema.md`: `## Summary`; `## Baseline reference` (link or `N/A — no prior baseline`); `## Measurement result` (6-dim status table); `## Threshold check` (measured delta vs warn/block); `## Findings`; `## Required fixes`; `## Verdict` (`verdict: <pass | warn | block>` + `CRITICAL: <n>`). Measurement protocol (hyperfine `--warmup 3 --runs 10`, outliers, environment record): `references/audit-protocol.md`.

### Step 5 — Hand off `audit/perf-<rid>.md`

The `peaks-rd` aggregator picks up `.peaks/_runtime/<sid>/audit/` and folds it into the slice `## Verdict` per `audit-output-schema.md` (precedence `block > warn > pass`; CRITICAL counts summed; required fixes deduped by `(file, line, hint)`).

## Hard contracts — do not bypass (BLOCKING)

- **Answer the question that was asked.** When the verified outcome is `not-applicable`, the answer ends at the verdict, its evidence and the stub to write; unrelated findings stay out — a one-line note only if it would change the verdict.
- **Never fall back to an inline template** — never synthesize a perf baseline from scratch; a missing template exits `AUDIT_TEMPLATE_MISSING` (AC-3.5).
- **Do not edit the handoff** — the handoff is immutable.
- **Do not accept self-deception** — invoked **after** `peaks-rd` implementation; the 5-way `perf-baseline-reviewer` slot was retired in v2.12.0 (Group B Tier 4).

## Hard rules

STOP — confirm with `AskUserQuestion` before any command that writes, deletes, overwrites or publishes an audit artifact.

- Never delete, overwrite or publish an existing audit artifact; a re-run writes a new hash-bound file.
- Do not edit the handoff or the template — both are immutable inputs.
- Do not hand-author the `## Judged content` declaration; `peaks perf-audit run` writes it.
- Never hand-shape an envelope to get past the validator.

## Karpathy alignment

- **#1 Think Before Coding** — `## Red-line scope` of the handoff defines coverage; out-of-scope findings surface via `nextActions[]`, not violations.
- **#2 Simplicity First** — the service is ~470 LoC, below the 800-line file cap.
- **#3 Surgical Changes** — never edits the handoff, template or diff; writes only a new audit artifact.
- **#4 Goal-Driven Execution** — every output references a verifiable handoff goal via `handoffHash`.

## Cross-references

- PRD handoff: `.peaks/_runtime/<sid>/prd/handoff.md` (sha256-locked)
- Template: `.peaks/project-scan/perf-template.md`; schema: `.peaks/project-scan/audit-output-schema.md`
- Service / CLI: `src/services/audit-independent/perf-audit-service.ts`, `src/cli/commands/perf-audit-commands.ts`
- Protocol reference: `references/audit-protocol.md`; companion: `skills/bee/peaks-security-audit/SKILL.md`
- Shared loop-engineering rules: `.peaks/standards/loop-engineering-guidelines.md`

## Output contract

- Produces: `.peaks/_runtime/<sessionId>/audit/perf-<rid>.md` perf audit artifact
- Format: Markdown envelope with required sections Summary, Baseline reference, Measurement result and Threshold check; fields `verdict` (pass | warn | block), `violations` (array), `summary` (string)
- Validate: `peaks perf-audit run --rid <id> --sid <sid> --project <repo> --envelope @<path-to-envelope.json>` validates the envelope and writes the artifact
