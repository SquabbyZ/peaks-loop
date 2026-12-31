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

# Peaks-Loop Idea

Product discovery for a code repository's product work: from a sentence or document to a brief
`peaks-prd` can write into a PRD. It does not write PRDs, design pages or code.

## Scope

- **In scope:** mode detection, raw-material intake, the five-field confirmation table, three
  perspectives (process / data / role), the entity and state model, four rule classes, minimum
  value units (MVU), priority scoring, roadmap, handoff brief.
- **Out of scope:** PRD writing (`peaks-prd`), visual direction (`peaks-design`), implementation
  (`peaks-rd` inside `peaks-code`), non-product work.
- **Sibling lanes:** `peaks-prd` turns the brief into a PRD; `peaks-design` turns the five-state
  page list into a design direction; `peaks-code` implements.

## The flow (one step at a time, each with a user gate)

Flow: mode → intake → confirm → model → slice/rank → handoff.

1. **Mode** → mode + evidence in `brief-<rid>.md`. Infer `toC` / `toB` / `toG` from the person's
   words with evidence, then ask them to confirm the mode as a plain choice. The mode changes the
   question set and compliance weight, not the skeleton. A mode already recorded in the project
   contract is reused and said so.
2. **Intake** → fact list. Collect raw material (pasted text, a Feishu link via `peaks-feishu`,
   meeting notes). Every line names who said it and its source. Unstated items are
   **unmentioned**, never filled in. Each inference is a **doubt** with its basis; more than three
   doubts means stop and ask for more material. If a Feishu link fails, fall back to the browser
   capture path in `peaks-prd`; if both fail, ask the person to paste the text and name which step
   failed.
3. **Confirm the requirement** → five-field table in `brief-<rid>.md`: who raised it (requester
   and business owner), verbatim words, one concrete scenario (who, when, stuck where), a
   measurable acceptance condition, and what this version will **not** do. Pin a vague request:
   replay it back, let the requester draw "changes / does not change", add counter-examples, and
   write the three lines (what changes, what does not, when it takes effect) for a yes. Run the
   six-dimension readiness check (`references/readiness-checklist.md`) and calibrate with
   `references/requirement-examples.md`. The person confirms acceptance and not-doing before
   anything moves.
4. **Model** → `model-<rid>.md`: process / data / role perspectives first; at most 15 entities,
   each requirement on exactly one; each entity's state machine with three abnormal paths
   (cancelled, stuck, returned); data-flow impact (mark every changed box; more than two boxes is
   not a small requirement); four rule classes (validation, flow, business logic, exception).
5. **Slice and rank** → `mvu-<rid>.md`. Run the value judgment in
   `references/value-judgment.md`: evidence chain (real pain → perceptible result → input/output
   matching this stage) plus the seven-dimension score when needed. A fatal line or missing
   evidence chain means **not now** or **to be verified** with the reason; it is not sliced. Cut
   **at least one** MVU (independently shippable + complete value experience + smallest feature
   set); an unsplittable claim becomes a risk with a reason. Score priority on business value,
   compliance rigidity, cost and strategic fit (0–3 each; LLM proposes, person confirms the
   **order** and may edit). The order is the roadmap.
6. **Hand off** → handoff section in `brief-<rid>.md`: the brief for `peaks-prd`, the five-state
   page list (empty, loading, error, no permission, over-limit) for `peaks-design`, and remaining
   doubts. An open doubt crosses only on the person's explicit acceptance, recorded in the handoff.

### Setpoint freeze — the confirmed product setpoint does not move

Once accepted, the acceptance and not-doing fields **freeze**: record `setpoint: frozen`,
`acceptedBy`, `acceptedAt` and the verbatim choice in `brief-<rid>.md`. A later change is a new
confirmation producing a new brief version; keep the prior version. Never edit a frozen field in
place — the brief's hash is what `peaks code control slice declare --setpoint <brief path>` records
at slice declaration, so a silent edit shows as drift. The LLM runs that command; the person only
speaks or picks.

## Brainstorm, grill, shape — the native loop

A grilling plugin, `superpowers:brainstorming` or `superpowers:writing-plans`, when installed,
may enrich a phase — never run the session or replace the brief.

1. **Diverge — brainstorm.** Write 3–5 candidate directions in the brief: who each serves, the one
   thing it does best, cost, and the assumption it would die on. Add **prior art** (2–3 comparable
   products, standards or post-mortems, one labelled takeaway each) and an **edge-case catalogue**
   (other people touching the same data, empty / duplicate / late / revoked input, permission and
   tenancy boundaries, offline and retry, volume ×100, abuse and quota).
2. **Converge — grill in rounds.** Ask questions whose prerequisites are settled, one round at a
   time, with a recommended answer so "yes" is valid; wait, then recompute. Kill a candidate on a
   named test (`does not help the goal`, `already solved`, `the person does not want it`), never
   on taste. Never ask for a fact the repository already records.
3. **Shape — the plan in `brief-<rid>.md`.** Chosen direction and why; rejected alternatives and
   the test that killed them; milestone slices from the MVU step; acceptance per slice; risks and
   open questions with owners.

**The gate before PRD is `peaks-audit`.** Run the six-dimension audit and record the accepted goal,
its acceptance criteria and the person's confirmation. A brief without an accepted audit goal is
not ready for `peaks-prd` — name the missing dimension instead of passing it on.

## Failure branches

- **If the Feishu read fails -> fall back** to the browser capture path in `peaks-prd`; if both fail -> ask the person to paste the text and name which step failed.
- **If more than three doubts are open -> draft a hypothesis, not a verdict.** Produce the three artifacts with each inferred line marked `假设` and the question that would confirm it; nothing is presented as decided.
- **If the material is unreadable -> stop** and ask for material; do not invent the product.
- **If the table lacks acceptance or not-doing -> keep it open**, label those cells 未提及, and ask; the PRD gate stays closed, the brief is still written.
- **If the person rejects the inferred mode -> re-infer** from their words and re-ask; do not pick for them.
- **If a reference cannot read a source -> say so** and record it as unmentioned.

## Artifacts

Under `.peaks/_runtime/<sessionId>/idea/` (runtime, gitignored): `brief-<rid>.md` (facts, doubts,
five-field table, mode + evidence, handoff), `model-<rid>.md` (entities, state machines, data-flow
impact, rule classes), `mvu-<rid>.md` (MVUs, priority scores with reasons, roadmap). Nothing is
copied into the repository.

## What the person does

Only speak (or paste) and pick: confirm the mode, acceptance condition, not-doing list and MVP
cut. Never type a command, hand-author JSON, or fill a field the LLM could read from the material.

## Hard rules

- **Never fabricate.** A quote, frequency, metric or competitor claim not in the material is a doubt, not a fact.
- **Never decide for the person.** Mode, acceptance, not-doing and the MVP cut are theirs.
- **The five-field table is the entry gate.** Missing acceptance or not-doing means not ready — say so, do not proceed.
- **Receiving a request is not proof of value.** Without its evidence chain a request stays **to be verified**; the verdict and seven-dimension score are recommendations the person confirms.
- **No PRD here** — hand off when the brief is ready. **No page design here** — the five-state list is a requirement.
- **Mode is evidence-based.** A guess without evidence is a question, not a mode.
- **Nothing numeric is a requirement yet.** MVU order, week ranges, thresholds, page counts and capacity figures are **candidates** labelled `候选` and tied to the confirming question; never present a default scope as the plan.
- **STOP before any publish or push:** never commit the brief — it stays under `.peaks/_runtime/<sessionId>/idea/`.

## References

- `.peaks/standards/loop-engineering-guidelines.md` — shared red lines (RL-0..RL-9).
- `references/modes.md` — toC / toB / toG question sets and compliance emphases; §消费者决策模型选型对照 for decision-type and journey-stage prompts (LLM-internal heuristic, no extra user questions).
- `references/methods.md` — method cards behind each step.
- `references/artifacts.md` — the three artifact templates and handoff shape.
- `references/value-judgment.md` — evidence chain, three-layer value judgment, seven-dimension score.
- `references/readiness-checklist.md` — six-dimension readiness check before confirmation.
- `references/requirement-examples.md` — weak/strong pairs for pain, result, acceptance, not-doing, boundary and test cases.
- `references/external-skill-catalog.md` — reference-only catalog of external requirement-analysis AI skills.

## Output contract

- Produces: `.peaks/_runtime/<sessionId>/idea/brief-<rid>.md`, `model-<rid>.md` and `mvu-<rid>.md`
- Format: Markdown brief with required sections Fact list, Doubts, five-field table, mode and handoff; fields `mode` (string), `acceptance` (string), `notDoing` (string), `mvpCut` (string)
- Validate: check all three files exist under `.peaks/_runtime/<sessionId>/idea/` and the brief carries the handoff section for `peaks-prd`
