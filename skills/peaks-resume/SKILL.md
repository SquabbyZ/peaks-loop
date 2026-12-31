---
name: peaks-resume
description: Universal resume primitive for any in-flight Peaks-Loop workflow (orchestrator-agnostic). Detects the current session's deepest completed gate and surfaces a resume option via AskUserQuestion. Use when ANY bee (peaks-code, future peaks-research, future peaks-content, …) needs to recover from /compact or session interruption. Triggers on "/peaks-resume", "continue the unfinished work", "继续完成", "把刚才没做完的收尾". (Replaces peaks-resume as a top-level primitive.)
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

# Peaks-Loop Code Resume (wrapper)

A thin wrapper for the most common high-frequency request shape: "I was in the middle of
something, continue it." It detects the current session's deepest completed gate, surfaces a
resume option, then yields to `peaks-code`, which runs the actual workflow from that gate onward.

**Transparent wrapper.** After the resume option is confirmed, control hands off to `peaks-code`.
The wrapper exists to (a) detect the in-flight slice without re-reading 3–5 artifact files, and
(b) surface the resume option as an `AskUserQuestion` before the main loop skips ahead.

## Sequence

Four steps, each feeding the next — classify → confirm → hand off → resume:

1. **Read the session binding** — input `.peaks/_runtime/<sessionId>/session.json` or the live presence lease; output the `sessionId`.
2. **Classify** — run the detection with that id; output one label (`fresh` / `complete` / `resume:<gate>` / `in-flight:<state>`).
3. **Confirm** — put the detection-derived contract into an `AskUserQuestion`; output the person's pick.
4. **Hand off** — re-assert the matching `peaks-code` presence lease and yield; output the resume point (Step 3).

## Failure branches

- If the detection script is missing or exits non-zero → stop and report the path `tests/fixtures/skill-resume-mode-detect.sh` as unavailable; do not classify from memory.
- If the script prints a label outside the four known ones → treat it as `in-flight` and surface one confirm option only; otherwise hand the raw label back verbatim.
- If the session id cannot be read → ask the person to start a normal `peaks-code` run; never fabricate an id.

## Skill presence (MANDATORY first action)

```bash
peaks skill presence:set peaks-resume --project <repo> --mode <mode> --gate startup
peaks project memories --project <repo> --json  # load durable memory
```

## Step 1: Detect the current session's in-flight slice

The canonical detector is the CLI, not the test fixture:

```bash
peaks session resume --session-id "$sid" --json   # the real classifier; prefer this
```

`tests/fixtures/skill-resume-mode-detect.sh` is the prototype fixture — it hard-codes the retired
date-stamped layout and agrees with the CLI only when handed `.peaks/_runtime`. Use it as a
fallback when the CLI subcommand is missing, never as the only reading. If they disagree, the CLI
wins and the answer says so.

```bash
# 1. Current session id — binding file if it exists, else live presence lease
sid=$(node -e "const f=require('fs');const p='.peaks/.session.json';if(f.existsSync(p))process.stdout.write(String(JSON.parse(f.readFileSync(p,'utf8')).sessionId))")
# empty? take data.sessionId from: peaks skill presence --json

# 2. Fallback detector
bash tests/fixtures/skill-resume-mode-detect.sh "$sid" .peaks/_runtime
# Outputs: fresh | complete | resume:rd-planning | resume:qa-validation | resume:txt-handoff | in-flight:<state>
```

## Step 2: Branch on the detection

**If `fresh`**: no in-flight slice. Tell the user "No in-flight slice in this session." Then hand
off to `peaks-code` for a fresh start (`peaks workspace init --project <repo> --json`, Step 1 of
`peaks-code`).

**If `complete`**: tell the user "This session is complete — your previous slice already
shipped." Then suggest a fresh start (`peaks-code`) or close-out.

**If `resume:<gate>`**: surface a resume option via `AskUserQuestion`:

| Option | What it does |
|---|---|
| Resume from `<gate>` (Recommended) | Hand off to `peaks-code` with the gate already at the matching point. The main loop skips ahead; the existing artifacts are preserved as-is. |
| Start a fresh slice | Treat the current request as a new slice (new `rid`). Existing artifacts are preserved but not auto-resumed. |
| Abandon the in-flight slice | Mark the in-flight slice as `deferred` (`peaks request transition <rid> --role rd --state deferred --reason "user abandoned"`) and start fresh. |

**If `in-flight:<state>`**: the slice is mid-implementation. Surface a CONFIRM (not a resume):

> "The slice is mid-implementation (state: `<state>`). The only valid option is to resume the in-flight gate. Continue?"

Use `AskUserQuestion` with a single option (Confirm and resume from `<state>`). Do NOT
auto-resume mid-implementation.

**The picker is derived from the detection, not from your reading.** `in-flight:<state>` offers
exactly one option; `resume:<gate>` offers exactly the three in the table. Anything else you
noticed — a draft at a publish gate, an unaccepted audit, another campaign in flight — belongs in
one prose sentence after the picker, never as an extra option.

## Step 3: Hand off to peaks-code

After the user confirms, **re-assert `peaks-code` presence**:

```bash
peaks skill presence:set peaks-code --project <repo> --mode <mode> --gate <matching-gate>
```

Then tell the user "Resuming from `<gate>`. The main peaks-code skill will take over from there."
and yield control. The user's next message lands in the `peaks-code` main loop.

## Hard rules (do NOT skip)

- **Never silently auto-resume.** Always use `AskUserQuestion` first. The detection is a discovery; the user's confirmation is the gate.
- **The header reports the lease, not the skill.** When `presence:set` was not executed, show the marker actually on disk; never name this skill as driver while the lease names another.
- **Never auto-resume mid-implementation.** For `in-flight:<state>`, the only option is "Confirm and resume from `<state>`", never fresh or abandon.
- **Never write code or modify files in this skill.** PRD, RD, QA, SC and TXT belong to `peaks-code`.
- **Never add a new `peaks <cmd>`.** Use only `peaks workspace init`, `peaks project dashboard`, `peaks session list`, `peaks skill runbook`, `peaks skill doctor`, `peaks scan archetype`, `peaks request transition`. The detection script (`tests/fixtures/skill-resume-mode-detect.sh`) is the only executable this skill invokes.

## Anti-patterns (do NOT do)

- Do NOT re-read 3–5 artifact files to determine workflow state; the detector does it in <1ms.
- Do NOT skip the `AskUserQuestion` even if the user says "just continue".
- Do NOT write to `.peaks/_runtime/<sid>/` files; the wrapper is read-only on the workspace.
- Do NOT run `peaks workspace init` on a real session (would bind a new session id).

## Cross-references

- Detection logic lives at `tests/fixtures/skill-resume-mode-detect.sh`; nothing covers the classification outcomes in unit tests today (the 8-case suite was retired in `f17aa377`).
- `skills/peaks-code/SKILL.md` Step 0.7 uses the same script — no parallel implementation.
- Shared loop-engineering rules: `.peaks/standards/loop-engineering-guidelines.md`.

## Output contract

- Produces: one `resume-option` choice for the detected in-flight slice
- Format: text multi-choice prompt with fields `label` (string), `resumePoint` (string), `next` (string)
- Validate: check the detection script prints `fresh`, `complete`, `resume:` or `in-flight:` and the wrapper writes no files before handoff
