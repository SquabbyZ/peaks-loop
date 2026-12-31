---
name: peaks-status
description: Universal status primitive for any in-flight Peaks-Loop workflow (orchestrator-agnostic). Reads the existing CLI primitives (peaks skill presence, peaks session list, peaks project dashboard, peaks request show) and renders a 1-screen status table. Use when the user asks "where are we", "现在到哪了", "what's the current state" for ANY bee (peaks-code, future peaks-research, …). Triggers on "/peaks-status", "现在到哪了", "what is the current state", "show me the dashboard". (Replaces peaks-status as a top-level primitive.)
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

# Peaks-Loop Code Status (wrapper)

A thin wrapper that renders a compact 1-screen status table for the current peaks-code orchestrator
state: no PRD, no RD, no QA. It is a transparent wrapper — after the table renders, control returns
to the user (or to `peaks-code` if they want to act).

Flow: presence → read (1a/1b/1c) → status table → AskUserQuestion → handoff.

## Skill presence (MANDATORY first action)

```bash
peaks skill presence:set peaks-status --project <repo> --mode <mode> --gate startup
peaks project memories --project <repo> --json  # load durable memory
```

## Hard gate — all three reads, or no table

A status answer is invalid unless **all three** reads ran and are cited with command and result:

1. skill presence (`peaks skill presence --json`),
2. the bound session's state (`peaks session info "$sid" --json`),
3. `peaks project dashboard --project <repo> --json`.
The MCP `peaks_status` call does **not** include the dashboard; if used, the dashboard read is
still required via Bash. If a read fails, say which one failed and why — never render a table from
a subset, and never present a stale request's roles as the in-flight state.

## Step 1: Read the current state

Use only existing primitives (no new commands). `peaks session list` does NOT support `--project`;
it returns all sessions globally. Read `.peaks/.session.json` for the bound `sessionId`, use
`peaks session info <sid>` for its full state, and filter `peaks session list` by `projectRoot` to
find this project's sessions.

### 1a. The three paths that have an MCP tool — ONE call

`peaks_status` returns `peaks skill presence --json`, `peaks session list --json` and — when `rid`
and `role` are given — `peaks request show <rid> --role <role> --json --project <project>`. Each
CLI result comes back VERBATIM under its key (`skill-presence`, `session-list`, `request-show`); a
key is absent when that call was not run. Call it once and read the keys.

- Pass `rid` and `role` only when a specific request is in flight (from Step 1c); otherwise call
  with just `project` and read the two keys that come back.
- If the tool is not available, or the call fails, or the result carries `isError`, **fall back to
  Step 1b** — do not report a partial read as the whole picture. A failed call is a failed call;
  the keys you did not get are not "nothing there".

### 1b. Bash fallback — the same three commands, always available

Run these when 1a did not answer (MCP not installed / not registered / call failed). They are the
SAME argv the tool runs, so the output is identical:

```bash
# 1. Active skill presence
peaks skill presence --json

# 4. All sessions globally (then post-filter to current project by projectRoot)
peaks session list --json

# 6. Per-request detail (if a specific rid is in flight) — one call per role
peaks request show <rid> --role <role> --json --project <project>
# e.g. --role rd for the RD artifact, --role qa for the QA report
```

### 1c. Paths with no MCP tool — always Bash

```bash
# 2. The bound session id (local read, no CLI)
sid=$(cat .peaks/.session.json | python3 -c "import sys,json; print(json.load(sys.stdin)['sessionId'])")

# 3. The bound session's full state
peaks session info "$sid" --json

# 5. Per-request role state (PRD / RD / QA / TXT for the bound project)
peaks project dashboard --project <repo> --json
```

`peaks project dashboard` is deliberately **not** in the MCP surface: it shells out to `git` to
resolve the project root, which the read-only definition forbids. It stays on Bash.
All of these calls are read-only; total cost is sub-second.

## Step 2: Render the status table

Compact 1-screen format:

```
=== peaks-code status ===
Session:   2026-06-04-session-b60252
Active:    peaks-code (mode: full-auto, gate: qa-validation)
Workspace: /Users/yuanyuan/.../peaks-loop/.peaks/2026-06-04-session-b60252

| Role | State          | Artifact                |
|------|----------------|-------------------------|
| PRD  | handed-off     | prd/requests/003.md     |
| RD   | qa-handoff     | rd/requests/003.md      |
| QA   | running        | qa/requests/003.md      |
| TXT  | (not started)  | -                       |

QA verdict: pending
Last activity: 2026-06-04T17:00:00.000Z (12 min ago)
Standards: 5/5 existing (no delta)
Health: skill-doctor 35/35 pass
```

If the session is fresh (no in-flight slice), render `No in-flight slice. Ready for a new request.`
with the same Session/Active/Workspace/Health lines instead of the role table.

## Step 3: Ask the user what to do next

| Option | What it does |
|---|---|
| Continue from the current gate | Hand off to `peaks-code` with the gate already at the current state; existing artifacts are preserved. |
| Open a new slice in this session | Keep the workspace, treat the current request as a new slice (new `rid`). |
| Just summarize and exit | No further action; the user decides later. |

## Step 4: Hand off (if the user picked option 1 or 2)

Re-assert `peaks-code` presence so the status header reads correctly for the rest of the run:

```bash
peaks skill presence:set peaks-code --project <repo> --mode <mode> --gate <matching-gate>
```

Then yield control.

## Hard rules (do NOT skip)

- **Never write to `.peaks/_runtime/<sid>/`.** Read-only on the workspace.
- **Never add a new `peaks <cmd>`.** Use only `peaks skill presence`, `peaks session list`, `peaks session info`, `peaks project dashboard`, `peaks request show` — plus the `peaks_status` MCP tool (same argv behind one call). `peaks session list` does not support `--project`; filter by `projectRoot`.
- **A failed MCP call is not an empty answer.** If `peaks_status` is unavailable or returns `isError`, run the Step 1b commands; never render a table from the keys that happened to come back.
- **Never auto-progress the workflow.** The table is informational; the user chooses via `AskUserQuestion` among the 3 options.
- **Never expose sensitive data in the table.** Names, paths and counts only — no PRD bodies, tech-doc bodies or test code.

## Anti-patterns (do NOT do)

- Do NOT run `peaks workspace init` or `peaks request transition` on the real session.
- Do NOT write the status to a file (e.g. `.peaks/_runtime/<sid>/status.md`).
- Do NOT block on slow CLI calls: the 5 reads are sub-second; if any takes >5s, fail fast and report the slow command.

## Cross-references

`peaks-resume` (workflow-state introspection + resume decision) and `peaks-test` are sibling
wrappers, complementary not redundant. The wrapper never adds a status-introspection CLI command.

## Output contract

- Produces: one compact `status-table` covering the active skill, bound session, role states and next step
- Format: Markdown table with required fields `session` (string), `active` (string), `role` (string), `state` (string), `artifact` (path)
- Validate: check the three reads `peaks skill presence --json`, `peaks session info <sid> --json` and `peaks project dashboard --project <repo> --json` all ran, per `.peaks/standards/loop-engineering-guidelines.md`, and write no files
