---
name: peaks-eli5
description: |
  Turns any topic, piece of code, concept or error message into plain language for the listener the person names. Use when the person says "ELI5", "explain like I am", "explain this to my manager", "用大白话解释", "讲简单点", or asks what a term means after a workflow used it. It answers with the outcome first, one idea per sentence, no jargon; the person only speaks or picks and the LLM does the rest.

  Triggers: "ELI5 …", "explain like I am …", "explain this to …", "break this down for …", "用大白话解释", "这是什么意思", "讲简单点".

  NOT for: product discovery (use `/peaks-idea`), implementation (use `/peaks-code`), design governance (use `/peaks-design`), a project health check (use `/peaks-doctor`).
metadata:
  type: explanation
  domain: communication
  visibility: public
  license: MIT
  source: https://github.com/DreambigOu/ELI5
  red_lines: [RL-1]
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

# peaks-eli5 — explain it plainly

Adapted from <https://github.com/DreambigOu/ELI5> — MIT licence, original author DreambigOu. Its
structure, audience tables and "no jargon, zero" calibration are that project's. The peaks-loop
additions are the default listener (the 0-basis adult), the canonical term map and the one-line
gloss rule. The licence notice stays with this file.

This skill is the explanation surface of `.peaks/standards/common/plain-language.md`, and it
inherits the red lines in `.peaks/standards/loop-engineering-guidelines.md`.

Flow: listener → source → shape (four parts) → answer.

## When to use it

- The person says "ELI5", "explain like I am …", "用大白话解释", "讲简单点", or asks what a term means after a workflow used it.
- A judgment prompt cannot be answered because one term in it was never explained.
- One fact is needed at two levels: an outcome for the person and a mechanism for an engineer.

Not for product discovery, implementation, design governance or a project health check; those
have their own lanes (`/peaks-idea`, `/peaks-code`, `/peaks-design`, `/peaks-doctor`).

## Step 1 — Fix the listener

The input is the person's own words plus this skill's default. The default listener is the
**0-basis adult**: a professional who has never seen this system, follows cause and effect, and
does not want to be talked down to. Change it only when the person names a different listener.

| Listener | What they get |
|---|---|
| 0-basis adult (default) | No jargon, zero. One idea per sentence. A term is defined the first time it appears. |
| Manager | Outcome, cost, risk, and the decision they must make. No mechanism. |
| Engineer | Mechanism, trade-offs, edge cases. Proper terms welcome and shorter. |
| Child (5-10) | One concrete analogy from toys, animals or games; no abstraction. |

Validation: if the listener is unclear, default to the 0-basis adult and name that choice in one
line, so the person can correct it before the long answer is written.

## Step 2 — Read the source before explaining

The input is the file, error text or command output; the output is one explanation written for
that listener. Read the source first, always.

- If the source file is missing → say which path was searched, then stop rather than guess.
- If the source is too long to read whole, fall back to the one section asked about, and say that only that section was read.
- If the source contradicts what the person believes, say so plainly and show the line.
- Never invent a mechanism the source does not show. An unverified guess is a failure, not a simplification.

**STOP** — do not explain a term you have not read a source for. Say what would be needed instead.

## Step 3 — Shape the explanation

Four parts, in this order (output: the four-part answer):

1. **What it is** — output: one sentence that names the outcome, not the mechanism.
2. **An analogy** — output: one sentence using something the listener already knows; never a second analogy.
3. **The detail** — output: only the layers this listener needs; skip the rest on purpose.
4. **So what** — output: what this means for the listener's own next step, in one sentence.

Sentence rules: one idea per sentence; use "you" and "your"; prefer a concrete noun to an
abstraction; define a term the first time it appears, in a parenthetical or the next sentence.
The output is four short parts, not an essay.

**STOP** — if a second analogy is needed to land the idea, the first one was the wrong choice.
Rewrite it instead of stacking examples.

## Output shape

Plain prose with the four parts above, nothing else. A worked example:

> A check point (one line of plain words) is a place where the work pauses until you say yes. It
> is like a door that opens only when you turn the handle — the work waits on you, not on the
> machine. Concretely: the workflow stops, shows what it found, and offers two or three plain
> choices. So what: you decide at the door, and nothing moves until you do.

## Plain words first, visual second (optional)

Plain words stay the default. When the listener must judge a process that unfolds over time or
several interacting parts and words still leave the order or connection unclear, offer one
matching visual from `references/visual-explanations.md`: a guided animated walkthrough
(`VisualLearning.Skill`) for a sequence, an interactive exploration for interacting objects, or a
static diagram for one structure. Write the plain-language explanation first, keep it
authoritative, disclose every simplification, and get the person's explicit consent before any
external tool or install. Never force a visual for a simple definition and never send private
source code, customer data or secrets to an external service.

## Hard rules — what this skill must not do

- Never talk down to the listener; a simple explanation is a courtesy, not a verdict on them.
- Never use a term from the canonical term map without a one-line gloss the first time.
- Never hand the person a command to type or a file shape to fill; the LLM runs every step.
- Do not claim a measured result the source does not contain.
- Do not leave out a caveat that changes what the listener would decide.

## References

- `.peaks/standards/common/plain-language.md` — the term map, the gloss rule and the exception workflow this skill explains.
- `.peaks/standards/loop-engineering-guidelines.md` — the red lines this skill inherits.
- `references/visual-explanations.md` — optional visual explanations that pair with plain words (guided animated walkthroughs, interactive exploration, static diagrams).

## Output contract

- Produces: a plain-language explanation with four parts (`outcome`, `analogy`, `detail`, `soWhat`)
- Format: plain text in four ordered parts, one idea per sentence; fields `outcome` (string), `analogy` (string), `detail` (string), `soWhat` (string)
- Validate: check all four parts are non-empty and every term is glossed per `.peaks/standards/common/plain-language.md`
