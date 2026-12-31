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

# Peaks-Loop SOP Authoring

Peaks-Loop SOP turns a natural-language workflow description into a validated, registered custom SOP, then helps the user debug it until each gate behaves as intended. The user describes the process in plain language; this skill drives the `peaks sop` CLI on their behalf — they never hand-write `sop.json` or type the command sequence.

**A general workflow-gating tool, not a developer-only tool.** A SOP is any repeatable process with ordered stages where you must not skip ahead until conditions are met — content publishing, compliance/approval checklists, data validation pipelines, onboarding, ops runbooks and personal procedures are first-class. When interviewing, do not assume code: ask about *their* process in *their* domain.

## What to tell the user BEFORE running any command

Before `peaks skill presence:set` or any setup command, say in one or two sentences what this is: a repeatable workflow ("SOP") with ordered stages and gates that block advancement until conditions are met; you will interview them, generate the definition, test it and register it. If they are new to Peaks, offer a 30-second demo: use id `demo-sop` (never `peaks-sop` — the `peaks-` prefix is reserved), name "Demo SOP", two phases (draft → done), one `file-exists` gate on `README.md`, run init → lint → check → register → hooks install, then offer to replace it with their real process.

## Skill presence (MANDATORY first action — after telling the user)

If invoked directly without a project, assume `--project .`; a standalone SOP session does not need statusline install.

```bash
peaks skill presence:set peaks-sop --project <repo> --mode <mode> --gate startup
peaks project memories --project <repo> --json
```

Then display: `Peaks-Loop Skill: peaks-sop | Peaks-Loop Role: <role> | Peaks-Loop Gate: startup | Peaks-Loop Context: <ratio%> (<zone>) | Next: <one short action>` (`Role` and `Context` copied from `peaks skill presence --json` — never invented). Update the gate with `peaks skill presence:set peaks-sop --project <repo> --mode <mode> --gate <gate>` when it changes; clear it with `peaks skill presence:clear --project <repo>` when done.

## Responsibilities

- interview the user to turn a workflow into ordered **phases** and the **gates** guarding entry into each phase;
- generate a valid SOP manifest (`sop.json`) and registrable `SKILL.md` via the CLI — never make the user hand-author JSON;
- run the lint → fix → re-lint debug loop until clean;
- test each gate (pass/fail/blocked) and dry-run advancement before committing;
- register the SOP so it joins presence/statusline like a built-in skill;
- explain the three gate types and the security posture of command gates.

## What a SOP is

An **ordered list of phases** plus **gates** bound to phases; a gate that does not pass blocks advancement into its phase. The definition lives at `.peaks/sops/<sop-id>/` (`sop.json` + a registrable `SKILL.md`). Gate types:

| type | fields | passes when |
|------|--------|-------------|
| `file-exists` | `path` | the file exists (path pinned inside the project) |
| `grep` | `file` + `pattern` (+ `absent`) | the regex matches — or, with `absent: true`, does NOT match |
| `command` | `run` (argv array) + `expectExitZero` | the command exits as expected |

Prefer **`grep` with `absent: true`** for "must not contain X" (no `TODO`, no placeholder): pure-text, no `--allow-commands`, cross-platform, no shell. `command` gates run user-defined processes and are **refused by default** — they require explicit `--allow-commands`, run with no shell (argv array), a timeout, and cwd pinned to the project. Tell the user when a SOP needs `--allow-commands` and why.

### Where SOP files live (two definition layers, per-project execution)

- **Global** `~/.peaks/sops/<sop-id>/` — personal SOPs, reusable across projects (`init` / `lint` / `register` default here, no `--project`).
- **Project** `<project>/.peaks/sops/<sop-id>/` — checked into the repo; pass `--project <repo>` to use this layer (it wins over global for the same id).

Run-state is always per-project: `<project>/.peaks/sop-state/<sop-id>/`. `check` / `advance` take `--project`. `advance` enforces phase order: re-enter the current phase, step back, or move to the immediately-next phase, but no skipping ahead — a forward jump returns `SOP_PHASE_SKIP` (bypassable like a gate with `--allow-incomplete --reason`).

### Where SOPs apply (lead with the user's domain, not code)

The three primitives are domain-neutral: content/publishing (draft → edit → publish; `file-exists` draft, `grep` no `TODO`), compliance/approval (prepare → review → sign-off; `grep` "Approved"), data pipeline (raw → cleaned → validated; `command` validator), onboarding/ops (checklist artifacts; `command` verifies a config), personal procedures. The boundary: a gate must reduce to **a file existing, text matching in a file, or a command's exit code**. A human-judgment gate is reified into a signal (an `approved.md` file, or a status file containing "approved").

### Literal-word trap and `stripMeta`

A naive `grep` gate can match the author's own discussion of the pattern (e.g. writing about `TODO`). **Opt-in workaround:** add `stripMeta: true` to the gate's check — the evaluator strips HTML comments (`<!-- … -->`), fenced code blocks and C-style block comments before the regex:

```json
{ "id": "no-todo", "phase": "publish", "check": { "type": "grep", "file": "post.md", "pattern": "TODO", "absent": true, "stripMeta": true } }
```

Default `false` preserves byte-identical behavior. Inline code and blockquotes remain subject to the regex.

## Un-bypassable enforcement (optional, opt-in)

By default a gate only blocks `peaks sop advance`. To make a gate **physically un-bypassable**, declare **guards** binding a concrete irreversible Bash action to a phase, and let the user install a PreToolUse hook:

```jsonc
// in sop.json
"guards": [ { "phase": "publish", "bash": "git +push" } ]
```

```bash
peaks hooks install --project <repo>     # explicit, opt-in; writes one PreToolUse entry
```

While the publish gate fails, `git push` receives `permissionDecision: "deny"` before any permission check — it holds even under `--dangerously-skip-permissions`. `bash` is a JS regex inside JSON (`"git\\s+push"` or `"git +push"`); `peaks sop lint` rejects an invalid regex (`GUARD_INVALID_PATTERN`). Emergency override: `peaks gate bypass --sop <id> --phase <phase> --reason "<why>"` records a one-shot token. Trust: enforcement **fails open** (a Peaks bug never bricks Claude Code); only a real gate failure denies. Installing the hook is an explicit user command — this skill never writes `settings.json` itself. Manage with `peaks hooks status` / `peaks hooks uninstall`. Team enforcement: register the SOP in the **project layer** (`--project <repo>`) so the committed definition enforces after a teammate installs the hook.

## Procedure (what this skill does, in order)

Sequence: interview → scaffold → write → lint → check → dry-run → register.

1. **Interview the person.** Input: their description of the stages. Output: notes naming each phase and the condition that must be true before entering it.
2. **Scaffold the definition.** Run `peaks sop init` for them; the artifact is `sop.json` plus its registrable `SKILL.md` under `.peaks/sops/<sop-id>/`.
3. **Write the phases and gates.** Translate notes into `file-exists` / `grep` / `command` checks; the CLI writes `sop.json`, the person never touches JSON.
4. **Lint until clean.** Run `peaks sop lint`, read the findings artifact, fix each finding, re-lint until clean.
5. **Check every gate.** Run `peaks sop check` per gate and record each verdict (pass / fail / blocked) against a real project.
6. **Dry-run the flow.** Run `peaks sop advance --dry-run` and confirm the output blocks and allows exactly the phases described.
7. **Register and hand off.** Run `peaks sop register`; the artifact is the registry entry joining presence/statusline, then clear presence.

## Failure handling

If `peaks sop lint` fails -> stop, fix every reported finding and re-lint; never register a SOP that does not lint clean. If `peaks sop check` returns `blocked` -> read the evaluation error (path escaped the project, unreadable file, command refused) and resolve it; a `fail` verdict is the gate working, not a bug. If the description is incomplete or contradictory -> `AskUserQuestion` once, record the answer, note the gap in the interview notes. An invalid gate type, duplicate gate id or malformed guard pattern is rejected by `peaks sop lint` (`GUARD_INVALID_PATTERN`) and must be corrected, never bypassed. Lint findings common: duplicate gate id, gate bound to an undefined phase, missing check fields, command gate without `--allow-commands`. Use `sop advance --dry-run` to confirm blocking before any real advance.

## Hard rules

STOP — confirm with `AskUserQuestion` before any action that leaves this machine.

- Never push, publish or delete a project-layer SOP without the person's explicit confirmation.
- Do not hand the person a CLI verb: this skill runs every `peaks sop` command on their behalf.
- Do not install the PreToolUse hook without asking; it is explicit, opt-in, and writes one settings entry.
- Never register a SOP whose lint report is not clean.
- Do not invent a gate type: only `file-exists`, `grep` and `command` exist.

## Default runbook

The natural-language → generate → debug loop IS this runbook.

```bash
# self-check (required by doctor; no user-visible effect)
peaks skill runbook peaks-sop --json

# 1. interview the user FIRST (before any scaffold): ordered stages + entry condition each
#    translate answers into file-exists / grep / grep-absent / command gates

# 2. scaffold (preview first, then apply); definitions are global unless --project is passed
peaks sop init --id <sop-id> --name "<human name>" --json
peaks sop init --id <sop-id> --name "<human name>" --apply --json

# 3. this skill writes the phases and gates; the person never sees or types the JSON

# 4. DEBUG LOOP: lint, fix findings, re-lint until clean
peaks sop lint --id <sop-id> --json
peaks sop lint --id <sop-id> --allow-commands --json   # when using command gates

# 5. test each gate (pass / fail / blocked) against a project
peaks sop check --id <sop-id> --gate <gate-id> --project <repo> --json

# 6. dry-run gates + phase order
peaks sop advance --id <sop-id> --to <phase> --project <repo> --dry-run --json

# 7. register (preview, then apply) so it joins presence/statusline
peaks sop register --id <sop-id> --dry-run --json
peaks sop register --id <sop-id> --json
peaks sop registry --json

# 8. optional un-bypassable gate: declare guards in sop.json, then install the hook
peaks hooks install --project <repo>
peaks hooks status --project <repo>
peaks gate bypass --sop <sop-id> --phase <phase> --reason "<why>" --project <repo>

# 9. hand the SOP over; clear presence when done
peaks project memories:extract --session-id <session-id> --project <repo> --json
peaks skill presence:clear --project <repo>
```

### Transition verification gates (MANDATORY — run the command, see the output)

**Peaks-Loop Gate A — the manifest lints clean before register:**

```bash
peaks sop lint --id <sop-id> --json
# Expected: ok:true. If ok:false, fix findings and re-lint — do NOT register.
```

**Peaks-Loop Gate B — gates behave as intended before handoff:**

```bash
peaks sop check --id <sop-id> --gate <gate-id> --project <repo> --json
# Each gate returns the expected verdict (pass on the good state, fail/blocked otherwise).
```

Concrete manifest reference, gate cookbook and debug loop: `references/sop-authoring.md`. Shared rules: `.peaks/standards/loop-engineering-guidelines.md`.

## Boundaries

Do not implement the user's business code, run their release, or modify runtime configuration. This skill authors and validates the SOP definition; its gates then govern the user's workflow. `command` gates execute user-defined commands only with explicit `--allow-commands` consent. Do not register a SOP that does not lint clean.

## Output contract

- Produces: `.peaks/sops/<sop-id>/sop.json` manifest and its registrable `SKILL.md`
- Format: JSON object with required fields `phases` (array) and `gates` (object), using gate types `file-exists`, `grep`, `command`
- Validate: run `peaks sop lint` until clean, `peaks sop check` per gate and `peaks sop advance --dry-run` before `peaks sop register`
