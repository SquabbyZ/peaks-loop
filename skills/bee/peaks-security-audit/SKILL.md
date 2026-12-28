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

> **Independent security audit skill** — separate from `peaks-rd`'s in-process security-reviewer sub-agent. Invoked via `peaks security-audit run --rid <id>`; reads the immutable `prd/handoff.md` + the project-level `security-template.md` and writes `audit/security-<rid>.md`. Per v2.11.0 D1 and v2.12.0 AC-2.1~2.8.

## Why a standalone skill (not the 5-way fan-out slot)

The `security-reviewer` slot reviewed RD's own work on a per-slice basis. v2.12.0 raises security review to:

1. **Project-level** — the threat model lives at `.peaks/project-scan/security-template.md` (git-tracked, reviewable in PRs, reusable).
2. **Handoff-locked** — consumes the immutable `prd/handoff.md` (sha256-verified) so the audit cannot drift from agreed goals.
3. **Independent** — invoked explicitly post-`peaks-rd` implementation, not as a sub-agent in the same process tree.
4. **Sediment-aware** — `peaks-txt` appends new threat patterns to the template's `## Known risks inventory`.

## When to invoke

Invoke when the slice touches any of the 8 threat model dimensions (list in the template's `## Threat model dimensions`). For non-security-shaped slices (pure docs / chore / config), the slice MUST NOT invoke this skill — `security-audit run` exits with `AUDIT_NOT_REQUIRED` (AC-2.6).

## Workflow (5 steps)

Sequence: detect → read inputs → audit → write artifact → hand off.

### Step 1 — Detect (mirrors `detectEcc` in `src/services/code-review/ecc-bridge.ts`)

```bash
peaks security-audit detect --rid <id> --sid <sid> --project <repo>
```

Calls `detectSecurityAudit()` in `src/services/audit-independent/security-audit-service.ts`. A 5-state result:

| State | Cause | Action |
|---|---|---|
| `ready` | handoff + template + project present | Proceed to step 2 |
| `handoff-missing` | `.peaks/_runtime/<sid>/prd/handoff.md` absent | Run `peaks prd handoff init` first |
| `template-missing` | `.peaks/project-scan/security-template.md` absent | Run `peaks project template init` first |
| `dispatch-failed` | parent LLM threw before returning envelope | Inspect the prompt template; fall back to inline LLM review with a degradation note |
| `envelope-malformed` | parent LLM returned a non-conforming value | Verify the prompt matches the AC-2.x output shape |

If `peaks security-audit detect` fails or is not `ready` → stop and fix the missing input; do not audit against a stale or missing handoff.

### Step 2 — Read inputs (handoff + template)

Read both via the service (`readAndVerifyHandoff` / `readSecurityTemplate`; null on missing or sha256 mismatch):

- **Handoff** — the immutable PRD-agreed goal statement; the audit scopes itself to the in-scope surfaces named in `## Goals` + `## Acceptance criteria`. Never edited by this skill.
- **Template** — the project-level threat model (8 dimensions + OWASP Top-10 anchors); walk every dimension and mark each `clean` / `risk` / `critical` / `n/a (with rationale)`.

### Step 3 — Audit (parent LLM judgement; output: envelope)

Walk the diff against the 8 dimensions with the template's OWASP Top-10 anchors. When the change touches an Agent loop, tool/MCP server, memory/knowledge store or prompt boundary, also walk `references/agent-and-mcp-security.md` (six-layer defense, MCP Server re-check, six automated acceptance cases) — evidence for the same 8-dimension envelope, not a separate verdict. Output a strict-shape envelope:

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

Validation lives in `isSecurityAuditEnvelope()`; the service **rejects** a non-conforming envelope without writing an artifact — re-emit until it passes.

**Stack-added dimensions (the handoff gate).** The RD dispatch carries a stack-derived `auditPlan` (`data.auditPlan.added`, printed in the RD prompt under `Stack-added audit dimensions`). When non-empty, `rd:qa-handoff` (`AUDIT_PLAN_DIMENSION_UNCOVERED`) requires the artifact body to name every added dimension id literally (case-insensitive): `cli` adds `path-traversal`, `command-injection`, `fs-trust`; `frontend` adds `xss`, `csp`; `backend` adds `owasp`, `sql-injection`, `authz`. Put a `Dimension coverage:` sentence in the envelope `summary` naming each added id with a one-line finding (e.g. `Dimension coverage: command-injection — array args, no shell; path-traversal — id validated before join; fs-trust — read-only, no writes`). With no plan attached, write the 8 dimensions only.

### Step 4 — Write artifact

The service renders the envelope to markdown and writes `.peaks/_runtime/<sid>/audit/security-<rid>.md` (atomic tmp+rename).

```bash
peaks security-audit run --rid <id> --sid <sid> --project <repo> \
  --judged <path> [<path>...] --envelope @<path-to-envelope.json>
# or pipe the envelope via stdin: ... < envelope.json
```

`--judged` is **required**; omitting it refuses the run with `declaration-missing` and writes nothing. Name the paths this audit actually judged: the CLI records each content hash in the artifact and `rd:qa-handoff` re-hashes them, so a declared path edited afterwards refuses the transition. Declare what you judged, not what you touched.

#### Where the audit loop terminates (BLOCKING discipline)

Any later edit to a judged path — including a comment-only edit — invalidates the audit and the transition refuses until it is re-run. Nothing in the CLI can bound the loop; the skill must:

1. **Freeze `src/` before the audit.** The audit is the **last** producer step, not a mid-slice reviewer.
2. **A re-run is required, never optional.** No hand-editing of `## Judged content` is a substitute (written by `run`; hand-authoring fails §11.1).
3. **Record remaining findings as accepted residuals** with the reason; do not spend a second audit on comment text.
4. **Fix everything the re-run will judge in one pass**, then run the audit once more → the final `audit/security-<rid>.md` artifact. Two audits are the normal ceiling; a third means the freeze step was skipped.

Artifact body sections per `.peaks/project-scan/audit-output-schema.md`: `## Summary`; `## Threat model coverage` (8-dim status table); `## Findings` (severity tag); `## Required fixes`; `## Recommended`; `## Verdict` (`verdict: <pass | warn | block>` + `CRITICAL: <n>`).

### Step 5 — Hand off `audit/security-<rid>.md`

The `peaks-rd` aggregator picks up `.peaks/_runtime/<sid>/audit/` and folds it into the slice `## Verdict` per `audit-output-schema.md`: precedence `block > warn > pass`; CRITICAL counts summed; required fixes deduped by `(file, line, hint)`; reject if `handoffHash` ≠ canonical.

## Hard contracts (BLOCKING)

- **No fall-back to inline template** — never synthesize a threat model from scratch; a missing template exits `AUDIT_TEMPLATE_MISSING` (AC-2.5).
- **No edits to the handoff** — the handoff is immutable; surface inconsistencies via `nextActions[]`, never by editing it.
- **No self-deception** — invoked **after** `peaks-rd` implementation, not during; the 5-way `security-reviewer` slot is retired in v2.12.0 (Group B Tier 4).

## Hard rules

STOP — confirm with `AskUserQuestion` before any command that writes, deletes, overwrites or publishes an audit artifact.

- Never delete, overwrite or publish an existing audit artifact; a re-run writes a new hash-bound file.
- Do not edit the handoff or the template — both are immutable inputs.
- Do not hand-author the `## Judged content` declaration; `peaks security-audit run` writes it.
- Never accept a finding as a residual without recording the reason.
- Do not skip `--judged`: omitting it refuses the run with `declaration-missing`.

## Karpathy alignment

- **#1 Think Before Coding** — `## Red-line scope` of the handoff defines coverage; out-of-scope findings go to `nextActions[]`.
- **#2 Simplicity First** — the service is ~440 LoC, below the 800-line file cap.
- **#3 Surgical Changes** — never edits the handoff, template or diff; writes only a new audit artifact.
- **#4 Goal-Driven Execution** — every output references a verifiable handoff goal via `handoffHash`.

## Cross-references

- PRD handoff: `.peaks/_runtime/<sid>/prd/handoff.md` (sha256-locked)
- Template: `.peaks/project-scan/security-template.md`; schema: `.peaks/project-scan/audit-output-schema.md`
- Service / CLI: `src/services/audit-independent/security-audit-service.ts`, `src/cli/commands/security-audit-commands.ts`
- Agent/MCP checklist: `references/agent-and-mcp-security.md`; protocol reference: `references/audit-protocol.md`
- Companion: `skills/bee/peaks-perf-audit/SKILL.md` (symmetric structure)
- Shared loop-engineering rules: `.peaks/standards/loop-engineering-guidelines.md`

## Output contract

- Produces: `.peaks/_runtime/<sid>/audit/security-<rid>.md` security audit artifact
- Format: Markdown envelope with required sections Summary, Threat model coverage, Findings, Required fixes and Verdict; fields `verdict` (pass | warn | block), `violations` (array) and `summary` (string)
- Validate: check `peaks security-audit run --rid <id> --sid <sid> --project <repo> --judged <path>` validates the envelope and writes the artifact
