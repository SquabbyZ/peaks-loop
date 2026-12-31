---
name: peaks-code
description: Code-domain loop engineering orchestrator for the Peaks-Loop skill family. Use when the user asks Peaks-Loop to handle a code-repo workflow end-to-end (端到端/全流程/需求开发), especially from a product document (PRD/飞书文档/Feishu doc) through implementation and validation. Coordinates peaks-prd, peaks-rd, peaks-qa, peaks-ui, peaks-sc, and peaks-txt while preserving user confirmation gates. Triggers on `/peaks-code`, "peaks code", "全流程开发", "端到端迭代". General primitives (peaks-resume / peaks-status / peaks-test) are sibling skills, not children.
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

> **Detached sub-agent mode.** For true parallelism with isolated context windows, dispatch with `--mode detached --vendor <claude|codex|copilot>` (real OS process via `ProcessSupervisor`; 5–8KB minimum prompt slice; durable state under `.peaks/_runtime/<sid>/detached/<rid>/compact/<n>.json`; status in `.peaks/_runtime/<sid>/detached/<rid>/status.json`; `--no-throttle --max-concurrent <N>` default 8). Emit one line before every detached dispatch: `⏳ Spawning detached sub-agent via <vendor>: rid=<rid> (ETA ~60s)`. Default mode stays `in-process`. Full contract: `references/sub-agent-dispatch.md` §"Detached Mode".

# Peaks-Loop Code

Peaks-Loop Code is the orchestration facade for the code-domain skill family: identify the scenario, recommend a mode, coordinate role skills, produce the handoff report. Do not collapse role responsibilities into this skill.

## Scope (RL-8 — red line, locked 2026-07-08)

`peaks-code` is a **code-domain long-task loop engineering orchestrator; not a general-purpose orchestrator.** Its red line is in `.peaks/standards/loop-engineering-guidelines.md`.

- **In scope:** end-to-end code-domain workflows — repository scanning, RD planning, code implementation via RD, QA verification, UI changes in a code repo, source-control handoff, code-repo context packaging. Coordinated role skills: `peaks-prd`, `peaks-rd`, `peaks-qa`, `peaks-ui`, `peaks-sc`, `peaks-txt`.
- **Out of scope:** research / content / product / medical / non-code domains — each an independent `peaks-*` skill importing `.peaks/standards/loop-engineering-guidelines.md` and passing `peaks skill lint --category loop-engineering-readiness`; not subclasses or variants of `peaks-code`.
- **An unclear requirement is dispatched, not guessed.** A product need the person has not framed (a sentence, a doc link, "要不要做") goes to `peaks-idea` (discovery brief) or `peaks-race-idea` (single-requirement triage); `peaks-prd` reads that brief instead of re-deriving it.
- For method selection, canvases, 90-point scorecards and the feedforward quality contract, use `../peaks-methodology/SKILL.md` (code-domain only; not a second orchestrator).

## Code-Change Red Line (BLOCKING — read before ANY tool call)

**Peaks-Loop Code is an orchestrator, NOT an implementer. You MUST NOT write, edit, or modify any application source code directly.** Every code change goes through `peaks-code → RD → QA → verdict`. If you catch yourself about to write code, STOP and hand off to RD. Before declaring a workflow complete, run `peaks workflow verify-pipeline --rid <rid> --project <repo> --json`.

- **Hard-blocked path families (orchestrator may NOT Edit/Write):** `src/`, `tests/unit/`, `tests/integration/`, `config/`, `bin/`, and the repo `scripts` directory. ANY direct `Edit` / `Write` / `MultiEdit` there is a hard error.
- **Allowed path families:** `.peaks/**`, `.peaks/_runtime/**`, `skills/**/SKILL.md` and other skill manifest files, `docs/**`.
- **Two-layer gate — do NOT bypass either.** (1) LLM-level `peaks code orchestrator-can-do --slice-spec '<task>' --json` must return `canDoInSession: false` with `blockers: ["requires-sub-agent-dispatch"]` for source changes. (2) Tool-level PreToolUse `peaks code-gate` exits 2 with stderr `PEAKS_CODE_PROHIBITED_DIRECT_EDIT: <file>... use 'peaks sub-agent dispatch rd'`. The rule lives once in `src/services/hooks/pre-tool-code-gate.ts` (path arithmetic `gate-path-normalize.ts`, payload dir `hook-payload-cwd.ts`); the `.sh` sibling is a thin wrapper that execs `peaks code-gate` with a fallback only where no Node CLI is reachable.
- **If you reach for Edit/Write on `src/**`, STOP and run:** `peaks sub-agent dispatch rd --prompt '<task>' --graph-node <nid> --workflow-id <wid> --request-id <rid> --project . --batch-id <uuid> --json`. `--graph-node` and `--workflow-id` are optional (provisioning happens on demand); the RD sub-agent owns the actual `Edit`/`Write`/`MultiEdit`.

## Startup sequence, gates and 24h mode

**Startup (MANDATORY, in order; full text `references/startup-sequence.md`):** Step 0 workspace → 0.5–0.87 preflight → 0.8 job shape → 0.9 unformed need → 1 mode → 2/PRD → 2.3/2.5 → 3 RD → … Run `peaks fresh-context preflight --prompt "<request>" --json` first (Context7 then WebSearch, ≤5 directives in `.peaks/_runtime/<sessionId>/fresh-context.md`, fail-soft, kill-switch `freshContext.enabled`). `peaks code detect-job` persists `.peaks/_runtime/<sessionId>/job-shape.json` (BLOCKING; missing blocks at `read-job-shape` with `JOB_SHAPE_NOT_DECIDED`); read an existing job shape before planning and cite it for every cap. `peaks code orchestrator-can-do --slice-spec '<text>' --json` evaluates boundary questions before pushing a slice to the next session.

**Step 0.9 — Unformed need → peaks-idea (BLOCKING gate).** Before mode selection, judge whether the request is a formed requirement. An unformed need (raw idea, one sentence, a doc link, "要不要做") MUST go through `peaks-idea` (full discovery) or `peaks-race-idea` (one-requirement triage); peaks-code continues only from the brief it produces. The gate may be skipped ONLY with a recorded natural-language reason (existing PRD/brief, precise file+change, explicit user framing); a silent skip is not a skip. The person never types a CLI verb. Full contract: `references/startup-sequence.md` §"Step 0.9".

**Missing input stops the run.** When the product document, target repo or another seed input is absent, answer with the checks that ran, the exact missing input and how to supply it — no scope menu, feature breakdown, acceptance defaults or preview plan.

**Step 2.5 — Best-practice scan (BPS).** Between PRD and RD, the LLM queries Context7 (priority 1) then WebSearch, writes `.peaks/_runtime/<sessionId>/best-practice/lookup-results.json`, runs `peaks best-practice-scan --project <repo> --intent "<goal>" --lookup-results <file>` and picks one recommendation with a reasoning block; a ⚠️ catch gate needs the person's explicit ack/pick/reject. When lookup cannot run, the sub-step is SKIPPED (`BEST_PRACTICE_SCAN_SYNTHETIC_LOOKUP` / `BEST_PRACTICE_SCAN_NO_FRAGMENTS`), never fabricated; `--intent` is required.

**Auto-compact and 24h mode.** Zero-pause contract: the LLM runs `peaks code auto-compact` itself; never write "ask the user to compact" or hand the person a CLI verb. Probes: `peaks skill presence` reports `auto-fire` ≥ 0.80 and `pre-compact` ≥ 0.85; `peaks code context-now` reports `auto-compact-now` ≥ 0.85 and `red-line` ≥ 0.95; **the earlier of the two governs — 0.80, not 0.85**. `red-line` requests compaction and keeps working. 24h mode is an orchestrator flag, not a new skill (`peaks session 24h-mode state|transition|attempts|reset`; snapshot `.peaks/_runtime/<sessionId>/24h-state.json`); triggers T1–T5, buckets A/B/C; never introduce a sibling `peaks-24h` skill; SquabbyZ sole-author rule (no AI co-author trailer).

**Technical design — diverge before dispatch.** Before an RD dispatch, write 2–4 candidate technical approaches (constraint, trade-off, killing assumption), plus prior art in the codebase; grill the surviving options one round at a time (failure/retry, concurrency, migration/rollback, tenancy, operability, blast radius) and record answers in the same brief. The dispatch carries the chosen option and why, rejected options and the test that killed them, open risks and invariants; RD disagrees → re-run the grill. Read `references/architecture-methodology.md` first (quality attributes, views, modelling triggers, domains, ADRs, fitness checks). The product setpoint is input, not a variable: never soften an accepted criterion inside peaks-code; hand back to `peaks-idea`/`peaks-prd`. Record the brief with `peaks code control slice declare --rid <rid> --setpoint <brief path>` (`--setpoint none --setpoint-reason "<why>"` only when none exists); `slice show --rid <rid>` reports `frozen|changed|none|unset`.

**Superpowers boundary (BRIDGE, MANDATORY).** Superpowers skills are reference material, not workflows peaks-code runs; never auto-replace `peaks-rd`/`peaks-qa`/`peaks-ui`/`peaks-sc`/`peaks-txt`; `superpowers:writing-plans`/`executing-plans` are never dispatched directly. Product ideation lives in `peaks-idea`/`peaks-race-idea`; technical design lives here; design direction belongs to `peaks-design`/`peaks-race-design`. Self-check before any tool call: is this a superpowers auto-runner or a peaks-rd/peaks-qa dispatch? If it short-circuits peaks-rd, STOP and dispatch via `peaks sub-agent dispatch rd`.

**Worktree governance (3 layers).** L1 sub-agent prompt (`MUST NOT`), L2 hook lifecycle gate (`peaks hooks install` → `peaks gate enforce`; deny codes `REQUIRED / EXPIRED / REQUEST_MISMATCH / CONSUMED / FILE_INVALID`), L3 IDE `permissions.deny`. Sub-agents MUST NOT use raw `git worktree add`; the only authorized path is `peaks worktree spawn --rid <rid> --role <role> --purpose <text>` (fallback: L2 hook + `peaks worktree auth grant`). Artifacts go under `.peaks/_runtime/<sessionId>/<role>/requests/` in MAIN. See `references/worktree-governance.md`.

## Karpathy guidance (Slice 1/6 — karpathy prompt-injection-lift)

Role-skill paths live under `bee/` (e.g. `skills/bee/peaks-rd/SKILL.md`). Every sub-agent dispatch (`peaks-prd`, `peaks-rd`, `peaks-qa`, `peaks-ui`, `peaks-sc`, `peaks-txt`) MUST receive the 4 Karpathy guidelines. Append the verbatim block from `skills/bee/peaks-rd/references/rd-sub-agent-dispatch.md` §"Karpathy-guidelines context" to the dispatch prompt. Canonical skill id: `andrej-karpathy-skills:karpathy-guidelines`. Summary: **#1 Think Before Coding**, **#2 Simplicity First**, **#3 Surgical Changes**, **#4 Goal-Driven Execution**.

## Fan-out, dispatch and repair loop

- **Fan-out is mandatory.** When the slice DAG has ≥ 2 leaves at one topological level, dispatch via `peaks sub-agent dispatch --from-dag <dag-file>` (DAG `.peaks/_runtime/<sessionId>/sc/slice-dag.json`; wall-time ≈ max, not sum); no serial opt-out. See `references/swarm-dispatch-contract.md`, `references/sub-agent-dispatch.md`, `references/fanout-mandatory.md`.
- **Fast-lane file-set dispatch:** two or more independent items over pairwise-disjoint files with no risk surface → `peaks sub-agent dispatch --from-dag <dag-file> --lane fast`, then `peaks sub-agent verify-files`, one gate, one commit. Contract in `references/parallel-write-dispatch.md`.
- **Choose the implementation shape before editing.** Name the method card in `references/task-pattern-routing.md` (direct edit / codemod / template generator / contract adapter) when dispatching RD, instead of defaulting every task to hand-written generation.
- **Before claiming anything is in progress**, run `peaks sub-agent liveness --json` and read `data.anyLive`; in Claude Code also pass `ListAgents` results via `--observed-agents <file>`. A dispatch not in the list is "not running".
- **Mandatory RD→QA repair loop** (AUTO-PROCEED): after `peaks-rd`, auto-route to `peaks-qa`; cap 3 cycles; on the 3rd failure emit a blocked TXT handoff (`references/micro-cycle.md`). Under `peaks code plan --fast` the loop is off (`repairLoop: !opts.fast`); fast-mode requirements and the risk list live in `references/fast-lane-norm.md`.
- **Sub-agent context governance (G7–G9):** metadata-only view (~200 chars), on-demand Read; 50% soft warn, 75% `CONTEXT_NEAR_LIMIT`, 80% hard reject (`references/context-governance.md`). **Large tool output (BLOCKING):** output > 2 KB must not be dumped into context — use `--summary` where offered, else write to a file and read the slice needed (`peaks code context-audit` measures per group). **Cross-batch signal:** `peaks sub-agent share / shared-read / await` (≤1KB warn / ≥64KB reject; `.peaks/_sub_agents/<sessionId>/shared/`).

## Default runbook

`references/runbook.md` holds the CLI sequence; `assisted`/`strict` pause at `[CONFIRM]` (the transition throws `CONFIRMATION_REQUIRED`; ask via `AskUserQuestion`, then re-run with `--confirm`); `full-auto`/`24h` auto-proceed. Mirror new CLI commands into `references/runbook.md`. **Micro-cycle:** slice-internal fixes follow `references/micro-cycle.md`; slice boundaries use `peaks slice check`. **Request types / workflow order / gates A–G:** `references/workflow-gates-and-types.md` (keep in lockstep). **Project scan:** `peaks workspace init` / `peaks project context` maintain `.peaks/project-scan/project-scan.md` (+4 templates); read `references/project-scan-checklist.md`; frontend-only detection via `peaks scan archetype --json` (`references/frontend-only-mode.md`). **Task-pattern routing:** `references/task-pattern-routing.md`. **Project standards preflight:** `peaks standards init/update --project <path> --dry-run` (reflect the project scan, never a generic template). **Refactor mode:** `references/refactor-mode.md` (≥95% UT coverage, split broad refactors, 100% acceptance per slice). **Quality-gate commands:** `peaks request lint`, `peaks request repair-status`, `peaks scan request-type-sanity`, `peaks scan libraries`, `peaks slice check`, `peaks request transition`, `peaks lint [--scope <path>] [--format json]` (`references/quality-gate-cheatsheet.md`). **Completion handoff:** refresh standards, TXT compact capsule; presence clear is delegated to the last downstream skill.

## Runbook, workflow, references and memory
- **Step 11 — Memory sediment (BLOCKING on workflow complete).** Code MUST NOT declare complete until Step 11 produced ≥1 file in `.peaks/memory/` OR the user explicitly approved no-sediment via `AskUserQuestion`. Canonical: `peaks memory extract --project <repo> --artifact .peaks/_runtime/<sessionId>/txt/handoff.md --apply --json`; `.peaks/memory/` is the authority (IDE memory dir is a read-only session note; `peaks memory ingest --apply`, `peaks memory reindex --apply`). Substeps → `references/step-11-memory-sediment.md` + `references/runbook.md` §Step 11.
- **Request transitions:** every request moves `spec-locked → implemented → qa-handoff → handed-off` plus `peaks memory extract`; half-finished state files are pollution.
- **Measured fidelity diff** after implementing a page: `peaks design diff --expected <draft.png> --actual <screenshot.png>` and `peaks design critique ... --design <draft.png> --url <url>` (advisory; rules in `../peaks-design/references/implementation-fidelity-and-system.md`).
- **GStack / browser / external refs / codegraph / visuals:** `references/gstack-integration.md` + `references/browser-workflow.md` (`agent-browser` first; Playwright MCP automatic fallback); `references/external-references.md` + `references/external-skill-invocation.md` (3rd-party integrations via Peaks CLI only; `peaks capabilities`; never run upstream installers); Codegraph is untrusted supporting evidence: `peaks codegraph affected --json` never approves scope, design or a QA verdict; RD writes `.peaks/_runtime/<sessionId>/rd/codegraph-context.md` (`references/codegraph-orchestration.md`); optional `references/visual-explanations.md` (assets under `.peaks/_runtime/<sessionId>/design/visuals/<rid>/`).
- **Checkpoint resume / control loop:** `references/checkpoint-resume.md` (Session/Thread/Turn, idempotency key, intent, context quarantine); `references/control-loop.md`.
- **Task outcome record (local):** at the verification gate after verification run `peaks observability task record --kind <task-kind> --method <task-method> --task-id <short-id> --scopes <areas> --test-outcome <pass|fail|not-run> --typecheck-outcome <pass|fail|not-run> --from-commit <rev> --json`; omit unmeasured fields, one record per task, keep local unless asked; the LLM runs it.

**Workflow order (each stage produces its artifact).**

1. **PRD** — `peaks-prd` writes the immutable `prd/handoff-<rid>.md` (schemaVersion: 2, sha256-locked).
2. **RD** — `peaks sub-agent dispatch rd` writes `rd/requests/<rid>.md`, the quality contract and the source changes.
3. **QA** — `peaks-qa` writes `qa/test-cases/<rid>.md`, `rd/code-review-<rid>.md` and the verdict.
4. **Final** — transitions `qa-handoff → handed-off` and the TXT handoff capsule.

If a required artifact is missing → `peaks request transition` refuses with `PREREQUISITES_MISSING`; repair it before proceeding (cap 3 repair cycles).

## Hard rules (do not bypass)

- **Never** edit `src/`, `tests/unit/`, `tests/integration/`, `config/`, `bin/` or the repo `scripts` directory directly — dispatch `peaks-rd`.
- **Never** let a sub-agent run the superpowers chain (`brainstorming` → `writing-plans` → `git worktree add`); dispatch `peaks-rd` / `peaks-qa` and keep superpowers as reference only.
- **Never** create a date-prefixed / change-id directory at the top level of `.peaks/`; session artifacts live under `.peaks/_runtime/<sessionId>/` (`.gitignore` + `tests/unit/workspace/top-level-change-id-guard.test.ts` enforce it).
- **Never** write "ask the user to compact" or hand the person a CLI verb — auto-compact and every command are the LLM's job.
- **Never** hand-edit design/audit evidence, and never let codegraph output drive scope or a verdict.
- Without the user's explicit authorization in this conversation (a gate), **never** commit, push, merge or release.

## References

Index of `references/` (read on demand; list the directory directly). Top-5 by usage: `runbook.md`, `sub-agent-dispatch.md`, `micro-cycle.md`, `worktree-governance.md`, `workflow-gates-and-types.md`. Also: `control-loop.md`, `checkpoint-resume.md`, `step-11-memory-sediment.md`, `architecture-methodology.md`, `frontend-toolchain-and-build.md`, `frontend-performance-and-observability.md`, `frontend-architecture-and-delivery.md`, `frontend-quality-and-governance.md`, `frontend-design-system-engineering.md`, `visual-explanations.md`, `task-pattern-routing.md`, the package-and-tag gate procedure lives in `release-flow.md` (confirm with the person before shipping).

## Output contract

- Produces: the orchestrated artifact set — PRD handoff, RD/QA requests, `rd/code-review-<rid>.md`, `rd/karpathy-review-<rid>.md` and changed source files
- Format: Markdown and JSON records with required fields `requestId` (string), `state` (string), `gateEvidence` (object), `changedPaths` (array)
- Validate: check `peaks request transition <rid> --role rd --state qa-handoff` accepts and the required review artifacts exist
