---
name: peaks-race-code
description: Fast lane for code work — this window edits source directly, with no sub-agents except the read-only batch fan-out and the file-set parallel-write dispatch, and no paperwork. Use it when a code task is small enough that opening a second context window is the whole cost, i.e. trivial and everyday small features and bug fixes whose diff you can hold in your head. Not for a task that touches one of the risk surfaces the fast-lane norm names (`references/fast-lane-norm.md`), and not for work that needs a durable audit trail — those belong to peaks-code; read the norm before you decide. Triggers on "/peaks-race-code", "peaks race", "race this", "fast lane", "直接改，别走全流程".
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

# Peaks-Loop Race Code (the fast lane)

**This is a lane, not a mode of `peaks-code`.** `peaks-code`'s red line — the orchestrator is
not the implementer — is the reason it opens separate context windows, so a lane that lets
one window both orchestrate and implement cannot be one of its switches. It is a sibling
skill. There are three lanes, and this is the third:

| Lane | Who implements | Ceremony kept |
|---|---|---|
| `peaks-code` (full) | a separate RD sub-agent | the whole workflow: all steps, Gate A–G, transition state machine |
| `peaks-code` fast mode | a separate RD sub-agent | fewer steps, the same separation of duties |
| **`peaks-race-code`** | **this window** | none of the above — see "What this lane does not write" |

Do not offer `peaks-code` fast mode as a working alternative: it is designed but not proven —
its executable path has no callers and `peaks code plan --fast` only prints a plan. Why the
three rungs stay apart, stated here so no reader needs a document outside this one: the two
fast rungs buy their speed from different things. `--fast` cuts ceremony — the full memory
load, the standards fan-out, the QA repair loop — and keeps a separate implementer for the
diff. This rung removes the separate implementer, which is the one cost that cutting ceremony
cannot reach. Merging them into a single rung would strand the work in between: tasks that do
want their diff implemented and reviewed by someone else, and do not want the rest of the
workflow.

**Loop Engineering role.** The red lines that govern every Loop-Engineering-participating
`peaks-*` skill live at `.peaks/standards/loop-engineering-guidelines.md`. This skill honours
`RL-1` (the user speaks or picks; the user never types a CLI verb) and `RL-8`. Read the RL-8
boundary carefully, because this name sits close to it: **`race` is a lane axis, not a
variant of `peaks-code`.** This skill shares peaks-code's domain and shares none of its
implementation right — that difference is the whole of it.

## The gate: what lets this window edit source

The CLI gate over direct source edits opens when **the driver resolved for this session is
`peaks-race-code`** — and that resolution has a precondition this file cannot meet for you:
the hook payload's caller id (`caller_id ?? session_id`) must equal the lease's own
`callerId`. When they differ the driver resolves to nothing, the edit is denied, and nothing
available here changes that — it is spec §12 **U4**, the design's own recorded biggest
engineering risk, deliberately left outside this slice. Where the two agree, set the driver
before your first edit, not after:

```bash
peaks skill presence:set peaks-race-code --project . --gate startup
```

The name is a self-report — the command accepts any string — so read the next four points
as the terms of the deal, not as caveats:

- **This is a discipline gate, not a security boundary.** It stops the reflex ("this change
  is small, I will just do it here"), not an actor. It already fails open on a malformed
  payload, a missing path and an internal error, and it is not hardened against a deliberate
  bypass. Never describe it as enforcement, and do not spend effort making it one.
- **Once the hook entry is installed**, a direct edit under a hard-blocked path family is
  refused unless the resolved driver is `peaks-race-code` (exit 2,
  `PEAKS_CODE_PROHIBITED_DIRECT_EDIT`); a driver that resolves to nothing gets the same
  verdict. Fix the driver when the driver is what is wrong; when the deny is the U4 mismatch
  above, do not hunt for a fix that does not exist — name it as the known gap, and never
  route around the refusal either way.
- **Nothing in this lane is blocked before the fact.** The gate bites only where its hook
  entry is installed (`peaks hooks install`), and the commit-side rule is detect-only (proof
  3 below). Never tell the user a rule was enforced when the only thing that happened is that
  nobody looked.
- **A second gate exists, and this section does not speak for it.** `peaks hooks install
  --scope global` also copies `src/services/hooks/pre-tool-code-gate.sh` into the IDE's
  skills directory; a project-scope install copies nothing. Nothing wires that copy up —
  every hook entry the installer writes is a `peaks …` command, and no settings template
  invokes a `.sh`, so it lies inert until a harness is pointed at it by hand. If one is: it is a
  **thin wrapper** that execs `peaks code-gate` — so where a Node CLI is reachable it takes the
  driver input and honours the fast lane exactly as the command does, and it refuses rather than
  guessing when it cannot place the file. Only a machine with **no** Node CLI reachable reaches
  its **no-CLI fallback**, which denies the hard-blocked families unconditionally, refused even in
  this lane, and its refusal will not mention this file. That asymmetry is known and
  left conservative on purpose — assigning it is not this skill's job, and teaching the shell
  gate about lanes is not yours.

## Completion proofs — four, and they are actions, not a document

Show the command and its real output. "It should pass" is not a proof, and this lane has no
gate machinery behind you to catch it.

1. & 2. **The shared acceptance gate** — whatever §1 of
   `references/fast-lane-norm.md` says it is, no more and no less. It is stated
   once, for both fast lanes, there. Go and run it there; do not re-derive it from this file,
   and do not restate it in the trace as if this file said it.
3. **An honest commit.** The message says what changed and why. **No part of the commit path
   intercepts an AI-attribution trailer before the commit exists.** A pre-commit hook does run
   — it lints the staged files and ratchets the gate — but it reads files and never the
   message, and there is no commit-msg hook in `.husky/` (its absence is a recorded decision,
   not an oversight). The only mechanical support is
   `tests/unit/standards/no-ai-co-author-trailer.test.ts`, which reads `git log` and fails;
   its remedy is rewriting history, so it cannot un-land a trailer. Never add the trailer, and
   never tell the user one was blocked.
4. **A retractable unit.** Land the change on one commit (or one branch) and be able to say
   the exact command that undoes it. This lane is the only one allowed to edit source
   directly and it skips the transition checks, so "it can be undone" is the only backstop
   left. Say the command out loud rather than assuming it.

## Design fidelity diff (when the lane built a page from a draft)

If this window implemented or polished a page against a design draft, run the measured
pixel diff before calling the work done — `peaks design diff` (or `peaks design critique
--design <png> --url <url>`) on the person's behalf, never as a command they type. The
mismatch percentage, advisory verdict and hotspot grid are the fastest way to see whether
the fix landed on the right pixels. The rules, the advisory scope and the refusal codes
live once, in `../peaks-design/references/implementation-fidelity-and-system.md`; do not restate them here. The
diff is a read: it changes no source.

## Risk surfaces — where this lane stops

The list of changes that do not belong in a fast lane lives in
`references/fast-lane-norm.md` §2. That file is the single source: read it
before you start, and again once a diff exists. It is not restated here, and a second copy
here would be exactly the drift the norm exists to prevent.

**If the norm cannot be read, this lane stops.** A missing
`references/fast-lane-norm.md` is usually an incomplete skill install — `peaks doctor`'s
`skills:reference-parity` check names it, and `peaks skill sync` is the repair. Run the sync
once and re-read. If it is still unreadable, do **not** proceed on a remembered version of
the rule: hand the task to `peaks-code`. A norm you could not read is not a norm you may
assume, and "read nothing, then act" is the failure this paragraph exists to stop.

**Probe before you start.** The norm's size row carries no number, but the probe does:
`peaks code orchestrator-can-do --lane race --race-subtasks <n> --race-files <n> --race-risk <list>`
returns `raceVerdict.mustHandoff` and `raceVerdict.parallelWriteEligible`. When
`mustHandoff` is false, direct edit fits this window. When `mustHandoff` is true and
`parallelWriteEligible` is true, direct edit is over budget but the task may still be
carried in this lane through the file-set parallel-write dispatch (below). When
`parallelWriteEligible` is false, a risk surface was hit — stop and hand the task to
`peaks-code`; that is a routing decision, not a failure, so the probe's envelope is still
`ok`.

Two things that section says about itself, and that you must not paper over on its behalf: it
is a judgement list rather than a gate, and its size row has no threshold behind it yet, so a
size is not a decision you can make from it. What happens when a row is hit is the next
section.

## Escalation — one way for you, never for the user

- **If you find mid-task that the change crosses a risk row: stop, say so, and hand the task
  to `peaks-code`.** Do not press on because you are nearly done. That is the one thing this
  lane may not do — peaks-code does not get to downgrade a task either, and neither do you.
- **The user may push it back.** Say the risk in one sentence, do not block, and write the
  override and the row it overrode into the trace. Silently allowing it is not an option
  either.
- **Per task, not per session.** The one-way rule binds the task that hit the wall. The next
  task may take this lane again; one misjudgement must not lock the user out of the fast lane.
- **Hand over, do not walk away.** Before you escalate, record whether the tree is clean,
  whether the half-done work is committed, whether it passes the acceptance gate, which files
  you touched and why you stopped. Ownership moves when that record lands — an unexplained
  dirty tree is the one state `peaks-code` cannot start from.
- Hold all of this in the trace and in the user's presence in the window. The
  machine-checkable half of the risk list does not exist, so nothing else is holding it.

## Traces

- Create the session workspace once — `peaks workspace init --project .`. It is the
  precondition of `presence:set`, which refuses when no session is bound. One CLI call, not a
  step.
- Write one short record at `.peaks/_runtime/<sessionId>/race/<rid>.md`: the need in one
  sentence; the lane and who chose it; the files you changed; the four proofs with their
  actual results and the commands that produced them; and any risk row you hit, with the
  user's override if there was one.
- **Memory is for boundaries and new pitfalls only.** Sediment into `.peaks/memory/` when the
  change drew a risk boundary or tripped something new; everyday small changes stay in the
  runtime record. Sediment everything and memory stops being worth reading.

## What this lane does not write

No sub-agent dispatches — the read-only diagnosis fan-out of batch mode and the
parallel-write dispatch are the two exceptions. No Gate A–G file chain. No `peaks request transition` state machine.
No planning or review documents — no tech doc, bug analysis, review envelope, audit envelope,
QA report or verdict. No job shape, no slice DAG, no swarm fan-out, no PRD phase, no
orchestrator-to-implementer handoff.

Keep the parts that cost no wall-clock, because they are habits rather than ceremony: read a
file before editing it, the TDD micro-cycle, the four Karpathy guidelines, one codegraph
query for the affected surface, one sentence before you start on what you will change and
why, and nothing dropped in the project root.

## Finish the authorized work

When the person authorises the whole task — "全部做完再通知我", "do it all", "finish it" — that
authorisation covers every step you can take without them: diagnosis, fix, verification, and the
single commit. **Do not end a turn with a promise of a next step.** If you write "next I will …",
execute it in the same turn. The only valid stop is a real blocker: a risk row, an input only the
person can supply, or a red acceptance gate — and the stop names which one. Announcing work and not
doing it is the failure this section exists to stop.

## Concurrency in this lane — self-operation is not serialisation

This window implements the change itself. That removes a handoff, not the parallelism: a
lane that edits directly still reads, diagnoses and verifies in parallel.

**Choose the write path by size, not by habit.** Count the independent items and the files
before the first edit. A single task whose diff you can hold in your head is a direct edit.
**Two or more independent items, or more than four files, are the file-set parallel-write
dispatch's case:** run the probe, and when it reports `parallelWriteEligible: true` the
dispatch is the default, not the exception. Direct-editing a parallel-eligible batch is a
lane violation; if you still choose it, state the reason in the trace (overlapping file sets,
a risk row, or a dependency between items).

**There is no numeric concurrency cap in this lane.** The only `maxConcurrent` default in the
family belongs to *detached dispatch* (`--max-concurrent`, default 8 OS processes); it
protects the host's RSS/CPU and is a per-dispatch flag, not a limit on how this lane works.
In the single-task case the **write** serialises here: one window owns the edits and the
single commit. The file-set parallel-write dispatch (below) is the one path that leaves this
window — it also creates no rid, no artifact contract and no worktree lease, and its
disjointness check plus `verify-files` are what make those writers safe. Reads, diagnosis
and verification still fan out.

- **One task, parallel reads.** Issue the file reads, the scoped test run, the codegraph
  query and the `git log` probe in one turn; merge them into one diagnosis before the first
  edit. "No diagnosis fan-out" in batch mode means no reader agents — never one read after
  another.
- **Batch mode is already the fan-out.** The read-only diagnosis phase runs one reader per
  item; the fix step may run in parallel only over pairwise-disjoint files; the acceptance
  gate runs **once over the union**, never per item.
- **Parallel write keeps its two proofs.** The probe must report `parallelWriteEligible: true`
  (or `mustHandoff: false` for a plain direct edit), and `verify-files` must report an empty
  `outside` before the single commit.
- **The write and the commit stay in this window.** Parallel units are read-only unless the
  task says otherwise; a referenced document goes to its own reader so a slow fetch never
  holds the fan-out.
- **A failed reader is ERROR, never a pass.** Degrade to a serial read and say so, exactly
  as the shared rule requires.

## Batch mode (批量模式)

**When it engages.** The user gives you **two or more mutually independent** bugs or small
requirements in one go. That is the whole trigger — nothing to configure, no threshold to
clear. **One item is not a batch:** a single task takes exactly the path it takes today —
no diagnosis fan-out, no rule pre-read, no topology step — and none of the machinery below
applies to it. Batch mode is an addition to this lane, never a substitute for it.

The probe's caps bound one **direct-edit** transaction — up to 4 independent items / 11
files. Past that with no risk surface, this lane may still carry the batch through the
file-set dispatch (see *Parallel write* below); a risk hit hands off to `peaks-code`.

**The four phases.**

1. **Parallel read-only diagnosis.** The trigger is the batch trigger: **two or more
   mutually independent items** — separate files, separate assumptions, or separate
   failure points with no shared fix. Spawn one read-only reader per item — and the same
   turn may also fetch a referenced document (Feishu, a wiki page, a pasted link): hand
   the fetch to its own read-only reader so a slow or failing external read never holds
   the fan-out. Each reader reports the root cause, the files it expects to touch, and
   whether it hit a risk surface. An item that needs another item's result is not
   independent; pull it out into the serial path.
2. **Topology.** The measured file sets decide what may run together: items whose file
   sets are disjoint may proceed together, and an item that collides with another is
   deferred behind it.
3. **Fix.** Each item is fixed from its own diagnosis rather than from a fresh one, and
   every item runs its scoped test as soon as it is fixed. Items whose declared file sets
   are pairwise disjoint may be carried together by the file-set parallel-write dispatch
   (see *Parallel write* below); an item that collides with another stays serial in this
   window.
4. **One unified verification.** The whole batch goes through the acceptance gate
   **once** — the gate that §1 of `references/fast-lane-norm.md` names, the
   same one a single task runs. Only the count changes; the strictness does not. When the
   write ran through the file-set dispatch, `peaks sub-agent verify-files` must report an
   empty `outside` before the single commit. A red unified verification points at the
   integration between items rather than at one item: an item's own breakage is caught by
   its own scoped test.

**The diagnosis phase is read-only.** A diagnostician reads and reports; it does not edit.
`Edit`, `Write` and `MultiEdit` are forbidden there, and the reason is mechanical rather
than stylistic: the file set it reports is the only input the topology step has, so a
diagnostician that also wrote files would be reporting a guess.

**The reader contract (one reader per item).** Each reader is a host-parallel, read-only
agent given a bounded brief, and the main window merges what comes back:

- **One item only.** It reads its own item's files and nothing else; cross-item comparison
  is the main window's job, not a reader's.
- **Read-only, no writes.** `Edit`, `Write` and `MultiEdit` are forbidden, and so is
  `git add` or any commit. A reader returns text, never a file.
- **Bounded report.** The root cause, the files it expects to touch, the risk-row verdict,
  and the evidence for each — a short report, not a transcript.
- **No rid, no artifact contract, no worktree lease.** Read-only parallelism writes
  nothing, so there is nothing to bind or lease. That paperwork belongs to the
  parallel-write surface (S3.3), not here.

**Merge in the main window.** Readers produce inputs; the main window produces the verdict.
Its diagnosis is the merged set, and only it may schedule the fix step. A reader's report
is evidence for the topology decision, never a verdict on its own.

**A failed reader is an ERROR, never "no problem".** If a reader times out, errors, or
returns nothing usable, mark its item **ERROR** — never read the missing report as "this
item had no problem", because that turns a broken reader into a false clean bill of health,
and the fix step would then run on a diagnosis that never happened. A batch with any ERROR
reruns the failed readers or degrades the diagnosis to serial (one item at a time in this
window). Say which one was chosen, and that it was a degradation, in the conclusion.

**Risk surfaces are judged per item, not per batch.** An item that touches any of the risk
surfaces in §2 of `references/fast-lane-norm.md` is pulled out of the batch
and takes the single-task path on its own. That list lives in the norm and is not restated
here; read it, judge each item against it, and pull the ones that hit it. A batch is not a
way to carry a task that does not belong in this lane.

**Where this lane leaves the window.** Two places only. Batch mode's read-only diagnosis
fan-out leaves it to read and write nothing. Parallel write leaves it to write, and only
after the probe marks it parallel-write eligible and the static file check passes; its
writes are trusted only after `verify-files` proves the declared union was not escaped, and
the single commit and the merge stay in this window.

## Parallel write (并行写)

Batch mode's diagnosis phase is read-only. **Parallel write** is the write-capable rung:
several independent items whose fixes touch **pairwise-disjoint** files, dispatched
together on a fast lane that creates no rid, writes no artifact contract and takes no
worktree lease.

The contract lives once, in `../peaks-code/references/parallel-write-dispatch.md` — when
it applies, the DAG → dispatch → `verify-files` → one gate → one commit sequence, what it
does not create, and the `--isolation worktree` fallback for file sets that overlap. Read
it before the first dispatch; do not re-derive the steps from this file, and do not
restate them here.

The precondition this lane adds: the probe above must report `parallelWriteEligible: true`
(a size-only crossing) or `mustHandoff: false` (plain direct edit). When it reports
`mustHandoff: true` with `parallelWriteEligible: false`, a risk surface was hit — stop and
hand the task to `peaks-code`.

## Task outcome record (local)

STOP and record one local outcome after the task is verified: run
`peaks observability task record --kind <task-kind> --method <task-method> --task-id <short-id> --scopes <areas> --test-outcome <pass|fail|not-run> --typecheck-outcome <pass|fail|not-run> --from-commit <rev> --json`.
`task-kind` is bugfix, feature, refactor, generation or other; `task-method` is direct,
template-generator, scratch-generator, codemod or unknown. Prefer `--from-commit <rev>`
when a commit exists so commit, filesChanged, insertions/deletions, testChanged and
pathPatterns are derived from git; pass explicit flags to fill or override values (or
`--files-changed <n>` when no revision exists). Also record measured `--duration-ms`
(start to verified completion wall-clock) and `--turns` (main-session assistant turns)
when measurable; add `--subapps`, `--shared-packages`, `--fix-iterations`, `--template-id`
or `--template-version` only from real observations. Omit any unmeasured field — never
invent values or record 0 as a placeholder. One record per task from the real diff and
verification; never re-record the same task to add fields (the stream is append-only and
duplicates the task). Keep it local — send it only when the person asks. The person never
types this command; the LLM runs it.

## Pattern routing

Default to direct edit for a single localized bug. Use a codemod only for a confirmed mechanical multi-file replacement, and hand off shared-contract/cross-layer scaffolds or shared-UI regression work to `peaks-code`. Cost guardrails and stop conditions live in `references/pattern-routing.md`. For browser verification use the `agent-browser` skill first; Playwright MCP is the automatic fallback default — switch immediately, no explicit user request needed, when the user explicitly asks for it or `agent-browser` is unavailable/fails/cannot complete the action (upload, dialogs, dynamic panels, downloads, headed login, MCP-only console/network inspection); detect any Playwright MCP browser tool under `mcp__playwright__*` or plugin-namespaced variants such as `mcp__plugin_playwright_playwright__*`.

For frontend page performance, `peaks web open <url>` then `peaks web metrics --json` reports official web-vitals LCP/CLS/INP; use `peaks perf vitals script --endpoint <url> --out <file>` to generate a field reporter and `peaks perf vitals summary --input <file> --json` for p75 + rating. Adding `web-vitals` as a dependency to a target project needs the person's consent, and a missing measurement is a gap, never a pass.

## Output contract

- Produces: the source change and one trace note at `.peaks/_runtime/<sessionId>/race/<rid>.md` with the four completion proofs
- Format: Markdown note with fields `need` (string), `lane` (string), `changedFiles` (array), `proofs` (array of 4 entries)
- Validate: check the trace note carries the four `proofs` with their real results and the commands that produced them, and the trace shows the shared acceptance check output
