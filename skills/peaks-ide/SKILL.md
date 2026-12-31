---
name: peaks-ide
description: Orchestrate peaks-loop's IDE-aware behavior (hooks + statusline + handle) for a user's specific IDE. Detects the current state (which IDE the user is on, what peaks has already installed), plans the install / switch / status / uninstall actions, and invokes the existing peaks CLI primitives. Triggers on `/peaks-ide`, "set up peaks for my IDE", "switch peaks to Trae", "what did peaks install", "uninstall peaks hooks". Sits between the user and `peaks hooks install` / `peaks statusline install` / `peaks hook handle` — those are the CLI primitives; this skill is the user-facing surface.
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

---

# Peaks-Loop IDE Setup (peaks-ide)

`peaks-ide` is the **user-facing surface** for everything peaks-loop does that is IDE-aware. It
introduces no new CLI commands: it orchestrates the existing primitives — `peaks hooks install`,
`peaks statusline install`, `peaks hook handle` — based on the user's intent and IDE
(dev-preference red line: skill is primary, CLI is auxiliary). The adapter registry
(`listAdapterIds()` via `IdeRegistry`) grows, so later IDEs (Cursor / Codex / Qoder / Tongyi
Lingma) are picked up automatically.

## Skill presence (MANDATORY first action)

```bash
peaks skill presence:set peaks-ide --project <repo> --mode <mode> --gate startup
peaks project memories --project <repo> --json  # load durable memory
```

`peaks <cmd> --project <path>` is the canonical project-root source; `process.env[adapter.envVar]`
(e.g. `CLAUDE_PROJECT_DIR`, `TRAE_PROJECT_DIR`) is the env-var override for auto-detect.

## Step 1: detect current state

Read, do not ask. Build a complete picture of the IDE environment before any AskUserQuestion.

```bash
peaks project dashboard --project <repo> --json        # registered adapters + dashboard
ls -la <repo>/.claude 2>/dev/null && echo "claude-code detected"
ls -la <repo>/.trae 2>/dev/null && echo "trae detected"
peaks hooks status --project <repo> --json 2>/dev/null
peaks statusline status --project <repo> --json 2>/dev/null
```

Hooks live in `<root>/.claude/settings.json` (Claude Code) or `<root>/.trae/settings.json` (Trae).
Compose a 1–2 sentence **state summary** first, e.g. "You're on **Trae** (`.trae/` exists); peaks
hooks and statusline are **not installed**; `peaks hook handle` is already available as the
runtime." The user gets a complete picture without answering a question.

## Step 2: AskUserQuestion (only if intent is ambiguous)

| Option | What it does | Default |
|---|---|---|
| First-time install | Run `peaks hooks install` + `peaks statusline install` for the detected IDE | |
| Switch to a different IDE | Detect current install, uninstall from old IDE, install on new IDE | |
| Show current status | Print the Step 1 state summary; no side effects | **default** |
| Uninstall peaks hooks | Run `peaks hooks uninstall` + `peaks statusline uninstall` | |

AskUserQuestion is the ONLY place this skill asks anything. Destructive paths (Switch, Uninstall)
gate on user confirmation here.

## Step 3: plan & preview (dry-run)

Before any side effect, print the exact CLI invocations and verify the dry-run plan:

```
Plan: First-time install for Trae (.trae/ detected in project root)
  1. peaks hooks install --project <repo>
     → beforeToolCall entry in <root>/.trae/settings.json → `peaks hook handle`
  2. peaks statusline install --project <repo>
     → statusLine command `peaks statusline`
  3. `peaks hook handle` is the runtime; no separate install step
Verification: re-run `peaks hooks status --project <repo>` after install
Proceed? (Y/n)
```

The plan MUST be human-readable. Do not run a side effect until the user confirms.

## Step 4: execute

Run the actual peaks CLI commands (no hidden script), checking the exit code after each:

```bash
peaks hooks install --project <repo>
peaks statusline install --project <repo>
```

If non-zero -> STOP and report the failure; the skill does NOT auto-rollback. For destructive
paths (Switch, Uninstall) use the transactional pattern: capture current state, run the
destructive CLI, then the install CLI; on failure report the partial state and let the user decide.

## Failure handling

If detection finds no adapter directory -> ask one AskUserQuestion instead of guessing; otherwise
fall back to "Show current status", which has no side effects. If a CLI call fails -> STOP, report
the exit code and partial state, and let the person decide; never retry blindly or roll back on
your own. An invalid or unreadable `settings.json` is rejected and reported, never rewritten.

## Step 5: audit log

Every successful execution writes one JSON line to `.peaks/_runtime/<sid>/ide-onboard.log`:

```json
{"timestamp":"2026-06-06T19:55:00Z","intent":"first-time-install","detected_ide":"trae","cli_invocations":["peaks hooks install --project <repo>","peaks statusline install --project <repo>"],"outcome":"success","session_id":"2026-06-06-session-22f08c"}
```

The skill does NOT write the log itself — it delegates to `peaks project dashboard` (the canonical
log writer). The thin writer is the audit-log helper; see
[audit-log-helper.md](references/audit-log-helper.md) for its CLI surface and contract.

## Boundaries

`peaks-ide` may: detect the current IDE (cwd + env var + settings.json); ask via AskUserQuestion
(Step 2 only); preview CLI invocations (Step 3); execute existing peaks CLI commands (Step 4);
write one audit line (Step 5).

`peaks-ide` must NOT:

- introduce new `peaks <cmd>` CLI commands (dev-preference red line: "Default-no on new CLI commands")
- bypass the user's confirmation on destructive paths (Switch / Uninstall)
- write `settings.json` directly (the CLI primitives own that)
- run other peaks skills (peaks-code, peaks-qa, etc.)
- handle multi-IDE scenarios in this slice (single-IDE per session)

## Hard rules

STOP — confirm with AskUserQuestion before any action that changes the person's IDE settings.

- Never push, publish or delete project files from this skill.
- Do not write `settings.json` directly.
- Do not introduce a new `peaks <cmd>` command for anything this skill does.
- Never bypass confirmation on a destructive path (Switch or Uninstall).
- Do not run other peaks skills from here.

## Reference: the CLI primitives the skill composes

- `peaks hooks install` / `peaks hooks uninstall` / `peaks hooks status` — adapter-driven
- `peaks statusline install` / `peaks statusline uninstall` / `peaks statusline status` — same
- `peaks hook handle` — the runtime handler; not installed, just invoked
- `peaks project dashboard --json` — current state summary and canonical audit-log writer
- `peaks skill runbook` — surfaces the peaks-ide skill body for inspection
- `.peaks/standards/loop-engineering-guidelines.md` — shared loop-engineering rules

## Default runbook

The runbook-service extracts the section between this heading and the next `##` heading. Invoked
as `/peaks-ide` or via the natural-language triggers in the frontmatter, execute Steps 1 → 5:

1. **Skill presence (MANDATORY first action)**: `peaks skill presence:set peaks-ide --project <repo> --gate startup` and `peaks project memories --project <repo> --json`.
2. **Detect current state**: `peaks project dashboard --project <repo> --json` + `peaks hooks status --project <repo> --json` + `peaks statusline status --project <repo> --json` + `ls -la <repo>/.claude` / `<repo>/.trae`. Build the 1–2 sentence state summary.
3. **AskUserQuestion** (only if intent is ambiguous; default "Show current status"). The output is the chosen intent, written into the audit-log line.
4. **Plan & preview**: print the exact `peaks hooks install` / `peaks statusline install` invocations; wait for "Proceed? (Y/n)".
5. **Execute**: run the `peaks hooks install` / `peaks statusline install` (or uninstall / status) commands; stop on non-zero exit; no auto-rollback.
6. **Audit log**: delegate the JSONL write to `peaks project dashboard`; introduce no new CLI primitive.

The skill does NOT introduce any new `peaks <cmd>` command.

## Output contract

- Produces: an install/switch/status plan and one audit line in `.peaks/_runtime/<sid>/ide-onboard.log`
- Format: JSONL audit line with required fields `timestamp` (ISO string), `intent` (string), `detected_ide` (string), `cli_invocations` (array), `outcome` (string), `session_id` (string)
- Validate: check the plan was previewed in dry-run and the `ide-onboard.log` line parses with those six fields
