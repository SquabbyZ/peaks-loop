---
name: peaks-race-idea
description: Fast-lane triage for a single product requirement. Use when the person asks "这个需求要不要做 / 值不值得做 / 怎么做" about one request and the answer is a quick judgement, not a full discovery run. Produces a compact confirmation table, a true/false verdict, a one-line value case and a route (full peaks-idea / direct peaks-prd / not now). The person only speaks or picks.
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

# Peaks-Loop Race Idea (the fast lane)

A lane, not a mode of `peaks-idea`: for one requirement whose answer is a judgement, not a model.
The full lane (`peaks-idea`) owns entity modeling, MVU cuts and the roadmap; this lane routes work
to it instead of doing it here.

Flow: material → four moves → race note → route (`full` → `peaks-idea` / `direct` → `peaks-prd` /
`not now`).

## When this lane is wrong

Stop and hand to `peaks-idea` when any is true:

- more than one requirement is on the table (a list, a document, a backlog);
- the requirement needs entity modeling, a state machine or data-flow impact;
- the answer depends on a portfolio decision (priority across products);
- the person cannot state an acceptance condition and one question does not fix it.

That is a routing decision, not a failure.

## The triage (four moves)

1. **Mode, quickly.** Infer `toC` / `toB` / `toG` from the input words and confirm as one choice.
   Output: the `mode` line of the race note. Mode changes questions and compliance weight only.
2. **Five fields, compact.** Output: the compact table that opens the race note — who raised it;
   the verbatim words; one concrete scenario; one measurable acceptance; what this version will
   not do. Unstated items are marked unmentioned; every inference is a doubt.
3. **True or false.** A pseudo-requirement does not help the goal, has no common need, already has
   a solution, or the person does not want to solve it. Output: the verdict line, the test that
   failed and why. Receiving the request is not proof of value: without its evidence chain (who,
   scenario, frequency, current workaround, loss, result metric) a request is **to be verified**,
   not confirmed. A claimed pain lacking a concrete role, scenario, most recent occurrence,
   workaround or loss is layer 1 unverified — check it with the pairs in
   `references/requirement-examples.md`.
4. **Value in one sentence + a route.** Run the three-layer value judgment in
   `references/value-judgment.md` first: real pain → perceptible result → input/output matching
   this stage. For a would-be "must do", run the seven-dimension score; a fatal line or missing
   evidence chain routes to **not now** or **to be verified** with the reason, never `direct`.
   Output: one value sentence for the user and the business, plus the route written into the note
   and picked:
   - **full** — worth a discovery run → hand to `peaks-idea` with the compact table;
   - **direct** — clear enough to write → hand to `peaks-prd`;
   - **not now** — say what would change the answer.

## Diverge once, then one round, then the gate

**Diverge before you ask.** Name 2–3 readings of the request, the one example that makes each
true, and the edge cases that would break it: empty or duplicate input, who else shares the data,
permission boundaries, retry and volume. A reading that survives the edge cases is the candidate;
the others are written down with the test that killed them.

**Ask once, in a round.** Put the open questions that change the verdict in one round, each with
a recommended answer so "yes" works, and wait. Do not ask what the material already answers.

**No plugin is required.** A grilling plugin (`mattpocock-skills`) or brainstorming / plan-shaping
plugin (`superpowers:brainstorming`, `superpowers:writing-plans`), when installed, is a technique
reference — never a runner or the source of the note. Without them this lane behaves identically.

**A "full" verdict runs the audit gate.** For route `peaks-idea`, say the full run begins with the
six-dimension audit in `peaks-audit` and an accepted goal before any PRD work; a `direct` route to
`peaks-prd` carries the compact table only and does not claim that gate was passed.

## Concurrency in this lane — read the material in parallel, decide once

- **One reader per source.** Several links, documents or attachments are read in the same turn — one reader per source, each with provenance; a slow link never holds the rest.
- **Fetch prior art in parallel.** The 2–3 comparison products and standards are independent lookups; issue them together and label each with source.
- **Ask in one round.** Frontier questions go as one batch, each with a recommendation; a second round starts only after the first is answered.
- **Write the note once.** After the verdict is settled; no parallel writes, no second note.
- **A failed read is named, never filled in.** An unreadable source is recorded as unreadable and asked for.

## Failure handling (ask, do not guess)

If the material cannot be read -> say so in the note, name the reason, and ask the person to paste
the text; do not infer its contents. If `references/quick.md` is missing -> fall back to the four
moves above and state that the reference table was unavailable. If the mode is invalid or the
person contradicts an earlier answer -> AskUserQuestion once with the competing modes, record the
answer, and mark the old value as superseded. A verdict with no named test is invalid and must be
re-done before the note is written.

## Record

One short note at `.peaks/_runtime/<sessionId>/idea/race-<rid>.md`: mode, compact table, verdict,
value sentence, route, open doubts. No PRD, no model, no roadmap.

**Freeze the accepted setpoint.** Once mode, acceptance and not-doing are confirmed, record
`setpoint: frozen`, who accepted it, when, and their verbatim choice in the note. A later change
is a new confirmation and a new version — never a silent edit. The note's hash is what
`peaks code control slice declare --setpoint` records, so a silent edit shows as drift.

## What the person does

Speaks or picks: confirms mode, acceptance, not-doing and route. Never types a command or fills a
table the LLM could read.

## Hard rules

STOP — the lane is read-only; confirm with the person before any outward action.

- Never push, publish or delete anything from this lane; it produces a note, nothing else.
- Never fabricate: quotes, frequencies and claims come from the material or are doubts.
- Never guess at a link's contents; if it cannot be read, say so and ask for the paste.
- Do not do entity modeling here — that is the full lane's job.
- Do not write a PRD here — that is `peaks-prd`'s job.
- The route is the person's choice; the LLM recommends and explains, never decides alone.

## Reference

- `references/quick.md` — the compact table, the true/false tests and the route matrix.
- `references/value-judgment.md` — evidence chain, three-layer value judgment and the seven-dimension score.
- `references/requirement-examples.md` — weak/strong pairs calibrating the judgement calls.
- `.peaks/standards/loop-engineering-guidelines.md` — shared loop-engineering rules.

## Output contract

- Produces: one triage note at `.peaks/_runtime/<sessionId>/idea/race-<rid>.md`
- Format: Markdown note with required fields `mode` (string), `verdict` (true | false), `valueSentence` (string), `route` (full | direct | not now) and `setpoint` (frozen)
- Validate: check the note carries the compact five-field table, the `verdict` with its named test, the `valueSentence` and the chosen `route`
