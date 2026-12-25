---
name: peaks-idea
description: Product-discovery orchestrator for the Peaks-Loop skill family. Use when the person describes a product need, pastes a requirement document or link, or asks whether a requirement is worth building and how to frame it (产品想法 / 需求分析 / 需求梳理 / PRD 之前想清楚). Detects the product mode (toC / toB / toG), walks the confirmation table and the entity model, and hands an idea brief to peaks-prd. The person only speaks or picks; the LLM runs everything.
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

# Peaks-Loop Idea

Product discovery for a code repository's product work: from a sentence or a document to a brief
that `peaks-prd` can write into a PRD. It does not write PRDs, design pages, or code — it makes
the requirement clear enough that those steps have something true to work from.

## Scope

- **In scope:** product mode detection, raw-material intake, the five-field confirmation table,
  the three perspectives (process / data / role), the entity and state model, the four rule
  classes, minimum value units, priority scoring, the roadmap, and the handoff brief.
- **Out of scope:** writing the PRD (that is `peaks-prd`), visual direction (that is
  `peaks-design`), implementation (that is `peaks-rd` inside `peaks-code`), and anything
  non-product (research, content, marketing).
- **Sibling lanes:** `peaks-prd` turns this brief into a PRD; `peaks-design` turns the
  five-state page list into a design direction; `peaks-code` implements. This skill never
  takes over their work, and they never ask it to decide for the person.

## The flow (one step at a time, each with a user gate)

1. **Mode.** From the person's words, infer `toC` / `toB` / `toG` with the evidence that drove
   the guess, then ask the person to confirm the mode as a plain choice. The mode changes the
   question set and the weight of compliance — not the skeleton. A project that already records
   a mode in its contract reuses it and says so.
2. **Intake.** Collect the raw material (pasted text, Feishu link read through `peaks-feishu`
   when available, meeting notes) into a fact list. Every line names who said it and where it
   came from. Anything the material does not say is recorded as **unmentioned**, never filled
   in. List every inference as a **doubt** with its basis; more than three doubts means stop
   and ask the person for more material. When the source is a Feishu link and the capability
   cannot read it (not installed, or a cross-tenant document), fall back to the browser capture
   path in `peaks-prd`; only when both fail, ask the person to paste the text — and say which
   step failed rather than pretending the document was read.
3. **Confirm the requirement.** Fill the five-field table in `brief-<rid>.md`: who raised it (requester and business
   owner), the verbatim words, one concrete scenario (who, when, stuck where), a measurable
   acceptance condition, and what this version will **not** do. Pin a vague request before
   confirming: replay it back on the spot, let the requester draw "changes / does not
   change", add the counter-examples, and write the three lines down (what changes, what
   does not, when it takes effect) for a yes. Then run the six-dimension readiness check
   (`references/readiness-checklist.md`) beside the five-field table and calibrate the
   acceptance and not-doing wording with the pairs in `references/requirement-examples.md`.
   The person confirms the acceptance column and the not-doing column before anything else moves.
4. **Model.** Write `model-<rid>.md`: three perspectives first — process, data, role — then the entities (at most 15;
   every requirement hangs on exactly one), each entity's state machine with the three abnormal
   paths (cancelled, stuck, returned), the data-flow impact (mark every box a change touches;
   more than two boxes means it is not a small requirement), and the four rule classes
   (validation, flow, business logic, exception).
5. **Slice and rank.** First run the value judgment in `references/value-judgment.md`: the
   evidence chain and the three layers (real pain → perceptible result → input/output
   matching this stage), plus the seven-dimension score when a review needs one ruler. A
   request that hits a fatal line or lacks its evidence chain is recorded as **not now** or
   **to be verified** with the reason; it is not sliced. Cut **at least one** minimum value unit (independently shippable + a
   complete value experience + the smallest feature set) and record each unit in
   `mvu-<rid>.md`; a requirement that claims to be
   unsplittable is recorded as a risk with the reason, never silently shipped whole. Score
   priority on business value, compliance rigidity, cost and strategic fit (0–3 each; the LLM
   proposes scores with reasons, the person confirms the **order**, and may edit scores). The
   order is the roadmap.
6. **Hand off.** Write the idea brief for `peaks-prd`, the five-state page list (empty, loading,
   error, no permission, over-limit) for `peaks-design`, and the doubts that remain. An open
   doubt may cross the handoff only when the person explicitly accepts it; the acceptance is
   recorded in the handoff section, never left implicit.

### Setpoint freeze — the confirmed product setpoint does not move

After the person confirms the acceptance column and the not-doing column, those two fields
**freeze**. Record `setpoint: frozen`, `acceptedBy`, `acceptedAt` and the person's verbatim
choice in `brief-<rid>.md`; quote the choice, never paraphrase it.

A later change is a new confirmation that produces a new version of the brief: the person
confirms the new acceptance or not-doing, the file keeps the prior version and its
confirmation, and the change is recorded. Never edit a frozen field in place — the brief's
hash is what `peaks code control slice declare --setpoint <brief path>` records when the
slice is declared, so a silent edit shows as drift. The LLM runs that command; the person
only speaks or picks.

## Brainstorm, grill, shape — the native loop (no plugin required)

This loop is the behaviour, written here so a machine with only peaks-loop gets the full result.
A grilling plugin (`mattpocock-skills`), `superpowers:brainstorming` or
`superpowers:writing-plans`, when installed, may enrich a phase — never run the session, never
replace the brief.

1. **Diverge — brainstorm before questions.** Write 3–5 candidate directions or solutions. Each
   carries: who it serves, the one thing it does best, what it costs, and the assumption it would
   die on. Add **prior art**: 2–3 comparable products, standards or public post-mortems, and the
   one thing worth taking from each — every borrowed idea is labelled with its source and is
   never pasted wholesale. Add an **edge-case catalogue**: other people who touch the same data,
   empty / duplicate / late / revoked input, permission and tenancy boundaries, offline and retry,
   volume ×100, abuse and quota, and what the person sees at each.
2. **Converge — grill in rounds.** Ask the questions whose prerequisites are settled, one round at
   a time; attach your recommended answer to each so "yes" is a valid reply; wait for the person,
   then recompute. Kill a candidate on a named test (`does not help the goal`, `already solved`,
   `the person does not want it`), never on taste. Do not front-load every question, and never ask
   for a fact the repository already records.
3. **Shape — the plan the brief carries.** The chosen direction and why; the rejected alternatives
   with the test that killed them; the milestone slices from the MVU step; acceptance per slice;
   risks and open questions with who answers them. This is the plan shape a plan-writing plugin
   advises, produced here from the file.

**The gate before PRD is `peaks-audit`.** Before the brief is handed off, run the six-dimension
audit and record the accepted goal: the audit goal, its acceptance criteria and the person's
confirmation. A brief without an accepted audit goal is not ready for `peaks-prd` — say which
dimension is missing instead of passing it on.

## Failure branches

- **If the Feishu read fails -> fall back** to the browser capture path in `peaks-prd`; if both fail -> ask the person to paste the text and name which step failed.
- **If more than three doubts are open -> draft a hypothesis, not a verdict.** Still produce the three artifacts — mode with its evidence, five-field table, entity model with a state machine — but every inferred line carries `假设` and the question that would confirm it, and the answer ends with the picks. Deferring the model leaves the person nothing to react to; the rule is that nothing is presented as decided, not that nothing is written.
- **If the material is unreadable (one sentence with no object, or a source that failed) -> stop** and ask for material; do not invent the product.
- **If the five-field table is missing acceptance or not-doing -> keep it open**, label those two cells 未提及, and ask; the gate to PRD stays closed, but the brief is still written.
- **If the person rejects the inferred mode -> re-infer** from their words and re-ask; do not pick one for them.
- **If a reference cannot read a source -> say so** and record it as unmentioned; do not pretend the source was read.

## Artifacts

Written under `.peaks/_runtime/<sessionId>/idea/` (runtime, gitignored):

Flow: `brief-<rid>.md` → `model-<rid>.md` → `mvu-<rid>.md` → handoff inside `brief-<rid>.md` for `peaks-prd`.

- `brief-<rid>.md` — fact list, doubts, five-field table, mode and its evidence.
- `model-<rid>.md` — entities, state machines, data-flow impact, rule classes.
- `mvu-<rid>.md` — minimum value units, priority scores with reasons, roadmap.
- The handoff section inside `brief-<rid>.md` carries what `peaks-prd` reads; nothing is copied
  into the repository.

## What the person does

Only two things: speak (or paste) and pick. They confirm the mode, the acceptance condition,
the not-doing list, and the MVP cut. They never type a command, never hand-author JSON, and
never fill a field the LLM could read from the material itself.

## Hard rules

- **Never fabricate.** A user quote, a frequency, a metric or a competitor claim that the
  material does not contain is a doubt, not a fact.
- **Never decide for the person.** Mode, acceptance, not-doing and the MVP cut are theirs; the
  LLM proposes and explains.
- **The five-field table is the entry gate.** Missing acceptance or missing not-doing means the
  requirement is not ready — say so, do not proceed.
- **Receiving a request is not proof of value.** A request without its evidence chain stays
  **to be verified**; the value verdict and the seven-dimension score are recommendations
  the person confirms, never decisions the LLM makes alone.
- **No PRD here.** When the brief is ready, hand off; do not start writing the PRD in this skill.
- **No page design here.** The five-state list is a requirement, not a visual direction.
- **Mode is evidence-based.** A guess without evidence is a question, not a mode.
- **Nothing numeric is a requirement yet.** MVU order, week ranges, acceptance thresholds, page counts and capacity figures are **candidates** in the brief — label each one `候选` and tie it to the question that would confirm it. Never present a default scope ("fixed assets, single legal entity") as the plan; an unstated fact stays a blocking question.
- **STOP before any publish or push:** never commit the brief — it stays under `.peaks/_runtime/<sessionId>/idea/`, gitignored, so nothing from this skill lands in the repository.

## References

- `.peaks/standards/loop-engineering-guidelines.md` — the shared red lines (RL-0..RL-9) this skill is bound by.
- `references/modes.md` — the toC / toB / toG question sets and compliance emphases.
- `references/modes.md` §消费者决策模型选型对照 — toC decision-type and journey-stage prompts; LLM-internal heuristic, no extra user questions or checkpoints.
- `references/methods.md` — the method cards behind each step (intake, confirmation, modeling,
  MVU, ranking, change control, research).
- `references/artifacts.md` — the three artifact templates and the handoff shape.
- `references/value-judgment.md` — evidence chain, three-layer value judgment and the seven-dimension score.
- `references/readiness-checklist.md` — the six-dimension readiness check before a requirement is confirmed.
- `references/requirement-examples.md` — weak/strong pairs calibrating pain, result, acceptance, not-doing, boundary and test cases.
- `references/external-skill-catalog.md` — reference-only catalog of external requirement-analysis AI skills (five situations → which skill to look at; four things to settle before starting).

## Output contract

- Produces: `.peaks/_runtime/<sessionId>/idea/brief-<rid>.md`, `model-<rid>.md` and `mvu-<rid>.md`
- Format: Markdown brief with required sections Fact list, Doubts, five-field table, mode and handoff; fields `mode` (string), `acceptance` (string), `notDoing` (string), `mvpCut` (string)
- Validate: check all three files exist under `.peaks/_runtime/<sessionId>/idea/` and the brief carries the handoff section for `peaks-prd`
