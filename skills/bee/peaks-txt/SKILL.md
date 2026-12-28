---
name: peaks-txt
description: |
  Context and knowledge role for Peaks-Loop (LLM-only internal role; not user-invocable.
  Triggered by peaks-code via `peaks sub-agent dispatch --role txt`.)
  Use when a workflow needs context capsules, role-specific context slices, decision records,
  assumptions, discarded options, staleness checks, lessons, or reusable project memory.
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

# Peaks-Loop TXT

Peaks-Loop TXT compresses workflow context into portable, role-specific artifacts: handoff capsules, context slices, decision records, lessons and reusable project memory.

## Skill presence (MANDATORY first action)

**Sub-agent guard (F29).** When `peaks-code` dispatches this skill as a sub-agent, do NOT call `peaks skill presence:set` — `peaks-code` owns the presence lease. Use the parent's session id and return the compact result envelope.

Before any analysis or tool call, immediately run:

```bash
peaks skill presence:set peaks-txt --project <repo> --mode <mode> --gate startup
peaks statusline install --project <repo>   # first run only; idempotent
peaks project memories --project <repo> --json --kind <project|decision|convention|rule|reference|feedback|module|lesson|bug|investigation|technical-pattern|project-rule|design|handoff|session-handoff|project-todo|publish-closure|project-closure|slice-closure|slice-pilot-findings|sediment>
```

Display the skill header from `peaks skill presence --json` facts (`data.role`, `data.context.ratioPct`, `data.context.action`) — never invent them. Update with `--gate <gate>` as gates change; run `peaks skill presence:clear --project <repo>` when the role ends.

## Responsibilities

- generate context capsules and role-specific slices for PRD, RD, QA, UI and SC;
- record decisions, assumptions, discarded options and staleness conditions;
- archive lessons from refactor slices and reusable skill-usage habits;
- sediment stable business concepts into business knowledge.

## Artifact boundary vs PRD / UI / RD / QA / SC

TXT is intentionally not a `peaks request <role>` role (do not invoke `peaks request init --role txt`; the CLI rejects it). Artifacts live one level up:

- session lessons: `.peaks/_runtime/<session-id>/txt/skill-usage-lessons.md`
- capsules: `.peaks/_runtime/<session-id>/txt/<role>-capsule.md` or `.peaks/_runtime/<session-id>/txt/handoff.md`

Cross-link from a capsule to the request artifacts instead of duplicating their content. TXT never edits code; it consumes other roles' artifacts and CLI reports.

## Compaction-safe outputs

End with a short structured capsule; prefer links and paths over narrative.

**Handoff capsule template:**

```markdown
## Handoff: <request-id>
- **Mode:** code | assisted | swarm | strict
- **Status:** complete | blocked | return-to-rd
- **Artifacts:** PRD `.peaks/_runtime/<sessionId>/prd/requests/<rid>.md`; UI `ui/design-draft.md`; RD `rd/requests/<rid>.md`; QA `qa/test-cases/<rid>.md`; SC `sc/change-control/<rid>.md`
- **Standards delta:** CLAUDE.md: <status>; .claude/rules/: <status>
- **Observability:** `observability: slices=N success=N fail=N` (omit zero counts; `observability: no events yet` when empty)
- **Open questions:** <list or "none">
- **Next action:** <one concrete step>
```

**Skill-usage lesson template:**

```markdown
## Lesson: <one-line summary>
- **Why:** <what happened>
- **Affected skills:** peaks-rd, peaks-qa
- **Rule:** <how future workflows should apply this>
- **Stable for memory:** yes | no
```

Design context (when `design/` exists): record the contract version and latest `design check` verdict for the request in the capsule. STOP — `design/` is tracked product truth; runtime evidence under `.peaks/_runtime/` is not committed.

## Project memory guidance

When an artifact contains reusable project facts or LLM-discovered runtime lessons, mark only the stable extract with the block below. STOP — never put secrets or transient state in this block.

```markdown
<!-- peaks-memory:start -->
title: Short project memory title
kind: project | decision | convention | rule | reference | feedback | module | lesson | bug | investigation | technical-pattern | project-rule | design | handoff | session-handoff | project-todo | publish-closure | project-closure | slice-closure | slice-pilot-findings | sediment
---
Stable memory body.
<!-- peaks-memory:end -->
```

The `lesson` kind is for runtime observations the LLM made during work (e.g. "this project's antv6 Drawer uses `size` not `width`"); lessons load as `HOT` in every future RD preflight. The primary write target is `.peaks/memory` via `peaks memory extract --project <path> --artifact <artifact> --apply` (omit `--apply` to preview). Never embed secrets, credentials, private customer data, non-exportable business data or transient debug notes.

## Missing artifact handling

1. **No artifacts at all** — if `peaks request list` returns nothing → fall back to a minimal capsule with mode, date and "no artifacts produced yet"; never fabricate paths.
2. **Partial artifacts** — mark missing slots `(not yet produced)`; the capsule still helps resumption.
3. **Paths found but files gone** — verify with `ls <path>` before linking; mark `(path broken)` instead of linking dead paths.

Never block TXT completion on missing upstream artifacts — record what exists, not what should exist.

## Business-knowledge sediment step

When a session surfaces a stable business concept (an architectural decision, locked design choice, approved naming convention, hard rule), sediment it into `.peaks/project-scan/business-knowledge.md` so the next `peaks-prd` brainstorm sees it.

- Format: YAML frontmatter `schemaVersion: 1` plus a markdown table with `BusinessConcept` rows (concept, definition, sourceRid, decidedAt, evidence).
- CLI path: `appendBusinessConcept` in `src/services/prd/project-scan-sediment.ts`; idempotent on `(concept, sourceRid)` — same tuple skips, new sourceRid appends, a new concept appends, an absent file is created with the concept as first row.
- Sediment: architectural decisions, hard rules, naming conventions, scope boundaries, slice lessons. Not: secrets, transient debug notes, session-specific context, anything in `.peaks/_runtime/<sid>/txt/`.

## Default runbook

Use this sequence when TXT compresses an in-flight workflow into a portable capsule.

1. Confirm runbook integrity: `peaks skill runbook peaks-txt --json`.
2. Inventory per-role artifacts: `peaks request list --project <repo> --json` and `peaks request show <request-id> --role rd --project <repo> --json` → capsule inputs.
3. Snapshot cross-role context: `peaks project dashboard --project <repo> --json`; `peaks codegraph status --project <repo>` is optional evidence.
4. Write the handoff capsule `.peaks/_runtime/<sessionId>/txt/handoff.md` (template above) with a `## Handoff` section.
5. Embed `<!-- peaks-memory:start -->` blocks for stable facts, then run `peaks memory extract --project <repo> --artifact .peaks/_runtime/<sessionId>/txt/handoff.md --apply --json` → `.peaks/memory` entries.
6. Clear presence with `peaks skill presence:clear --project <repo>`.

```bash
# 5. Embed stable facts inside the capsule body, then extract (--apply is REQUIRED)
#    STOP — stable facts only; no secrets, no transient state.
#    <!-- peaks-memory:start -->
#    title: Short project memory title
#    kind: project | decision | convention | rule | reference | feedback | module | lesson | bug | investigation | technical-pattern | project-rule | design | handoff | session-handoff | project-todo | publish-closure | project-closure | slice-closure | slice-pilot-findings | sediment
#    ---
#    Stable memory body. Concrete facts only — no secrets, no transient state.
#    <!-- peaks-memory:end -->
grep -c "peaks-memory:start" .peaks/_runtime/<sessionId>/txt/handoff.md || true
peaks memory extract --project <repo> --artifact .peaks/_runtime/<sessionId>/txt/handoff.md --apply --json
```

### Memory block embedding rule (BLOCKING — read before writing the handoff)

Every capsule MUST run the scan for stable facts:

- If the count is 0 AND the session surfaced a stable fact (architectural decision, stack constraint, naming convention, approved refactor, API pattern, hard rule from RD/QA review) → go back and embed at least one `<!-- peaks-memory:start -->` block before declaring TXT complete; skipping it is a workflow violation.
- If the count is 0 AND no stable fact surfaced → still run `peaks memory extract --apply` so the artifact state stays consistent (a no-op write).
- If the count is >= 1 → `--apply` writes one markdown per block whose target name the store does not already hold, then regenerates `index.json`. A block whose name already exists is **skipped, not overwritten**, with one `warnings[]` line per skipped block. Read `warnings[]` and compare `writtenFiles` with `plannedWrites` before reporting completion; `writtenFiles` shorter than `plannedWrites` with `warnings: []` is not success.

This is the skill-side half of **Skill is primary, CLI is auxiliary**: the LLM decides what is stable and embeds blocks; the CLI persists atomically. If `peaks memory extract --apply` fails → fix the artifact and re-run before declaring completion.

### Transition verification gates (MANDATORY — run the command, see the output)

**Peaks-Loop Gate A — after writing the handoff capsule:**
```bash
find .peaks/_runtime/<sessionId>/txt/ -type f | sort
# Empty output → STOP, write the capsule first. Do not clear skill presence.
```

## Sub-agent context and skill-usage capture

**Large tool output (> 2 KB) MUST NOT be dumped into the orchestrator's context** — use `--summary` or write to a file and read selectively (`skills/peaks-code/references/context-governance.md` §G0). As TXT reducer, consume the dispatch record's `artifactMetas[]` and the shared entries (`<role>.completed`, `<role>.found-blocker`) — both dispatcher-mediated — and summarize them in the slice-close handoff.

Skill-usage capture: when a workflow reveals a reusable habit, orchestration preference, artifact convention or repeated failure mode, write it to `.peaks/_runtime/<session-id>/txt/skill-usage-lessons.md` with lesson, why, affected skills, how to apply it and whether it is stable for `.peaks/memory` extraction.

## Hard rules (never)

STOP — confirm with `AskUserQuestion` before committing, publishing, deleting, removing or releasing any artifact or memory entry.

- Never fabricate artifact paths; mark a missing upstream path `(path broken)`.
- Do not embed secrets, credentials, private customer data or non-exportable business data.
- Do not commit, publish or sync capsules unless the user or active profile explicitly authorizes it; do not delete or overwrite memory entries.
- Never edit code; TXT consumes artifacts and CLI reports only.

## References

`references/context-capsule.md` (capsule contents, memory kinds and provenance), `references/artifact-contracts.md`. External methods (`mattpocock/skills` handoff / to-issues / write-a-skill; claude-mem / context-mode) are inspected reference material only — inspect upstream skill content before applying any method; they never replace authoritative TXT artifacts. Loop-engineering red lines: `.peaks/standards/loop-engineering-guidelines.md` (RL-1, RL-8).

## Output contract

- Produces: `.peaks/_runtime/<sessionId>/txt/skill-usage-lessons.md` and role capsules `txt/<role>-capsule.md` (plus `txt/handoff.md`)
- Format: Markdown capsule with required sections Handoff, Mode, Status, Artifacts and Next action; fields `mode` (string), `status` (string), `artifacts` (array), `nextAction` (string)
- Validate: check the capsule sections are non-empty and run `grep -c "peaks-memory:start"` before `peaks memory extract --apply`, following `.peaks/standards/loop-engineering-guidelines.md`
