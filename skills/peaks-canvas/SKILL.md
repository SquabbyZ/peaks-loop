---
name: peaks-canvas
description: Visualization orchestrator for the Peaks-Loop skill family. Use when the primary deliverable is a data visualization itself — a knowledge graph or ontology/Wiki relationship view, a node-link or flow diagram, a dashboard, a chart, or a 2D/3D canvas scene (可视化 / 图表 / 看板 / 关系图 / 知识图谱 / 本体 / Wiki 可视化 / 画布 / 节点图). Independent sibling lane to peaks-code and peaks-design that owns the data and visual encoding spec, renderer choice (SVG/Canvas/WebGL), interaction, performance budget, accessibility and visual evidence; source changes go through peaks-rd and verification through peaks-qa. Not for page-level design systems or style-only work (use peaks-design), not for ordinary feature development with an incidental chart (use peaks-code), and not for quick single-chart tweaks (use peaks-race-canvas). Triggers on /peaks-canvas, "peaks canvas", 可视化, 图表, 看板, 关系图, 知识图谱, 图谱可视化, 本体可视化, 画布, 节点图.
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

# Peaks-Loop Canvas

Visualization lane for a code repository: from a visualization request to an accepted visual artifact with data correctness, honest encoding, measured performance and screenshots you can compare. `peaks-canvas` is the full lane; `peaks-race-canvas` is the single-chart fast lane.

## Scope (RL-8 — front-end visualization in code repositories only)

Imports `.peaks/standards/loop-engineering-guidelines.md`; a sibling lane, never a subclass of `peaks-code` or `peaks-design`.

- **In scope:** data charts and dashboards, knowledge graphs / ontology / Wiki relationship views, node-link and flow diagrams, 2D/3D canvas scenes and visualization animation in a code repository — encoding, renderer substrate, interaction/motion, data states, accessibility, performance budget, export and visual evidence.
- **Out of scope:** the project design system, page-level visual style, design tokens and page audits (`peaks-design`); ordinary feature development where a small visual is incidental (`peaks-code`); brand, print or slide design; pure image generation; backend/API design.
- **Sibling-lane boundary:** `peaks-code` and `peaks-design` never dispatch `peaks-canvas`, and `peaks-canvas` never takes over a feature-development flow or the design contract; recommend the switch.
- **Primary-deliverable triage:** page overall style / design system → `peaks-design`; the visualization itself → `peaks-canvas` (quick single-chart tweak → `peaks-race-canvas`); business feature with a small chart → `peaks-code`. If two lanes fit, ask the person one plain question about the outcome they want most.
- **Mixed design + visualization request:** `peaks-design` owns the design contract and tokens first; `peaks-canvas` then consumes the agreed tokens read-only.

## Owned vs delegated

Owned: the visualization request and acceptance (brief, data sample/contract, encoding spec, renderer decision, interaction/states, performance budget, accessibility, export plan), the evidence set and delivery gate, and the full-lane vs fast-lane decision.

Delegated, never done here: **`peaks-rd`** owns every `src/**` and `tests/**` edit (dispatch `peaks sub-agent dispatch rd` with the spec as hard constraints; this window never edits source); **`peaks-qa`** owns verification and regression evidence (dispatch after implementation); **`peaks-design`** owns the `design/` contract, page style and design audit (read its tokens; never rewrite them); **`peaks-prd`** only when a requirement frame is needed first.

## First-version branches

1. **Knowledge graph / ontology / Wiki / node-link (primary).** Relationship views with nodes, links, labels, focus, zoom/pan, filter/search, clustering or expand/collapse, optional 3D. Output: the graph spec (data/encoding/interaction/performance/acceptance).
2. **Data charts and dashboards.** Chart type by data relationship and task, honest axes and baselines, colour meaning, labels, tooltip and selection, states, responsive layout. Output: the chart spec and states list.
3. **3D / Canvas / WebGL / animation.** Spatial scenes, shaders and motion explainers share the skeleton, renderer/perf rules, FPS monitoring and playbooks (e.g. `library-3d-force-graph.md`) when a 3D view or WebGL scene is requested with hardware support and a 2D fallback. Output: the 3D/WebGL spec and fallback plan.

Read `references/visualization-methodology.md` for the checks and `references/visualization-libraries.md` for the library catalog before writing the spec.

## Default flow

1. **Triage.** Confirm the primary deliverable is a visualization; otherwise name the owning lane and stop. Read the project `design/` contract when present and relevant source files; note framework, existing renderer/library, qiankun or other micro-frontend host, and device/GPU assumptions.
2. **Brief.** Write `.peaks/_runtime/<sessionId>/canvas/brief-<rid>.md`: who reads it, what decision it serves, visual kind, data source, must-have result, acceptance and what this version will not do. Ask only for facts the repository cannot answer, in plain language.
3. **Spec.** Write `.peaks/_runtime/<sessionId>/canvas/spec-<rid>.md`: data sample and contract (grain, null/empty/late/duplicate rules, metric calibre, privacy), visual type, encoding (position, size, colour meaning, labels, legend, annotation), interaction/states, breakpoints, renderer decision with hardware probe and fallback, performance budget with fixtures, accessibility, export and micro-frontend lifecycle. Confirm direction and acceptance with the person before any source edit.
4. **Implement.** Dispatch `peaks sub-agent dispatch rd` with the spec, acceptance and rejected alternatives as hard constraints. No source edit happens in this window.
5. **Verify.** Dispatch `peaks sub-agent dispatch qa`, then collect evidence under `.peaks/_runtime/<sessionId>/canvas/evidence/<rid>/`: before/after screenshots (fixed fixture, paused animation, fixed camera/viewport/DPR), data checks, state matrix, a11y check, performance numbers (FPS avg/p95, long-frame share, layout ms, heap), renderer fallback and micro-frontend cleanup. Use `agent-browser` first; Playwright MCP is the automatic fallback default (switch immediately when `agent-browser` is unavailable/fails/cannot complete the action; detect `mcp__playwright__*` or plugin-namespaced variants such as `mcp__plugin_playwright_playwright__*`). Save sampled JSON/screenshots to the evidence folder; Chrome DevTools MCP or a CDP trace for root cause, else bisect layers via `browser_evaluate` (see `references/analysis-feedback.md`). No Playwright dependency is added to the app.
6. **Gate.** A pass needs evidence to match the spec. If a check or measurement fails -> return to peaks-rd with the finding and re-measure the same fixture; never call it passed without evidence. A `blocked` environment problem is not a pass. Output: updated `evidence/<rid>/`.
7. **Deliver.** Summarise what changed, the numbers and paths, remaining risks and any open person choice; output the delivery summary with evidence paths. Never commit runtime screenshots into the repository.

## Analyse and optimise an existing visualization (feedback loop)

When the visual already exists (for example a G6 project needing optimisation), do not restyle blindly. Run `references/analysis-feedback.md`:

1. **Baseline:** fixed fixture/scenario, environment and hardware acceleration, screenshots, FPS average/p95/long frames, layout ms, heap, and a CDP/DevTools trace if the cause is unclear; save the record under `evidence/<rid>/`.
2. **Locate the cause:** split Scripting / Layout / Paint-Composite / GPU / GC, bisect layers one at a time, check per-frame work and leaks; write ranked findings in `.peaks/_runtime/<sessionId>/canvas/analysis-<rid>.md` (symptom → cause → evidence → one-lever fix → risk → expected effect). Pair with `references/visualization-libraries.md` §8 for the FPS meter.
3. **Apply one lever at a time:** update `spec-<rid>.md`, dispatch RD for source edits, QA re-measures on the identical fixture; keep only changes that hit the target without breaching a guard metric; revert and record otherwise.
4. **Feedback:** append each attempt and lesson to `feedback-<rid>.md` (before/after numbers, guard checks, kept/reverted, next time).
5. **Monitoring and early warning:** write `canvas/monitor-<rid>.md` per `references/monitoring-alerting.md` — pick from the five FPS packages (`lite-fps-meter` default dev meter, `stats.js` minimal panel, `stats-gl` for WebGL/Three, `@wesbos/fps-meter` for low-FPS degradation, `monitor-api` for app-level FPS/heap/long-task/React signals), set thresholds + cooldown, define the L1–L4 degrade ladder, keep collection local (no external upload/PII), clean up every monitor on unmount/remount.

## Renderer and performance gate

- **Decide the substrate explicitly:** DOM/SVG, Canvas 2D, WebGL or WebGPU — from primitive count, update frequency, DPR, accessibility needs and whether the scene is truly 3D. The ~1,000 primitive boundary is a heuristic, not a law; verify with fixtures (100 / 1,000 / 5,000 / 10,000 marks) and record the measurement.
- **Probe hardware before promising WebGL/3D.** Without a discrete GPU or with WebGL unavailable/software-rendered, use Canvas 2D for larger graphs or SVG for small/static ones and plan a visible fallback. `3d-force-graph`/Three.js are WebGL and need a 2D fallback (for example `force-graph` or `cytoscape.js`).
- **Performance is an acceptance item.** Default budget candidate, confirmed per project: FPS average ≥ 50 and p95 frame ≤ 33 ms during interaction, no sustained long frames over 100 ms, layout within the agreed bound, no unbounded memory growth. Measure with a fixed fixture (`stats-gl` / `stats.js` / a rAF sampler / browser trace) — never guess from the look.
- **Page Web Vitals beside canvas FPS:** `peaks web open <url>` + `peaks web metrics --json` reports LCP/CLS/INP; `peaks perf vitals script|summary --input <file> --json` summarizes field JSON/JSONL by p75 + rating. Missing measurements stay gaps, never fabricated numbers.
- **Never trade correctness for sparkle:** no flashing/hijacking motion, no colour-only encoding, no clipped or misleading axes/baselines.

## Agent tuning loop (canvas edition)

- Put tunable levers in a serialisable visual config (force/layout parameters and seed, node/link style tokens, label density, clustering, camera, transition timing, FPS budget) — not magic numbers.
- Change **one lever at a time**, record before/after data (screenshot plus FPS, overlap count, layout ms), keep only changes that improve the target without breaching another budget.
- A change touching a risk surface (new data contract/API, renderer switch, new library, shared component or design tokens, multi-file logic, export/public sharing) escalates to this full lane or `peaks-code`.
- For screenshots use a deterministic fixture, pause animation, fix camera/viewport/DPR and seed the layout. Pixel diff alone is weak for Canvas/WebGL; pair it with data checks, a DOM/SVG snapshot when applicable and an accessible table/text fallback.

## Micro-frontend (qiankun and similar) checks

- Mount and unmount cleanly: cancel rAF, timers, listeners, ResizeObserver and WebGL contexts; no leaked handles after route switch.
- Size from the sub-app container, react to resize, restore on remount; keep styles isolated from the host and its tables/forms.
- Respect dependency sharing and bundle weight; avoid shipping a second heavy chart engine when the page already has one; do not block the main thread beside tables/forms.
- Read the project's micro-frontend conventions if they exist; never change the host app here.

## Hard rules (do NOT do)

- Never edit `src/**` or `tests/**` in this window; never change the `design/` contract or tokens.
- Never install a library or external skill on the person's behalf; a new dependency needs an explicit yes, a licence check and a bundle/perf note. FPS monitoring packages are runtime libraries installed with the project package manager (devDependencies for dev-only meters, dependencies if shipped) — `npx` is not their invocation form.
- Never send private data, customer data or tokens to an external render/image service.
- Never fabricate screenshots, numbers, FPS readings or a `pass`; a missing measurement is a gap.
- Never take over `peaks-code`, `peaks-design` or `peaks-qa` work; recommend the right lane.
- The person only speaks or picks; the LLM runs every command — never ask the person to type a CLI verb, edit JSON or fill a form outside the picker.

## References

- `references/visualization-methodology.md` — selection, data and encoding, renderer decision, performance budgets, root-cause FPS diagnosis, accessibility, evidence protocol and micro-frontend checks.
- `references/visualization-libraries.md` — reference-only library catalog (charts, graphs, maps, 3D, animation, tables, FPS tools).
- `references/library-cytoscape.md` — Cytoscape.js playbook (Canvas 2D graph: batch API, layouts, performance, no-GPU default).
- `references/library-3d-force-graph.md` — 3d-force-graph playbook (WebGL 3D graph: options, force config, pause/cooldown, hardware fallback).
- `references/library-g6.md` — G6 v5 API essentials and optimisation checklist for a G6 project.
- `references/analysis-feedback.md` — optimisation analysis report, diagnosis sequence, feedback log template and measurement-tool choice.
- `references/monitoring-alerting.md` — monitoring with the five FPS tools: roles, thresholds, degrade ladder, `monitor-<rid>.md` plan, privacy and cleanup.
- `.peaks/standards/loop-engineering-guidelines.md` — the shared red lines.
- Playbooks are added only for libraries the project actually uses; at most 8 reference documents, each ≤250 lines (7 used now).

## Output contract

- Produces: `.peaks/_runtime/<sessionId>/canvas/brief-<rid>.md`, `.peaks/_runtime/<sessionId>/canvas/spec-<rid>.md` and the evidence set under `.peaks/_runtime/<sessionId>/canvas/evidence/<rid>/`
- Format: Markdown brief and spec with required sections data contract, encoding, renderer decision, performance budget and acceptance; fields `grain` (string), `encoding` (object), `renderer` (string)
- Validate: check both files exist, the evidence folder holds before/after screenshots and measured JSON, and every acceptance measurement matches the spec
