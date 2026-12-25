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

# Peaks-Loop Canvas

Visualization lane for a code repository: from a visualization request to an accepted visual artifact
with data correctness, honest encoding, measured performance and screenshots you can compare.
`peaks-canvas` is the full lane; `peaks-race-canvas` is the single-chart fast lane.

## Scope (RL-8 — front-end visualization in code repositories only)

This skill imports `.peaks/standards/loop-engineering-guidelines.md` and is a sibling lane, never a
subclass or variant of `peaks-code` or `peaks-design`.

- **In scope:** data charts and dashboards, knowledge graphs / ontology / Wiki relationship views,
  node-link and flow diagrams, 2D/3D canvas scenes and visualization animation in a code repository;
  choosing the visual and the data encoding, the renderer substrate, interaction and motion, data
  states, accessibility, performance budget, export and visual evidence.
- **Out of scope:** the project design system, page-level visual style, design tokens and page
  audits (that is `peaks-design`); ordinary feature development where a small visual is incidental
  (that is `peaks-code`); brand, print or slide design; pure image generation; backend/API design.
- **Sibling-lane boundary:** `peaks-code` and `peaks-design` never dispatch `peaks-canvas`, and
  `peaks-canvas` never takes over a feature-development flow or the design contract. When a request
  is another lane's shape, recommend the switch to the person instead of stretching this boundary.
- **Primary-deliverable triage (say it in one line):** page overall style / design system →
  `peaks-design`; the visualization itself → `peaks-canvas` (quick single-chart tweak →
  `peaks-race-canvas`); ordinary business feature with a small chart → `peaks-code`. If two lanes
  seem to fit, ask the person one plain question about which outcome they want most.
- **Mixed design + visualization request:** split it — `peaks-design` owns/changes the design
  contract and tokens first; `peaks-canvas` then consumes the agreed tokens for the visual
  (read-only) and recommends that switch instead of rewriting global style.

## Owned vs delegated

Owned by this skill:

- the visualization request and its acceptance: brief, data sample/contract, encoding spec,
  renderer decision, interaction and states, performance budget, accessibility and export plan;
- the visual acceptance evidence set and the final delivery gate;
- deciding whether the work is a full-lane visualization or a single-chart fast-lane tweak.

Delegated, and never done here:

- **`peaks-rd`** owns every `src/**` and `tests/**` edit. This orchestrator never calls Edit/Write
  on source; it dispatches `peaks sub-agent dispatch rd` with the spec and acceptance as hard
  constraints.
- **`peaks-qa`** owns verification and regression evidence; dispatch it after implementation.
- **`peaks-design`** owns the `design/` contract, page style and design audit. Read the contract and
  tokens when they exist; never rewrite them from this lane.
- **`peaks-prd`** is dispatched only when a visualization request needs a requirement frame first.

## First-version branches

1. **Knowledge graph / ontology / Wiki / node-link (primary).** Relationship views with nodes,
   links, labels, focus, zoom/pan, filter/search, clustering or expand/collapse; includes an
   optional 3D mode. This is the first branch because the maintainer's real demand is an
   ontology/Wiki graph inside a qiankun micro-frontend sub-app alongside many tables and forms.
   Output: the graph spec (data/encoding/interaction/performance/acceptance).
2. **Data charts and dashboards.** Chart type by data relationship and task, honest axes and
   baselines, colour meaning, labels, tooltip and selection, states, responsive layout. Output:
   the chart spec and the states list.
3. **3D / Canvas / WebGL / animation (deep checks next batch).** Spatial scenes, custom shaders and
   motion explainers get their full branch later; the shared skeleton, renderer/perf rules, FPS
   monitoring and library playbooks (for example `library-3d-force-graph.md`) already apply now
   when a 3D relationship view or WebGL scene is requested with hardware support and a 2D
   fallback. Output: the 3D/WebGL spec and its fallback plan.

Read `references/visualization-methodology.md` for the checks and `references/visualization-libraries.md`
for the library catalog before writing the spec.

## Default flow

1. **Triage.** Confirm the primary deliverable is a visualization; otherwise name the lane that
   owns it and stop. Read the project `design/` contract when present and the relevant source files;
   note the framework, existing renderer/library, qiankun or other micro-frontend host, and the
   device/GPU assumptions.
2. **Brief.** Write `.peaks/_runtime/<sessionId>/canvas/brief-<rid>.md`: who reads the visual, what
   decision it serves, visual kind, data source, must-have result, acceptance and what this version
   will not do. Ask the person only for facts the repository cannot answer; use plain language.
3. **Spec.** Write `.peaks/_runtime/<sessionId>/canvas/spec-<rid>.md`: data sample and contract
   (fields, grain, null/empty/late/duplicate rules, metric calibre, privacy), visual type and
   rationale, encoding (position, size, colour meaning, labels, legend, annotation), interaction and
   states, responsive breakpoints/layout, renderer decision with hardware probe and fallback,
   performance budget with fixtures, accessibility, export and micro-frontend lifecycle checks.
   Confirm the direction and acceptance
   with the person before any source edit.
4. **Implement.** Dispatch `peaks sub-agent dispatch rd` with the spec, acceptance and rejected
   alternatives as hard constraints. No source edit happens in this window.
5. **Verify.** Dispatch `peaks sub-agent dispatch qa`, then collect the evidence set under the
   downstream project's `.peaks/_runtime/<sessionId>/canvas/evidence/<rid>/`: before/after
   screenshots (fixed data fixture, paused animation, fixed camera/viewport/DPR), data checks,
   state matrix, a11y check, performance numbers (FPS average and p95, long-frame share, layout
   ms, heap), renderer fallback and micro-frontend cleanup check. In a downstream project, use
   the `agent-browser` skill first (Playwright MCP is the automatic fallback default — switch
   immediately, no explicit request needed, when `agent-browser` is unavailable/fails/cannot
   complete the action, including upload, dialogs, dynamic panels, downloads, headed login, or
   MCP-only console/network inspection; detect any Playwright MCP browser tool under
   `mcp__playwright__*` or plugin-namespaced variants such as `mcp__plugin_playwright_playwright__*`)
   to drive the running
   app through its tools (navigate, evaluate an in-page rAF/PerformanceObserver sampler, capture
   screenshots) and save the returned JSON/screenshots to the evidence folder; use Chrome DevTools MCP or a
   CDP trace when available for trace-level root cause, otherwise bisect layers via
   `browser_evaluate` (see `references/analysis-feedback.md`). No Playwright dependency is added
   to the app just for MCP measurement.
6. **Gate.** A pass needs the evidence to match the spec. If a check or measurement fails → return
   to peaks-rd with the finding and re-measure the same fixture; never call it passed without
   evidence. Output: updated `evidence/<rid>/`. A `blocked` environment problem is not a pass.
7. **Deliver.** Summarise what changed, the numbers and paths, remaining risks and any open person
   choice. Output: the delivery summary with evidence paths. Never commit runtime screenshots into
   the repository.

## Analyse and optimise an existing visualization (feedback loop)

When the visual already exists — for example a G6 project that needs practical optimisation — do
not restyle blindly. Run the loop in `references/analysis-feedback.md`:

1. **Baseline:** fixed fixture/scenario, environment and hardware acceleration, screenshots, FPS
   average/p95/long frames, layout ms, heap, and a CDP/DevTools Performance trace if the cause is
   unclear; save the record under `evidence/<rid>/`.
2. **Locate the cause:** split Scripting / Layout / Paint-Composite / GPU / GC, bisect layers one at
   a time, check per-frame work and leaks; write ranked findings in
   `.peaks/_runtime/<sessionId>/canvas/analysis-<rid>.md` (symptom → cause → evidence → one-lever
   fix → risk → expected effect). Pair with `references/visualization-libraries.md` §8 for the right
   FPS meter (lite-fps-meter default, stats-gl for WebGL, @wesbos/fps-meter for degradation,
   monitor-api for broader app diagnosis; CDP/DevTools for root cause).
3. **Apply one lever at a time:** update `spec-<rid>.md`, dispatch RD for source edits, QA/evidence
   re-measured on the identical fixture; keep only changes that hit the target without breaching a
   guard metric; revert and record otherwise.
4. **Feedback:** append each attempt and lesson to `feedback-<rid>.md` (before/after numbers, guard
   checks, kept/reverted, next time) so later iterations do not repeat the same dead end.
5. **Monitoring and early warning:** when the visualization should be watched after delivery,
   write `canvas/monitor-<rid>.md` per `references/monitoring-alerting.md` — pick a tool per
   environment from the five FPS packages (`lite-fps-meter` default dev meter, `stats.js` minimal
   panel, `stats-gl` for WebGL/Three, `@wesbos/fps-meter` for low-FPS degradation, `monitor-api`
   for app-level FPS/heap/long-task/React signals), set candidate thresholds + cooldown, define
   the L1–L4 degrade ladder, keep collection local by default (no external upload/PII), and clean
   up every monitor on unmount/remount.

## Renderer and performance gate

- **Decide the substrate explicitly:** DOM/SVG, Canvas 2D, WebGL or WebGPU. Start from the
  primitive count, update frequency, DPR, accessibility needs and whether the scene is truly 3D.
  The common ~1,000 primitive boundary is a starting heuristic, not a law; verify with fixtures
  (for example 100 / 1,000 / 5,000 / 10,000 nodes or marks) and record the measured result.
- **Probe hardware capability before promising WebGL/3D.** Without a discrete GPU or with WebGL
  unavailable/software-rendered, choose Canvas 2D for larger graphs or SVG for small/static ones,
  and plan a visible fallback and notice. `3d-force-graph`/Three.js are WebGL — they need this
  check and a 2D fallback path (for example `force-graph` or `cytoscape.js`).
- **Performance is an acceptance item.** Default budget candidate, confirmed per project: FPS
  average ≥ 50 and p95 frame ≤ 33 ms during interaction, no sustained long frames over 100 ms,
  layout computation within the agreed bound, no unbounded memory growth. Measure with a fixed
  fixture; use `stats-gl` / `stats.js` / a `requestAnimationFrame` sampler / browser trace — never
  guess from the look. When a visual tweak lowers FPS beyond budget, return it to RD or revert it.
- **Page Web Vitals beside canvas FPS:** for load and interaction cost around the visualization,
  `peaks web open <url>` + `peaks web metrics --json` reports official web-vitals LCP/CLS/INP;
  `peaks perf vitals script` generates a field reporter and `peaks perf vitals summary --input
  <file> --json` summarizes JSON/JSONL by p75 + rating. These complement the rAF/FPS budget;
  missing measurements stay gaps, never fabricated numbers.
- **Never trade correctness for sparkle:** no flashing/hijacking motion, no colour-only encoding,
  no clipped or misleading axes/baselines.

## Agent tuning loop (canvas edition)

Canvas/WebGL cannot be reliably steered by screenshots and adjectives alone. Keep tuning explicit:

- Put the tunable levers in a serialisable visual config (force/layout parameters and seed,
  node/link style tokens, label density, clustering/expand/collapse, camera, transition timing,
  FPS budget) — not scattered magic numbers.
- Change **one lever at a time**, record the before/after data (visual screenshot plus dependent
  metric such as FPS, overlap count, layout ms), and keep only changes that improve the target
  without breaching another budget.
- When a requested change touches a risk surface (new data contract/API, renderer switch, new
  library, shared component or design tokens, multi-file logic, export/public sharing), escalate
  from the fast lane to this full lane or to `peaks-code`.
- For screenshots: use a deterministic fixture, pause animation, fix camera/viewport/DPR and seed
  the layout. Pixel diff alone is weak for Canvas/WebGL (content not in the DOM, motion and camera
  vary); pair it with data checks, a DOM/SVG snapshot when applicable and an accessible table/text
  fallback. Do not demand normal-page pixel parity from a dynamic canvas.

## Micro-frontend (qiankun and similar) checks

- Mount and unmount cleanly: cancel rAF, timers, listeners, ResizeObserver and WebGL contexts; no
  leaked handles after route switch.
- Size from the sub-app container, react to resize, and restore on remount.
- Keep styles isolated from the host and the many tables/forms; do not leak global selectors.
- Respect dependency sharing and bundle weight; avoid shipping a second heavy chart engine when
  the page already has one, and avoid blocking the main thread beside tables/forms.
- Read the project's micro-frontend conventions if they exist; never change the host app here.

## Hard rules (do NOT do)

- Never edit `src/**` or `tests/**` in this window; never change the `design/` contract or tokens.
- Never install a library or external skill on the person's behalf; any new dependency needs an
  explicit yes, a licence check and a bundle/perf note. The FPS monitoring packages are runtime
  libraries installed with the project package manager (devDependencies for dev-only meters,
  dependencies if shipped to canary/production) — `npx` is not their invocation form.
- Never send private data, customer data or tokens to an external render/image service.
- Never fabricate screenshots, numbers, FPS readings or a `pass`; a missing measurement is a gap.
- Never take over `peaks-code`, `peaks-design` or `peaks-qa` work; recommend the right lane.
- The person only speaks or picks; the LLM runs every command. Never ask the person to type a CLI
  verb, edit JSON or fill a form outside the picker.

## References

- `references/visualization-methodology.md` — selection, data and encoding, renderer decision,
  performance budgets, root-cause FPS diagnosis, accessibility, evidence protocol and
  micro-frontend checks.
- `references/visualization-libraries.md` — reference-only library catalog (charts, graphs, maps,
  3D, animation, tables, FPS tools) with licences and cautions.
- `references/library-cytoscape.md` — condensed playbook from the Cytoscape.js manual (Canvas 2D
  graph: batch API, layouts, performance, no-GPU default).
- `references/library-3d-force-graph.md` — condensed playbook from the 3d-force-graph manual
  (WebGL 3D graph: options, force config, pause/cooldown, hardware fallback).
- `references/library-g6.md` — G6 v5 API essentials and practical optimisation checklist for an
  existing G6 project; also records the AntV official skills repo as reference-only.
- `references/analysis-feedback.md` — optimisation analysis report, diagnosis sequence, feedback
  log template and measurement-tool choice.
- `references/monitoring-alerting.md` — monitoring and early-warning with the five FPS tools
  (`lite-fps-meter`, `stats.js`, `stats-gl`, `@wesbos/fps-meter`, `monitor-api`): roles, thresholds,
  degrade ladder, `monitor-<rid>.md` plan, privacy and cleanup.
- `.peaks/standards/loop-engineering-guidelines.md` — the shared red lines.
- Library playbooks are added only for libraries the project actually uses; the skill keeps at
  most 8 reference documents and each ≤250 lines (7 used now).

## Output contract

- Produces: `.peaks/_runtime/<sessionId>/canvas/brief-<rid>.md`, `.peaks/_runtime/<sessionId>/canvas/spec-<rid>.md` and the evidence set under `.peaks/_runtime/<sessionId>/canvas/evidence/<rid>/`
- Format: Markdown brief and spec with required sections data contract, encoding, renderer decision, performance budget and acceptance; fields `grain` (string), `encoding` (object), `renderer` (string)
- Validate: check both files exist, the evidence folder holds before/after screenshots and measured JSON, and every acceptance measurement matches the spec
