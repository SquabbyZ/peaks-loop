---
name: peaks-race-canvas
description: Fast lane for single-visualization work — this window edits one chart, graph or visual component directly, with fewer stages than peaks-canvas and no paperwork; sub-agents are allowed for the read-only ECC review. Use when one existing visualization needs a bounded tweak you can hold in your head and check with a before/after screenshot, one data sample and a quick performance reading (a label layout, colour or style token, tooltip, small interaction, data mapping, state fix, or layout/force tweak). Not for a new data contract or API, a renderer switch or new library, shared design tokens or components, multi-file logic, performance-sensitive large-data work, export/public sharing, or a full new visualization — those belong to peaks-canvas or peaks-code; page style belongs to peaks-race-design. Triggers on /peaks-race-canvas, "peaks race canvas", 快速改可视化, 改这张图, 调一下关系图, 调一下图表, 修一下画布.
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

# Peaks-Loop Race Canvas

Fast lane for one visualization in a code repository: fix or polish a single chart, graph or visual
component in this window, verify it with a before/after screenshot, one data sample and a quick
performance reading, and report what changed. Fewer stages than peaks-canvas, no paperwork, no
orchestration; the only sub-agent is the read-only ECC review.

## When this lane applies

Use it only when all hold:

- the change is one chart, graph, diagram or visual component (at most its direct fixture/style
  file) — a bounded tweak you can hold in your head;
- the data shape and data source stay the same (or a local sample/mapping inside the component);
- the renderer stays the same (SVG stays SVG, Canvas stays Canvas, WebGL stays WebGL);
- no new dependency, no shared design token or shared component change, no new route/page;
- not a performance-sensitive large-data rebuild, export/public-sharing task, or brand-new
  visualization — those go to `peaks-canvas` (full lane) or `peaks-code` (ordinary feature).

If any condition fails, stop and recommend the right lane in one plain sentence; do not stretch
this fast lane.

## Flow

1. **Read first.** Read the visual component, its data mapping/fixture, local `design/` tokens
   (read-only) and any existing test or preview. Note renderer (SVG/Canvas/WebGL), graph size,
   framework and whether it runs in a qiankun or other micro-frontend sub-app. Output: a short
   scope note (renderer, fixture, risk flags); if any condition fails, STOP and recommend the
   right lane instead of editing.
2. **Snapshot before.** Capture the current state with a fixed data fixture and viewport: a
   screenshot (or plain description + command output if no browser), the current FPS/frame reading
   when the visual animates or has heavy interaction (including hover-only lag), and console
   errors. In a downstream project use `agent-browser` first (Playwright MCP is the automatic
   fallback default — switch immediately when `agent-browser` is unavailable/fails/cannot complete
   the action; detect `mcp__playwright__*` or plugin-namespaced variants such as
   `mcp__plugin_playwright_playwright__*`) to navigate, run an in-page rAF/PerformanceObserver
   sampler and capture screenshots; save the JSON and screenshots under
   `.peaks/_runtime/<sessionId>/canvas/evidence/<rid>/` (no Playwright dependency is added to the
   app).
3. **Make one bounded change.** Input: the before snapshot. Output: the edited component and a
   one-line change note. Before the first edit, select the ECC capabilities for the files you will
   touch: `peaks ecc coding-context --files <the files you will edit> --json` (or
   `--project . --json` when the file list is not known yet), and follow the ECC rules and agents
   in `data.block` — page/component code is source code. Change one lever at a time (label
   placement, colour token, tooltip content, one interaction handler, one layout/force parameter,
   one state style). A closely related group for one rule (label density + its zoom threshold)
   counts as one lever when verified as one unit. Keep data shape and renderer unchanged. No
   global style, no new package without explicit consent, no external service.
4. **Verify after.** Capture the same fixture/viewport screenshot; re-read the same data sample to
   confirm numbers/labels; check touched states (empty, loading, error, no data, dark/light,
   narrow width); re-measure FPS/frame time if animation, heavy interaction or performance was the
   subject; confirm no console error or leaked listener/timer/rAF/WebGL context. Output: the
   verification record and `evidence` files. **STOP** for the ECC review gate.

## ECC review before commit

After Verify after and before the commit, run the dynamic ECC review; sub-agent dispatch is allowed here (the review sub-agent is read-only). Build the OCR delegation packet with `peaks code-review run-ocr-18 --delegate --rid <rid> --from <base> --to HEAD --json`, then compose the reviewer prompt with `peaks code-review ocr-ecc-prompt --packet <packetPath> --out <promptPath> --json` — it selects the ECC reviewer agents matching the changed files' languages (`typescript-reviewer`, `vue-reviewer`, `python-reviewer`, `go-reviewer`, general `code-reviewer` for unmatched languages) and returns `agents`, `languages`, `unmatchedLanguages` and `bytes`. Dispatch a read-only review sub-agent with that prompt, write its returned JSON findings envelope to a file, and record it with `peaks code-review ocr-delegate-record --packet <packetPath> --envelope <envelopePath> --json`. **STOP** for `critical` / `high` / `error` findings: fix them before the commit, then re-record. If ECC agents are not materialized (`ECC_AGENTS_NOT_MATERIALIZED`), run `peaks ecc install --json` once and retry; not-run is not clean — write `OCR unavailable` / `ECC unavailable` plus the state instead of recording a clean review. Output: the findings record.

5. **Report.** Tell the person in plain language what changed, the before/after screenshots and
   readings, checks done, and anything left or escalated. Output: plain-language report with
   evidence paths. Never claim a pass without evidence. STOP before commit: do not commit unless
   the person asks.

## Quick rendering rules

- **SVG vs Canvas vs WebGL:** small/static graphs (~<1,000 primitives) easy to style in SVG; above
  that Canvas scales better; WebGL only when genuinely needed and hardware acceleration exists.
  Treat ~1,000 as a starting line — measure your fixture. With no discrete GPU or WebGL
  unavailable, use Canvas 2D or SVG and keep any existing fallback.
- **FPS / frame time:** when animation or drag/zoom is involved, sample rAF frame intervals for a
  few seconds (or use `stats.js` / `stats-gl`); record average FPS, p95 frame time and long
  frames. If the change makes the reading worse, revert it.
- **Page Web Vitals:** `peaks web open <url>` + `peaks web metrics --json` reports web-vitals
  LCP/CLS/INP; `peaks perf vitals script|summary` gives a field reporter or p75 summary. These
  supplement FPS; never invent a number when the browser is unavailable.
- **Deterministic screenshot:** if the visual moves, pause the animation and fix camera/seed for
  the after shot.
- **Canvas/WebGL pixel diff:** a hint only; pair it with the data sample check, DOM/SVG snapshot
  when available and a readable table/text alternative.
- **Layout and aesthetic quick checks:** labels do not collide or clip; focus/hierarchy is
  obvious; colour is not the only encoding; dark/light tokens work; zoom/pan/focus stay stable;
  long labels truncate with a readable title; tooltip/selection do not block interaction.
- **Micro-frontend quick checks:** unmount/remount leaves no rAF, timer, listener, ResizeObserver
  or WebGL context behind; sizes from its container and survives host resize; styles do not leak
  into the host or neighbouring tables and forms.

## Escalate immediately when you see

- a new data field/API/contract, aggregation rule or metric calibre → `peaks-canvas` (or `peaks-code` for backend/feature work);
- a renderer/substrate change or a new library/component dependency → `peaks-canvas`;
- shared design tokens, a shared component, more than one visual, or more than a couple of files → `peaks-canvas` or `peaks-code` (page style → `peaks-race-design`);
- a performance-sensitive large-data or 3D/WebGL rebuild, export pipeline or public sharing → `peaks-canvas`;
- a requirement question (what to show, for whom, what counts as done) → `peaks-idea` or the person.

Carry the captured fixture, before/after screenshots and metrics into the handoff as evidence,
and name the escalation reason in plain language.

## Hard rules (do NOT do)

- Never change the data contract, renderer substrate or add a dependency in this lane.
- Never edit global design tokens, the `design/` contract, or another lane's files.
- STOP before any outward action: never commit runtime screenshots or fixtures containing PII/real customer data.
- Never send private data to an external render/image service; never install external skills.
- Never fake a screenshot, reading or pass; a failed capture is a gap to report, not a pass.
- The person only speaks or picks; the LLM runs every command and reads every screenshot back in plain language.

## References

- `references/visual-quick.md` — renderer, performance, states, accessibility, deterministic screenshots and micro-frontend cleanup checks.
- `.peaks/standards/loop-engineering-guidelines.md` — the shared red lines.

## Output contract

- Produces: the bounded visual component change plus before/after screenshots and readings under `.peaks/_runtime/<sessionId>/canvas/evidence/<rid>/`
- Format: JSON readings and PNG screenshots; fields `before` (image path), `after` (image path), `fpsAvg` (number), `consoleErrors` (array)
- Validate: check the same fixture and viewport were captured before and after, and every number comes from `browser_evaluate` or a script output
