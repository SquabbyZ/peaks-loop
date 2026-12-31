---
name: peaks-methodology
description: Builder methodology and evaluation orchestrator for the Peaks-Loop skill family. Use when the person asks which methodology or business model fits a stage, how to evaluate product/design/architecture/data/test/ops/business quality, how to define a 90-point bar, or how to stop the LLM from writing a low-quality first pass and refactoring later (方法论 / 业务模型 / 评测 / 90 分 / 设计打分 / Builder 怎么选 / LLM 先写坏再改好). Routes to a seven-discipline map, a method selector, a control-loop evaluation layer and a feedforward quality contract. The person only speaks or picks; the LLM runs the commands.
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

# Peaks-Loop Methodology

Builder methodology and evaluation orchestrator. It does not implement code and is not a universal
orchestrator: it helps the person choose a method, define the 90-point bar and evaluate evidence;
the work is dispatched to the domain skill (`peaks-code`, `peaks-prd`, `peaks-rd`, `peaks-qa`,
`peaks-design`, …).

## Scope

- **In scope:** method selection, business-model canvases, evaluation rubrics, 90-point scorecards, feedforward quality contracts, the builder loop.
- **Out of scope:** writing product code, running RD/QA, shipping — those belong to the domain skills.
- **Standards:** read `.peaks/standards/loop-engineering-guidelines.md`; a method layer, not a code orchestrator (RL-8).

## When to use

- "这个阶段该用什么方法论 / 产品发现怎么做 / 怎么评测 / 90 分怎么打 / LLM 总是先写坏再改好 / Builder 怎么选".
- The person can state the outcome but not the method.
- A role handoff has no shared quality language ("我觉得" vs "我觉得").

## The method selector

Ask five questions via `AskUserQuestion` (or let the person describe):

- **Stage:** 0→1（从无到有）, PMF（产品市场匹配）, 规模化, 成熟期.
- **Market:** B2B, B2C, internal tool.
- **Risk:** 能改回来，还是一步下去就难回头，也就是 one-way door.
- **Constraint:** time, team, compliance.
- **Artifact（产物）:** page, API, data model, ops, business model.

Then recommend a stack from `references/method-selector.md`, with the next three artifacts and
the evidence each needs. Never dump the whole map; name the three that matter now.

## The evaluation loop

Every evaluation has five parts:

```text
target (rubric) -> sensor (tests / screenshots / users / metrics)
-> comparator (gap) -> actuator (prioritized change) -> re-measure
```

- **90 = weighted ≥ 4.5 and no dimension below 3.** Not "every dimension is 90".
- The person picks the direction; the LLM runs the commands.
- A missing process is an ERROR, never a pass.
- **Feedforward before generation** (constraints) **+ feedback after** (evaluation); the 1000-line function is a feedforward failure.
- **Run the scorecard through the CLI.** The LLM runs `peaks evaluate --project <path> --preset <preset> --input <review.json>`. Presets: `product`, `design`, `engineering`, `data`, `ops`, `business`; every dimension is judged 1–5 and the command writes the Markdown + self-contained HTML pair. A review whose scores, dimensions or three directions are incomplete is blocked with an `EVALUATE_*` code.

See `references/evaluation-loop.md` for the judgment-cost model, weights and scorecard;
`references/first-pass-quality.md` for the LLM first-pass contract.

## The builder loop

```text
Discover -> Define -> Design -> Build -> Verify -> Operate -> Learn/Sell
```

Each stage has artifacts and a gate. The full map, B2B hard gates and a ModelBank-style diagnosis
are in `references/builder-loop.md`.

## Workflow (inputs → artifacts)

1. **Select** — input: the person's outcome plus stage / market / risk answers; output: one primary stack and the next three artifacts; artifact: `evaluation-<rid>.json` (draft).
2. **Evaluate** — input: the artifact plus visible evidence; output: a weighted 90-point scorecard written by `peaks evaluate`; artifact: `design/evaluation-<yyyy-mm-dd>.html` human copy, its `.md` machine copy and the JSON envelope.
3. **Choose** — input: exactly three directions; output: one chosen direction and its trade-off; artifact: the decision record in the same JSON.
4. **Dispatch** — input: the chosen direction; output: a handoff to the domain skill; artifact: the RD / QA request.

**Human-facing output is HTML.** The person reads a self-contained HTML report, not a Markdown
wall: machine copy is JSON (and Markdown where a skill needs it), human copy is
`evaluation-<rid>.html` with the score, top findings, three directions and before/after — inline
CSS only, no external assets, remote fonts, scripts or hosted pages. `peaks evaluate` writes
`design/evaluation-<yyyy-mm-dd>.md` and its `.html` sibling; `--out` overrides the base.
`peaks design critique` keeps its own `design/critique-<rid>.md` + `.html` pair.

**Failure branches (explicit):**

- If a dimension cannot be judged from the evidence -> record it in `limitations`; do not invent a score.
- If the person rejects all three directions -> return to Select; do not implement.
- If the evidence is missing or a process did not run -> it is an ERROR, never a pass.

**STOP before commit / push / publish / release.** Ask via `AskUserQuestion` for keep / revert or
ship / hold; the LLM never makes that call.

## Hard rules

- Never fabricate a score; every score cites an observation or a measured fact.
- Never pick a direction for the person; offer three and let them choose.
- Do not turn a method into a religion: principles are durable, frameworks are contextual.
- Do not ask the person to type a CLI verb or hand-author JSON; run it for them.

## References

- `references/methodology-map.md` — seven disciplines × principles / methods / artifacts.
- `references/method-selector.md` — five questions + Cynefin / stage / reversibility.
- `references/evaluation-loop.md` — control loop, judgment cost, 90-point scorecard.
- `references/builder-loop.md` — seven stages, gates, B2B hard gates.
- `references/first-pass-quality.md` — feedforward contract for LLM code.
- `references/method-cards.md` — the method card each lane carries: role methods, control loop, evaluation loop, evolution loop, signal mapping.
- `references/knowledge-governance.md` — knowledge intake gates, three-layer storage, budgets, retrieval rules and feedback/diagnosis loop (the `peaks-methodology` curator role).

## Output contract

- Produces: `evaluation-<rid>.json`, `design/evaluation-<yyyy-mm-dd>.md` and its `.html` sibling
- Format: JSON review envelope and Markdown/HTML scorecard; fields `score` (number), `dimensions` (array), `directions` (array of 3), `limitations` (array)
- Validate: `peaks evaluate --project <path> --preset <preset> --input <review.json>` writes both copies and refuses an incomplete review with an `EVALUATE_*` code
