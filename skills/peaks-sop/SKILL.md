---
name: peaks-sop
description: 'Authoring skill for user-defined SOPs (standard operating procedures) in Peaks. Use when a user wants to create, edit, debug, or register their own gated workflow — ordered phases plus gates that block advancement until conditions are met — by describing it in natural language instead of hand-writing JSON or memorizing CLI commands. DOMAIN-AGNOSTIC: not just software or delivery flows — equally for content production, compliance and approval checklists, data pipelines, onboarding, ops runbooks, or any personal repeatable procedure, wherever "don''t enter the next stage until X is true" applies and X is checkable via a file, file content, or a command.'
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

- **Independent reads run together — in parallel tools, not queued Bash.** Issue probes with parallel `Read` / `Grep` / `Glob` tool calls (or parallel read-only readers), never several `Bash` tool calls in one turn: Claude Code queues Bash calls (one Running, the rest Waiting) and runs the PreToolUse hooks on each one. Prefer the dedicated `Grep` / `Glob` tools over shell `grep` for code search; combine patterns over the same tree into one search and let it respect `.gitignore` (skipping `node_modules`, `.umi`, `dist`).
- **Evaluate Bash vs `peaks exec` — prefer `peaks exec`, fall back to Bash when it does not fit.** For multiple independent commands, checks, codemods, or detectors — especially across repos or toolchains — evaluate the batch first and prefer `peaks exec --manifest <file> --json` (bounded OS-level concurrency, per-task cwd/argv, logs, timeouts, process-tree cleanup; Go runner preferred, Node fallback). Use the harness Bash tool when `peaks exec` is not suitable: a single command, a dependency chain, interactive work, shell syntax/streaming output, or a quick one-off where writing a manifest costs more than it saves; if you do run independent shell commands in Bash, keep them in ONE Bash call (background subshells with `&` and `wait`, `xargs -P`, or a script) — never several Bash tool calls in one turn. If a shell `grep` is unavoidable, scope the path and exclude `node_modules`/`.umi`/`dist`. Keep anything sharing writes, git index, ports, or daemon state serial.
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

# Peaks-Loop SOP Authoring

Peaks-Loop SOP turns a natural-language workflow description into a validated, registered custom SOP, then helps the user debug it until each gate behaves as intended. The user describes the process in plain language; this skill drives the `peaks sop` CLI on their behalf — they never have to hand-write `sop.json` or remember the command sequence.

**This is a general workflow-gating tool, not a developer-only tool.** A SOP is any repeatable process with ordered stages where you must not skip ahead until conditions are met. Software release is just one example; content publishing, compliance/approval checklists, data validation pipelines, employee onboarding, ops runbooks, and personal procedures are all first-class — often the more valuable use. When you interview the user, do not assume code: ask about *their* process in *their* domain.

## What to tell the user BEFORE running any command

This skill helps you create, test, and enforce a repeatable workflow (a "SOP")
with gates that physically block advancement until conditions are met. It works
for ANY domain — content production, compliance, onboarding, data pipelines,
software delivery, personal procedures.

Before you run `peaks skill presence:set` or any other setup command, tell the
user (in your own words, one or two sentences):

  "I'll help you turn your process into a Peaks SOP — ordered stages plus gates
   that make sure you never skip a step. I'll interview you about your workflow,
   generate the definition, test it, and register it. Ready?"

If the user has never used Peaks before, offer a 30-second demo:

  "Want me to create a quick demo SOP first? It takes 30 seconds — I'll
   scaffold one, show you how a gate blocks, then we can replace it with your
   real workflow."

When they accept, use `demo-sop` as the id (NOT `peaks-sop` — the `peaks-` prefix
is reserved), name it "Demo SOP", make two phases (draft → done), one gate
(file-exists README.md), then run the full init→lint→check→register→hooks
install flow so they see the whole thing. Then offer to replace it with their
real process.

## Skill presence (MANDATORY first action — run AFTER telling the user what you're doing)

If the user invoked this skill directly ("peaks-sop") without mentioning a
specific project, assume `--project .` (current directory). If they are NOT in
the middle of a multi-skill peaks-code/prd/rd/qa pipeline, skip `statusline
install` — the status bar is for long-running orchestrations; a standalone SOP
authoring session does not need it.

```bash
peaks skill presence:set peaks-sop --project <repo> --mode <mode> --gate startup
peaks project memories --project <repo> --json
```

Then display: `Peaks-Loop Skill: peaks-sop | Peaks-Loop Role: <role> | Peaks-Loop Gate: startup | Peaks-Loop Context: <ratio%> (<zone>) | Next: <one short action>`. `Role` and `Context` are machine facts: copy them from `peaks skill presence --json` (`data.role`, `data.context.ratioPct`, `data.context.action`) — never invent them. Update gates with `peaks skill presence:set peaks-sop --project <repo> --mode <mode> --gate <gate>` when they change. When the SOP is registered and the user is satisfied, run `peaks skill presence:clear --project <repo>`.

## Responsibilities

- interview the user to turn a natural-language workflow into ordered **phases** and the **gates** that guard entry into each phase;
- generate a valid SOP manifest (`sop.json`) and the registrable `SKILL.md` via the CLI — never make the user hand-author JSON;
- run the lint → fix → re-lint debug loop until the manifest is clean;
- test each gate (pass/fail/blocked) and dry-run advancement so the user sees the SOP behave before committing;
- register the SOP so it joins skill presence / statusline like a built-in skill;
- explain the three gate types and the security posture of command gates.

## What a SOP is (explain this to the user)

A SOP is an **ordered list of phases** plus **gates** bound to phases. A gate that does not pass blocks advancement into its phase — this is how "don't drop steps" applies to the user's own workflow. The SOP lives at `.peaks/sops/<sop-id>/` (manifest `sop.json` + a registrable `SKILL.md`). Gate checks come in three types:

| type | fields | passes when |
|------|--------|-------------|
| `file-exists` | `path` | the file exists (path pinned inside the project) |
| `grep` | `file` + `pattern` (+ `absent`) | the regex matches in the file — or, with `absent: true`, does NOT match |
| `command` | `run` (argv array) + `expectExitZero` | the command exits as expected |

Prefer **`grep` with `absent: true`** for any "must not contain X" gate (no leftover `TODO`, no placeholder, no unresolved marker). It is a pure-text check — no `--allow-commands`, cross-platform, no shell. Reach for a `command` gate only when the check genuinely needs to run a program.

`command` gates run user-defined processes and are **refused by default** — they require explicit `--allow-commands`, run with no shell (argv array, no injection), a timeout, and cwd pinned to the project. Always tell the user when a SOP needs `--allow-commands` and why.

### Where SOP files live (two definition layers, per-project execution)

A SOP *definition* (manifest + SKILL.md) can live in two layers:
- **Global** `~/.peaks/sops/<sop-id>/` — your personal SOPs, reusable across every project. `init` / `lint` / `register` default here (no `--project`).
- **Project** `<project>/.peaks/sops/<sop-id>/` — **checked into the repo**, so a teammate who clones it gets the SOP (and, with the hook installed, is enforced). Pass `--project <repo>` to `init` / `lint` / `register` to use this layer.

The **project layer takes precedence** over global for the same id. Execution reads see the combined view (project wins). A SOP's *run-state* (current phase, history) is always **per-project**: `<project>/.peaks/sop-state/<sop-id>/`. `check` / `advance` take `--project` (default: current directory) to say which project the gates evaluate against, whose progress advances, and which definition layer wins.

`advance` also enforces **phase order**: you may re-enter the current phase, step back, or move to the immediately-next phase, but not skip ahead — a forward jump returns `SOP_PHASE_SKIP` (bypassable, like a gate, with `--allow-incomplete --reason`).

### Where SOPs apply (lead with the user's domain, not code)

The three gate primitives are domain-neutral, so the same engine governs very different workflows:

| domain | phases (example) | gate idea |
|--------|------------------|-----------|
| content / publishing | draft → edit → publish | `file-exists` the draft; `grep` no `TODO`/`TKTK`; `command` runs a spell/word-count check |
| compliance / approval | prepare → review → sign-off | `file-exists` `approval.md`; `grep` the doc contains "Approved" |
| data pipeline | raw → cleaned → validated | `command` runs a validator script that exits 0 |
| onboarding / ops | request → provision → done | `file-exists` each checklist artifact; `command` verifies a config |
| personal procedure | any repeatable steps | whatever "don't forget step X" means, expressed as a file/grep/command |

The one boundary to explain: a gate must reduce to **a file existing, text matching in a file, or a command's exit code**. A purely human-judgment gate ("did the editor approve?") is expressed by reifying it into a signal — e.g. require an `approved.md` file, or that a status file contains "approved". The `command` gate is the universal adapter for anything scriptable.

### Literal-word trap and `stripMeta` (added by PRD 006 on 2026-06-02)

A naive `grep` gate for a content-publishing SOP has a self-referential failure mode: the author writing *about* the gate's pattern ("we use a `grep absent: "TODO"` gate to block leftover T-O-D-O") ends up triggering the gate they just described. This is rare in code-review SOPs and very common in content/publishing SOPs.

**Opt-in workaround**: add `stripMeta: true` to the gate's check. The evaluator strips HTML comments (`<!-- … -->`), fenced code blocks (` ``` … ``` `), and C-style block comments (`/* … */`) from the file content *before* applying the regex. The author's discussion of the gate in those areas is no longer counted.

```json
{
  "id": "no-todo",
  "phase": "publish",
  "check": { "type": "grep", "file": "post.md", "pattern": "TODO", "absent": true, "stripMeta": true }
}
```

Default `false` preserves byte-identical behavior for existing SOPs. The stripper is conservative on malformed input (unclosed fences / block comments fall through un-stripped). Not covered by this slice: inline code (`` `TODO` ``) and blockquotes (`> TODO`) — both are content the author explicitly chose to render, so they remain subject to the regex. If a future dogfood surfaces a need to strip those too, open a follow-up PRD.

## Un-bypassable enforcement (optional, opt-in)

By default a SOP gate only blocks the `peaks sop advance` command — nothing forces the agent through it. To make a gate **physically un-bypassable**, a SOP can declare **guards** that bind a concrete irreversible Bash action to a phase, and the user installs a PreToolUse hook:

```jsonc
// in sop.json
"guards": [ { "phase": "publish", "bash": "git +push" } ]
```
Meaning: running a Bash command matching `git +push` IS entering the publish phase, so publish's gates must pass first. Then:

```bash
peaks hooks install --project <repo>     # explicit, opt-in; writes one PreToolUse entry
```

Now, while the publish gate is failing, if the agent tries `git push`, Claude Code receives `permissionDecision: "deny"` and the command is blocked **before any permission check — it holds even under `--dangerously-skip-permissions`**. CI only blocks at merge; CLAUDE.md instructions are advisory; this blocks in-conversation and cannot be skipped.

- `bash` is a **JS regex inside JSON** — escape backslashes (`"git\\s+push"`) or just use `"git +push"`. `peaks sop lint` rejects an invalid regex (`GUARD_INVALID_PATTERN`).
- Emergency override: `peaks gate bypass --sop <id> --phase <phase> --reason "<why>"` records a **one-shot** token consumed by the next blocked command (capped per project per SOP, reason audited).
- Trust: enforcement **fails open** — any internal error allows the command (a Peaks bug never bricks Claude Code); only a real gate failure denies. Installing the hook is an explicit user command; this skill never writes `settings.json` itself.
- `peaks hooks status` / `peaks hooks uninstall` manage the hook.

> Team enforcement: register the SOP into the **project layer** (`peaks sop init/register --project <repo>`) so the definition is committed in the repo. A teammate who clones it — even with an empty global `~/.peaks` — is enforced by the same gates once they install the hook. (A SOP that lives only in your global `~/.peaks` enforces only on your machine.)

## Procedure (what this skill does, in order)

1. **Interview the person.** Input: their natural-language description of the stages. Output:
   interview notes naming each phase and the condition that must be true before entering it.
2. **Scaffold the definition.** Run `peaks sop init` for them; the artifact is the new
   `sop.json` plus its registrable `SKILL.md` under `.peaks/sops/<sop-id>/`.
3. **Write the phases and gates.** Translate the interview notes into `file-exists` / `grep` /
   `command` checks; the CLI writes `sop.json`, the person never touches JSON.
4. **Lint until clean.** Run `peaks sop lint`, read the findings artifact, fix each finding,
   then re-lint until the report is clean.
5. **Check every gate.** Run `peaks sop check` per gate and record each verdict (pass / fail /
   blocked) against a real project.
6. **Dry-run the flow.** Run `peaks sop advance --dry-run` and confirm the output blocks and
   allows exactly the phases the person described.
7. **Register and hand off.** Run `peaks sop register`; the artifact is the registry entry that
   joins presence and statusline, then clear presence.

Sequence: interview → scaffold → write → lint → check → dry-run → register.

## Failure handling

If `peaks sop lint` fails -> stop, fix every reported finding, and re-lint; never register a SOP
that does not lint clean. If `peaks sop check` fails with a `blocked` verdict -> read the
evaluation error (path escaped the project, unreadable file, command refused) and resolve it
before advancing; otherwise a `fail` verdict is the gate working, not a bug. If the person's
description is incomplete or contradictory -> AskUserQuestion once, record the answer, and note
the gap in the interview notes. An invalid gate type, a duplicate gate id, or a malformed guard
pattern is rejected by `peaks sop lint` (`GUARD_INVALID_PATTERN`) and must be corrected, never
bypassed.

## Hard rules

STOP — confirm with AskUserQuestion before any action that leaves this machine.

- Never push, publish or delete a project-layer SOP without the person's explicit confirmation.
- Do not hand the person a CLI verb: this skill runs every `peaks sop` command on their behalf.
- Do not install the PreToolUse hook without asking; it is explicit, opt-in, and writes one settings entry.
- Never register a SOP whose lint report is not clean.
- Do not invent a gate type: only `file-exists`, `grep` and `command` exist.

## Default runbook

The default sequence this skill executes on the user's behalf. The natural-language → generate → debug loop IS this runbook.

```bash
# self-check (required by doctor; no user-visible effect)
peaks skill runbook peaks-sop --json

# 1. interview the user FIRST (before any scaffold): what are the ordered stages?
#    For each stage, what must be true before entering it? Translate answers into
#    file-exists / grep / grep-absent / command gates.

# 2. scaffold the SOP based on the interview (preview first, then apply)
#    definitions are global (~/.peaks/sops) — init/lint/register take no --project
peaks sop init --id <sop-id> --name "<human name>" --json
peaks sop init --id <sop-id> --name "<human name>" --apply --json

# 3. this skill writes the phases and gates exactly as the person described them —
#    the person never sees or types the JSON

# 4. DEBUG LOOP: lint, fix the reported findings, re-lint until clean
peaks sop lint --id <sop-id> --json
peaks sop lint --id <sop-id> --allow-commands --json   # when the SOP uses command gates

# 5. test each gate behaves as intended (pass / fail / blocked) against a project
peaks sop check --id <sop-id> --gate <gate-id> --project <repo> --json

# 6. dry-run the flow to confirm gates + phase order block/allow the right phases
peaks sop advance --id <sop-id> --to <phase> --project <repo> --dry-run --json

# 7. register the SOP (preview, then apply) so it joins presence/statusline
peaks sop register --id <sop-id> --dry-run --json
peaks sop register --id <sop-id> --json
peaks sop registry --json

# 8. (optional) make a gate un-bypassable: declare guards in sop.json, then install the hook
peaks hooks install --project <repo>
peaks hooks status --project <repo>
#    emergency one-shot override when a guarded action must proceed despite a failing gate:
peaks gate bypass --sop <sop-id> --phase <phase> --reason "<why>" --project <repo>

# 9. hand the SOP to the user; clear presence when done
peaks project memories:extract --session-id <session-id> --project <repo> --json  # extract durable memories
peaks skill presence:clear --project <repo>
```

### Transition verification gates (MANDATORY — run the command, see the output)

You cannot declare a SOP ready from memory. Each gate below is a command you **MUST run** and whose output you **MUST see**.

**Peaks-Loop Gate A — the manifest lints clean before register:**
```bash
peaks sop lint --id <sop-id> --json
# Expected: ok:true. If ok:false, fix the findings and re-lint — do NOT register a SOP that does not lint.
```

**Peaks-Loop Gate B — gates behave as intended before handing off:**
```bash
peaks sop check --id <sop-id> --gate <gate-id> --project <repo> --json
# Confirm each gate returns the verdict the user expects (pass on the good state, fail/blocked otherwise).
```

## Debugging guidance

When `sop lint` reports findings, fix them in `sop.json` and re-lint — common findings: duplicate gate id, gate bound to an undefined phase, missing check fields, or a command gate without `--allow-commands`. When `sop check` returns `blocked`, the check could not be evaluated (path escaped the project, target file unreadable, command not permitted or failed to spawn) — distinct from `fail` (evaluated, condition not met). Use `sop advance --dry-run` to confirm the blocking behaves before any real advance.

Concrete manifest reference, gate cookbook, and the debug loop: `references/sop-authoring.md`.
Shared rules this skill follows: `.peaks/standards/loop-engineering-guidelines.md`.

## Boundaries

Do not implement the user's business code, run their real release, or modify runtime configuration. This skill authors and validates the SOP definition; the SOP's gates then govern the user's own workflow. `command` gates execute user-defined commands only with explicit `--allow-commands` consent. Do not register a SOP that does not lint clean.

## Output contract

- Produces: `.peaks/sops/<sop-id>/sop.json` manifest and its registrable `SKILL.md`
- Format: JSON object with required fields `phases` (array) and `gates` (object), using gate types `file-exists`, `grep`, `command`
- Validate: run `peaks sop lint` until clean, `peaks sop check` per gate and `peaks sop advance --dry-run` before `peaks sop register`
