---
name: peaks-security-audit
visibility: internal
description: Independent security audit skill. Reads the immutable peaks-prd handoff + the project-level security-template.md, performs an OWASP Top-10 + 8-dimension threat model audit, and writes a structured envelope to `.peaks/_runtime/<sessionId>/audit/security-<rid>.md`. Decoupled from peaks-rd 5-way fan-out per slice v2.12.0 (Group A, Tier 2). Use when the slice introduces authn/authz, secrets, input validation, path/filesystem trust, SQL/NoSQL injection, XSS/content injection, dependency supply chain, or external API surface changes.
metadata:
  appliesTo: peaks-loop v2.12.0+
  replaces: peaks-rd 5-way fan-out security-reviewer slot (per AC-2.x)
  sources:
    - handoff: ".peaks/_runtime/<sessionId>/prd/handoff.md (sha256-locked, schemaVersion: 2)"
    - template: ".peaks/project-scan/security-template.md (git-tracked, schemaVersion: 1)"
    - output: ".peaks/_runtime/<sessionId>/audit/security-<rid>.md (frontmatter schemaVersion: 1)"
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

# peaks-security-audit

> **Independent security audit skill** — separate from `peaks-rd`'s
> in-process security-reviewer sub-agent. The skill is invoked explicitly
> via `peaks security-audit run --rid <id>` and reads the immutable
> `prd/handoff.md` + the project-level `security-template.md` to produce
> a structured `security-<rid>.md` artifact. Per v2.11.0 D1 (immutable
> handoff) and v2.12.0 AC-2.1~2.8.

## Why a standalone skill (not the 5-way fan-out slot)

The `security-reviewer` slot in `peaks-rd`'s 5-way fan-out was a
**self-deceiving** review (RD reviews its own work, on a per-slice
basis, every slice paying the same token cost). v2.12.0 raises
security review to:

1. **Project-level** — the threat model lives at `.peaks/project-scan/security-template.md`
   (git-tracked, reviewable in PRs, reusable across slices).
2. **Handoff-locked** — the audit consumes the immutable `prd/handoff.md`
   (sha256-verified) so the audit cannot drift from the agreed goals.
3. **Independent** — invoked explicitly post-`peaks-rd` implementation,
   not as a sub-agent in the same process tree.
4. **Sediment-aware** — `peaks-txt` appends new threat patterns to the
   template's `## Known risks inventory` at session end.

## When to invoke

Invoke this skill when the slice touches any of the 8 threat model
dimensions (full list in the template's `## Threat model dimensions`).
For non-security-shaped slices (pure docs / chore / config), the slice
MUST NOT invoke this skill — the `security-audit run` CLI exits with
`AUDIT_NOT_REQUIRED` (per AC-2.6).

## Workflow (5 steps)

Sequence: detect → read → audit → write → hand off.

### Step 1 — Detect (mirrors `detectEcc` from `src/services/code-review/ecc-bridge.ts`)

```bash
peaks security-audit detect --rid <id> --sid <sid> --project <repo>
```

Calls `detectSecurityAudit()` in `src/services/audit-independent/security-audit-service.ts`.
Returns a 5-state result:

| State | Cause | Action |
|---|---|---|
| `ready` | handoff + template + project all present | Proceed to step 2 |
| `handoff-missing` | `.peaks/_runtime/<sid>/prd/handoff.md` absent | Run `peaks prd handoff init` first |
| `template-missing` | `.peaks/project-scan/security-template.md` absent | Run `peaks project template init` first |
| `dispatch-failed` | parent LLM threw before returning envelope | Inspect prompt template; fall back to inline LLM review (degradation note) |
| `envelope-malformed` | parent LLM returned non-conforming value | Verify the skill prompt matches AC-2.x output shape |

### Step 2 — Read inputs (handoff + template)

Read both inputs via the service (returns null on missing or sha256
mismatch — see `readAndVerifyHandoff` / `readSecurityTemplate`):

- **Handoff** — the immutable PRD-agreed goal statement. The audit
  scopes itself to the in-scope surfaces named in the handoff's
  `## Goals` + `## Acceptance criteria`. The handoff is **not** edited
  by this skill.
- **Template** — the project-level threat model (8 dimensions + OWASP
  Top-10 anchors). The audit walks every dimension and marks each as
  `clean` / `risk` / `critical` / `n/a (with rationale)`.

### Step 3 — Audit (parent LLM judgement)

The parent LLM (this skill) walks the diff against the 8 dimensions,
applying the OWASP Top-10 anchors from the template. When the change touches an
Agent loop, tool/MCP server, memory/knowledge store or prompt boundary, also walk
`references/agent-and-mcp-security.md` (six-layer defense, MCP Server re-check and the
six automated acceptance cases); its checklist is evidence for the same 8-dimension
envelope, not a separate verdict. Output is a strict-shape envelope:

```typescript
interface SecurityAuditEnvelope {
  verdict: 'pass' | 'warn' | 'block';
  violations: ReadonlyArray<{
    dimension: string;        // 1 of 8 from template
    severity: 'CRITICAL' | 'HIGH' | 'MED' | 'LOW';
    file: string;             // repo-relative or absolute
    line: number;             // 1-based
    hint: string;             // actionable, <200 chars
  }>;
  summary: string;            // 1-paragraph risk narrative
}
```

Validation lives in `isSecurityAuditEnvelope()` in the service. The
service **rejects** non-conforming envelopes without writing an artifact;
the skill MUST re-emit the envelope until it passes validation.

**Stack-added dimensions (the handoff gate).** The RD dispatch carries a stack-derived
`auditPlan` (`data.auditPlan.added`, also printed in the RD prompt under `Stack-added audit
dimensions`). When it is non-empty, the `rd:qa-handoff` gate (`AUDIT_PLAN_DIMENSION_UNCOVERED`)
requires the artifact body to name every added dimension id literally (case-insensitive
substring): `cli` adds `path-traversal`, `command-injection`, `fs-trust`; `frontend` adds
`xss`, `csp`; `backend` adds `owasp`, `sql-injection`, `authz`. Put a `Dimension coverage:`
sentence in the envelope `summary` naming each added id with its one-line finding — for
example `Dimension coverage: command-injection — array args, no shell; path-traversal — id
validated before join; fs-trust — read-only, no writes.` This sits on top of the fixed 8
dimensions; with no plan attached, write the 8 dimensions only.

### Step 4 — Write artifact

The service renders the envelope to markdown and writes to
`.peaks/_runtime/<sid>/audit/security-<rid>.md` (atomic tmp+rename).

```bash
peaks security-audit run --rid <id> --sid <sid> --project <repo> \
  --judged <path> [<path>...] \
  --envelope @<path-to-envelope.json>
# or pipe the envelope via stdin
peaks security-audit run --rid <id> --sid <sid> --project <repo> \
  --judged <path> [<path>...] < envelope.json
```

`--judged` is **required**, and omitting it refuses the run with `declaration-missing` without
writing anything. Name the paths this audit actually judged: the CLI records each one's content
hash in the artifact, and `rd:qa-handoff` re-hashes them, so a declared path edited afterwards
refuses that transition. **Declare what you judged, not what you touched** — the check can tell
that a declared path moved, and it cannot tell that an undeclared one did.

#### Where the audit loop terminates (BLOCKING discipline)

The content-hash binding is intentional: **any** later edit to a judged path — including a
comment-only edit — invalidates the audit, and the transition refuses until the audit is re-run.
That is the correct behaviour, and it is also an unbounded loop if the audit's own findings are
fixed after it runs: fixing a finding edits a judged path, which invalidates the audit, whose
re-run can surface the next finding. Nothing in the CLI can bound this; the skill must:

1. **Freeze `src/` before the audit.** The audit is the **last** producer step, not a mid-slice
   reviewer. Do not run it, then edit code, then run it again by default.
2. **A re-run is required, never optional.** After a post-audit edit, the artifact is stale — the
   transition will refuse, and no hand-editing of `## Judged content` is a substitute (the
   declaration is written by `run`, and hand-authoring it fails §11.1).
3. **Record the remaining findings as accepted residuals.** A finding that survives the frozen
   diff is a decision, not a blocker: put it in the backlog / handoff residuals with the reason it
   was accepted. Do not spend a second audit on comment text.
4. **If a finding must be fixed, fix everything the re-run will judge in one pass,** then run the
   audit exactly once more. Two audits are the normal ceiling for a slice; a third means the
   freeze step was skipped. The output is the final `security-<rid>.md` artifact.

The artifact body has the required sections per `.peaks/project-scan/audit-output-schema.md`:

- `## Summary` — 1-paragraph narrative
- `## Threat model coverage` — 8-dim status table
- `## Findings` — bullet list with severity tag
- `## Required fixes` — actionable bullets
- `## Recommended` — optional improvements
- `## Verdict` — block: `verdict: <pass | warn | block>` + `CRITICAL: <n>`

### Step 5 — Hand off

The `peaks-rd` aggregator picks up the artifact from
`.peaks/_runtime/<sid>/audit/` and folds it into the slice's overall
`## Verdict` per the aggregation rules in `audit-output-schema.md`:

1. Verdict precedence: `block` > `warn` > `pass`.
2. CRITICAL counts summed, recorded in the handoff artifact.
3. Required fixes deduped by `(file, line, hint)`.
4. Handoff hash consistency: reject if `handoffHash` ≠ canonical.

## Hard contracts (BLOCKING)

- **No fall-back to inline template** — the skill never synthesizes a
  threat model from scratch. If the template is missing, the CLI exits
  with `AUDIT_TEMPLATE_MISSING` (per AC-2.5).
- **No edits to the handoff** — the skill reads the handoff as
  immutable. Any inconsistency must be surfaced via `nextActions[]`
  in the detect result, not by editing the handoff.
- **No self-deception** — the skill is invoked **after** `peaks-rd`
  implementation, not during. The 5-way fan-out's `security-reviewer`
  slot is retired in v2.12.0 (Group B Tier 4).

## Hard rules

STOP — confirm with AskUserQuestion before any command that writes, deletes or publishes.

- Never delete, overwrite or publish an existing audit artifact; a re-run writes a new hash-bound file.
- Do not edit the handoff or the template — both are immutable inputs.
- Do not hand-author the `## Judged content` declaration; `peaks security-audit run` writes it.
- Never accept a finding as a residual without recording the reason.
- Do not skip `--judged`: omitting it refuses the run with `declaration-missing`.

## Cross-references

- PRD handoff: `.peaks/_runtime/<sid>/prd/handoff.md` (sha256-locked)
- Template: `.peaks/project-scan/security-template.md` (git-tracked)
- Schema: `.peaks/project-scan/audit-output-schema.md`
- Service: `src/services/audit-independent/security-audit-service.ts`
- CLI: `src/cli/commands/security-audit-commands.ts`
- Tests: none — the unit suite for the service was dropped in `f17aa377`.
- Companion: `skills/bee/peaks-perf-audit/SKILL.md` (symmetric structure)
- Agent and MCP security checklist: `references/agent-and-mcp-security.md`
- Guidelines: `.peaks/standards/loop-engineering-guidelines.md` — the shared loop-engineering rules this skill follows

## Karpathy alignment

- **#1 Think Before Coding** — `## Red-line scope` of the handoff
  defines what the audit covers. The skill surfaces out-of-scope
  findings as `nextActions[]` rather than silently expanding scope.
- **#2 Simplicity First** — the service is ~440 LoC, well below the
  800-line file cap. No speculative features.
- **#3 Surgical Changes** — the skill does not edit the handoff, the
  template, or the diff under audit. It only writes a new audit artifact.
- **#4 Goal-Driven Execution** — every audit output references a
  verifiable handoff goal via the `handoffHash` field.

## L2 surface reference (post rid-l2-extended)

For slices that touch the L2 surface, the canonical CLIs are (STOP — these are primitives; the LLM runs them on the person's behalf):
- `peaks worktree {spawn,renew,list,gc,lease-status,release}` — lease lifecycle (Part 1-2)
- `peaks sub-agent dispatch --isolation worktree|container` — auto-spawns a lease (Part 2.C + Part 8 contract)
- `peaks container {spawn,release}` — L4 container runtime (Part 12, docker)
- `peaks lease-metrics [--rate] [--all-sessions]` — per-kind counts + leak rate (Part 4-5)
- `peaks lease-stats` — project-wide summary (Part 6)
- `peaks cron {init,list,run}` + `peaks cron-scheduler start` — periodic lease gc (Part 14-15)
- `peaks audit red-lines --project .` — 119 catalog red-lines / 86+ cli-backed enforcers / 0 prose-only (Part 13)

Verify the surface (no need to re-derive):
1. `peaks audit red-lines --project .` reports `proseOnly: 0` for any shipped L2 surface.
2. `peaks lease-metrics --rate` after a clean run reports `estimatedLeaked: 0`.
3. `peaks worktree list` returns 0 active leases after a clean run.

## Output contract

- Produces: `.peaks/_runtime/<sid>/audit/security-<rid>.md` security audit artifact
- Format: Markdown envelope with required sections Summary, Threat model coverage, Findings, Required fixes and Verdict; fields `verdict` (pass | warn | block), `violations` (array) and `summary` (string)
- Validate: check `peaks security-audit run --rid <id> --sid <sid> --project <repo> --judged <path>` validates the envelope and writes the artifact
