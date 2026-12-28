---
name: peaks-sc
description: |
  Source control, sync, and change-control role for Peaks-Loop (LLM-only internal role;
  not user-invocable. Triggered by peaks-code via `peaks sub-agent dispatch --role sc`.)
  Use when a workflow needs change impact, artifact retention, commit boundaries,
  GitHub artifact repository pointers, sync state, or rollback evidence.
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

# Peaks-Loop SC

Peaks-Loop SC records how product, RD, QA, code, and artifacts move together: change impact, commit boundaries, artifact retention, sync state and rollback evidence.

## Skill presence (MANDATORY first action)

**Sub-agent guard (F29).** When `peaks-code` dispatches this skill as a sub-agent, do NOT call `peaks skill presence:set` — `peaks-code` owns the presence lease. Return the compact result envelope instead.

Before any analysis or tool call, immediately run:

```bash
peaks skill presence:set peaks-sc --project <repo> --mode <mode> --gate startup
peaks statusline install --project <repo>   # first run only; idempotent
peaks project memories --project <repo> --json
```

**STOP** before acting on a memory that records an outward status change; filter with `--kind <project|decision|convention|rule|reference|feedback|module|lesson|bug|investigation|technical-pattern|project-rule|design|handoff|session-handoff|project-todo|publish-closure|project-closure|slice-closure|slice-pilot-findings|sediment>`. Display the skill header from `peaks skill presence --json` facts (`data.role`, `data.context.ratioPct`, `data.context.action`) — never invent them. Update with `--gate <gate>` as gates change; run `peaks skill presence:clear --project <repo>` when the role ends.

## Responsibilities

- produce change-impact artifacts and record commit boundaries;
- ensure intermediate artifacts are retained locally first;
- track artifact repository pointers when external sync or git retention is explicitly authorized;
- record sync state and rollback points.

## Scope directory (slice 10 — read scopeDir from envelope)

The canonical scope dir for this request is `envelope.data.scopeDir` (absolute path). Write all change-id-scoped files under that path; **NEVER** construct paths like `.peaks/_runtime/<sessionId>/...` from frontmatter — the CLI already resolved it.

## Slice planning first step

The first step in slice planning (before commit-boundary derivation) is `peaks-slice-decompose` to produce a v2 topology — the input to every later SC step (impact, retention, boundary). See `skills/peaks-slice-decompose/SKILL.md`.

## Mandatory per-request artifact

Every SC invocation writes a change-control record at `.peaks/_runtime/<sessionId>/sc/change-control/<rid>.md` linking:

- impact evidence (`peaks sc impact` output);
- retention evidence (`peaks sc retention` output);
- validation result (`peaks sc validate` output);
- boundary record (`peaks sc boundary` output).

Code reads this record before declaring the workflow complete.

## Commit boundary derivation

STOP — confirm with `AskUserQuestion` before any commit, merge, push or release; explicit user authorization is required.

**Primary — OpenSpec available:** when `openspec/changes/<id>/tasks.md` exists, `peaks openspec to-rd <id> --project <repo> --json` returns `commitBoundaries[]`, one entry per tasks.md heading. Default to one commit per heading; each commit message references the change-id and the section heading. Diffs outside any todo → surface as out-of-scope before closing SC.

**Fallback — OpenSpec missing:** if `peaks openspec to-rd` fails → group the RD request slice spec and `git diff --stat` by module or feature area, one commit per group, and record that boundaries came from git diff, not OpenSpec.

Concrete rules: `references/openspec-commit-boundaries.md`.

## Refactor role and artifact retention

Each refactor slice leaves a traceable local boundary under `.peaks/_runtime/<session-id>/` by default; a git commit boundary with code + PRD/RD/QA/TXT artifacts only when the user or active profile explicitly authorizes it. Project `.peaks/memory` is the primary durable memory source; at approved checkpoints `peaks memory sync --project <path> --workspace <artifact-workspace> --apply` backs it up into the artifact repository workspace — the backup is not a second writable memory source. Reference: `references/artifact-retention.md`. gstack `Ship → Reflect` concepts inform boundary checkpoints only; never create PRs, merge, deploy or mutate shared state without authorization.

## Default runbook

SC never edits code or tests; it records boundary evidence through the Peaks-Loop CLI.

1. Confirm runbook integrity: `peaks skill runbook peaks-sc --json`.
2. Derive commit boundaries: `peaks openspec to-rd <change-id> --project <repo> --json` → `commitBoundaries[]` (git diff fallback above).
3. Inventory artifacts: `peaks artifacts status --project <repo> --json` and `peaks artifacts workspace --workspace <session-id> --json` → artifact list.
4. Record impact: `peaks sc impact --change-id <change-id> --module <module> --file <path> --json` → impact record.
5. Record retention: `peaks sc retention --slice-id <slice-id> --prd <prd-path> --rd <rd-path> --qa <qa-path> --json` → retention record; validate with `peaks sc validate --slice-id <slice-id> --json`.
6. Record the boundary: `peaks sc boundary --slice-id <slice-id> --artifact <artifact-path> --code <code-file> --json` → boundary record.
7. Sync memory and artifacts only with explicit authorization (`--apply`); otherwise keep evidence local. Clear presence with `peaks skill presence:clear --project <repo>`.

### Transition verification gates (MANDATORY — run the command, see the output)

**Peaks-Loop Gate A — after impact + retention + validate + boundary:**
```bash
ls .peaks/_runtime/<sessionId>/sc/change-control/<rid>.md
# "No such file" → STOP, write the change-control record first.
```

**Peaks-Loop Gate B — before declaring SC complete:**
```bash
git log --oneline -5
# No recent commit referencing the change-id/slice-id → STOP; re-run steps 3-6.
```

## Hard rules — what SC must not do

STOP — confirm with `AskUserQuestion` before committing, pushing, merging, deploying, deleting or releasing anything.

- **Never implement code or test logic**; SC records boundary evidence only and hands code work to the owning role.
- **Never commit, push, merge or deploy** without explicit user authorization; the default is a local boundary under `.peaks/_runtime/<session-id>/`.
- **Do not edit another role's artifact**; link to it in the change-control record instead.
- **Do not delete a retention artifact** to save space; retention evidence is the point of the record.
- **Do not create GitHub repositories** directly from the skill body; the person or an already-authorized CLI profile creates them.

## References

`references/artifact-retention.md`, `references/openspec-commit-boundaries.md`. Shared loop-engineering rules: `.peaks/standards/loop-engineering-guidelines.md` (RL-1 Human-NL-Choice-Only, RL-8 domain boundary).

## Output contract

- Produces: `.peaks/_runtime/<sessionId>/sc/change-control/<rid>.md` change-control record
- Format: Markdown record with required sections Impact, Retention, Validation and Boundary; fields `commitBoundaries` (array) and `evidence` (path)
- Validate: check `peaks sc validate --slice-id <slice-id> --json` passes and the record links impact, retention, validation and boundary evidence
