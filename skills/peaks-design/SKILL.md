---
name: peaks-design
description: Design orchestrator for the Peaks-Loop skill family. Use when the user asks to establish a design system, audit page consistency, bring a page back to the business style, choose a visual direction for new UI, or turn a prototype (HTML / screenshot / design draft) into an implementation in a code repository (设计治理 / UI 治理 / 设计系统 / 页面风格不一致 / 设计 UI / 还原原型). Coordinates peaks-ui, peaks-rd and peaks-qa on top of the design/ contract while preserving user confirmation gates; never dispatched by peaks-code. Triggers on `/peaks-design`, "设计治理", "UI 治理", "设计系统", "页面风格不一致", "设计评审", "页面很丑", "帮我美化", "设计打分", "设计 UI", "还原原型", "原型转代码", "按设计稿实现".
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

# Peaks-Loop Design

`peaks-design` is the design-governance orchestrator: the `design/` contract, design audit, remediation plan and delivery gate — a sibling lane beside `peaks-code`, not beneath it.

## Scope (RL-8 — design work in code repositories only)

Visual and token governance of a frontend surface in a code repo. Imports `.peaks/standards/loop-engineering-guidelines.md`; never a subclass of `peaks-code`.

- **In scope:** design truth layer (init/status/uninit/refresh), audit, design-shaped requests, visual direction (`references/directions.md`), prototype-to-code fidelity (`references/implementation-fidelity-and-system.md`), remediation planning, exemplars. Visual artifacts come from `peaks-ui` (`peaks sub-agent dispatch ui`).
- **Out of scope:** editing `src/**` here (implementation via `peaks-rd`, visuals via `peaks-ui`), Figma sync, non-frontend, absolute "beauty" scores, brand/print/slide. A "design this UI" / "restore this prototype" request is in scope via the direction/prototype workflow (this skill owns the decision and fidelity acceptance).
- **Boundary:** `peaks-code` owns feature development and dispatches `peaks-ui`; it never dispatches `peaks-design`, and this skill never takes over a feature flow. **Probe:** `peaks code orchestrator-can-do --lane race --race-subtasks <n> --race-files <n> --race-risk <list>` — `raceVerdict.mustHandoff: true` → stop, hand to `peaks-code`.
- **Owned:** the `design` request + gate transitions, contract (user-confirmed), audit (`peaks design check`), remediation plan/acceptance, exemplars, pre-delivery gate. **Delegated:** `peaks-ui` visual artifacts (taste rules only absent a contract; never override one); `peaks-rd` every `src/**`/`tests/**` edit (`peaks sub-agent dispatch rd` with contract + findings as hard constraints); `peaks-qa` verification; `peaks-prd` only for a requirement frame.

## Default flow (spec §9.3)

1. Recognise a design-shaped request; read `.peaks/standards/loop-engineering-guidelines.md` and the contract (`design/` in the app root) if present.
2. `peaks design status --project .` decides integration.
3. Not integrated → design init (three user choices, §6.6); user confirms and the contract is written to `design/contract.md`.
4. **Audit first action is `peaks design check`** — before any manual inspection — writing `design/check-<rid>.md`. `not-applicable` (not a UI project) is **not** `blocked`; `blocked` = missing engine/browser/URL trust/change set; empty `findings` with null drift is **not measured**, never "clean". Manual opinion never substitutes for its verdict.
5. Code change → `peaks sub-agent dispatch rd` with contract, paved road and findings as hard constraints, then `peaks-qa`.
6. Delivery: `peaks design check --gate` writes conformance evidence; `--allow-source-only --accept-note "<user words>"` is explicit source-only acceptance. `fail` → RD inside the 3-round cap; `blocked` fixes environment first (no round consumed).
7. Update exemplars after user confirmation (`design/exemplars/<archetype>/` → `meta.json`, `<name>.tsx`, `<name>.png`; redacted/synthetic), then extract memory.
8. Contract revision only after confirmation via `design init --refresh`; `status` shows age + drift; outliers are never auto-adopted.

## Audit variants and critique (advisory)

- **Screenshot-only review:** no frontend app root → `not-applicable` + `DESIGN_NOT_FRONTEND`; with `peaks design check --screenshots a.png,b.png` → `screenshot-review` (exit 0, advisory, never a pass; `--gate` marker stays `not-applicable`). Measured inventory (path, sha256, bytes, header dimensions); rubric via `--screenshot-review <json>` (1..5: hierarchy, spacing, type, color, states, accessibility) matched by path/sha256; over 2 MiB / bad extension / unreadable header / escaping path → `blocked` (`DESIGN_SCREENSHOT_*`).
- **Critique (page is ugly):** run `references/design-critique.md` + `references/directions.md` §决策类型 → 页面表达重点. Score 8 dimensions 1–5 (hierarchy, spacing, type, color, alignment/grid, density, states, accessibility), page-type weights; 90 = weighted ≥ 4.5 and none below 3. Show one score, bottom two, top three findings and exactly three directions (conservative / balanced / bold) with changes, trade-offs, expected score. CLI `peaks design critique --project . --screenshots a.png,b.png --review design/critique-<rid>.json --json` validates schema v2, writes `design/critique-<yyyy-mm-dd>.md` + `.html`; `--url <url>` adds measured DOM evidence at 1280×800; `--before`/`--after` (both or neither) embed a side-by-side; failed render → `DESIGN_CRITIQUE_URL_*`. The person picks; one direction at a time; re-screenshot and re-score. Advisory.
- **Experience evaluation gate (HEART):** run `references/experience-evaluation.md`; pick stage; 2–4 HEART dimensions (Happiness, Engagement, Adoption, Retention, Task Success) with source/window/baseline (no users → `proxy evidence`); 8 visual principles checklist + state-coverage matrix; severity 0–4; write `design/experience-eval-<rid>.json`; validate with `peaks design experience-check --project . --input design/experience-eval-<rid>.json --json`. Triangulate quantitative + qualitative + expert; record conflicts; missing = `not measured`. Advisory; `--gate` stays the gate.
- **Measured fidelity diff:** `peaks design diff` + `peaks design critique ... --design <png> --url <url>` → mismatch %, advisory verdict, hotspot grid (type, colour, shadow, spacing); rules/refusal codes in `references/implementation-fidelity-and-system.md`. Never changes critique, directions or gate.

## Prototype → code, OpenDesign and catalogs

- **Prototype → code (direction + fidelity):** from nothing: slop audit → direction matrix → person picks → inventory → implementation → fidelity loop. Restore: inventory tokens/regions/components/states/interactions; map to project components/tokens; implement via `peaks-ui` (`peaks sub-agent dispatch ui`) and `peaks-rd`; measure with `peaks design fidelity` (geometry), `peaks design diff` (pixels), `peaks design critique --design`. Token numbers/bans: `../bee/peaks-ui/references/design-language-system.md`, `../bee/peaks-ui/references/anti-slop-hard-rules.md`. Honest target: structure + token + state/interaction parity with a recorded pixel budget, not "100% identical"; method in `references/implementation-fidelity-and-system.md`. Never edits `src/**`.
- **OpenDesign handoff:** public link → do not fetch here; open at 390x844, 834x1112, 1280x800 and save three PNGs as local files. LAN/local → pass URL directly (`--allow-private-host` for LAN; metadata/link-local refused). First action `peaks design prototype capture` (snapshot, screenshots, first-screen diff; blocked is never a pass); login storage state runtime-only; no state + login wall is blocked. Package: `peaks design system inspect`, propose change, show diff, write after confirmation (`.bak` first); never vendor it or copy its `DESIGN.md`. Full contract: `references/open-design-handoff.md`. **Catalog picker:** local `design-systems/` then `nexu-io/open-design`; 3–5 candidates in everyday language; after the pick fetch, inspect, propose, confirm, write; optional.
- **Style/interaction catalogs:** `references/ui-design-catalogs.md` (StyleKit MIT: ten style families, 24 interactions, 84 animations, 37 templates; Pin UI MIT: 35 tactile components + Blocx sections). ≤1 style family and ≤1 tactile interaction per page; map tokens into `DESIGN.md`; declare heavy interactions in `design/motion.json` with fallback + reduced motion. Never install an MCP server, CLI or skill, or run `shadcn add`, without explicit consent; never send private code; keep the MIT notice. Reusable UI system → `references/implementation-fidelity-and-system.md` (primitive → semantic → component → page; five doc sections).
- **Per-route read-only audit:** ≥2 routes → one read-only reader per route (screenshot, fidelity verdict, declared `routeMarkers`; bounded report; no edits/writes/commit). Writes stay sequential: one `peaks-rd` dispatch after merge. Failed reader is **ERROR**, never a pass; one route's `blocked` blocks the audit. No rid, artifact contract or worktree lease.

## From usable to good-looking, slop audit, vocabulary and motion

**Five moves (after slop audit + direction matrix):** reference by page kind (tool UI: Linear/Raycast; marketing: Stripe/Notion; flows: Mobbin; brand/motion: Awwwards); screenshot + name the reason; rules before pages (background, accent, type scale, spacing, radius first); first screen first; look at desktop + phone screenshots every round and fix the three most obvious problems.

**Slop audit (before any direction):** aim at AI tells, not taste. Hard bans + self-verification live in `../bee/peaks-ui/references/anti-slop-hard-rules.md` (hero copy cap, no eyebrow, no decorative numbering, banned palette pairs, AI vocabulary, pill clusters, card-in-card; desktop + mobile screenshots). Audit first, name the tell, derive direction from the product; don't redesign a good screen. Passes: spacing → colour → icons → copy → type → layout → details → visuals/motion. Remove copy tells (eyebrows, `01 /` numbering, repeated subtitles, botsplaining, leaked design notes, fake status strings, label+placeholder+helper repetition, staccato slogans, stateless badges, decorative emoji, arrows after links, generic names); no em dashes, no AI vocabulary, no forced rule of three. Surface tells (opt-in): gradients/gradient text/glows; off-scale spacing (4, 8, 12, 16, 20, 24, 32, 40, 48, 64); `font-extrabold`/`font-black` (500/600); `transition-all`, `hover:scale-*`, fade-up on scroll, count-up numbers. Charts: title the measure, direct labels, hairline gridlines, one KPI line. Delete first; never invent numbers/features/testimonials; preserve `aria-label`, `alt`, visible labels, links, real-state ties.

**Design vocabulary:** bolder · quieter · distill · colorize · typeset · layout · animate · delight · overdrive. Context (`PRODUCT.md`/`DESIGN.md`: audience, constraints, palette roles, components, **negative list**) → named vocabulary → deterministic gate (`peaks design check`, `designlang slop`). Negative list beats positive ("no card-in-card, no hue-to-hue gradient, no default Inter/Roboto, no skipped heading level, no 12px body text"). Raises the floor (40 → 80), not the ceiling. **Platform lens:** purpose, agency, responsibility, familiarity, flexibility, simplicity, craft, delight; accessibility blocks the pass (text scaling, contrast, control size, screen-reader names, keyboard, reduced motion, transparency); mobile tabs/toolbars/sheets/safe areas vs desktop menus/windows/sidebars/shortcuts; light + dark.

**Motion, named.** Named moves (`references/directions.md`; `showheyohtaki.github.io/motion-prompt`, MIT, reference only); 150–250ms state changes, named properties, reduced-motion required. Inventory against `references/motion-pattern-catalog.md`: one heavy scroll/narrative pattern per screen; every heavy pattern needs a fallback (button, pagination, static image, plain scroll) + reduced-motion variant; never stack parallax + zoom + mask + video scrub + marquee; scroll hijacking, un-pausable marquee/carousel and video scrubbing are red lines. Declare in `design/motion.json` (`name`/`heavy`/`fallback`/`reducedMotion`, plus `acceptedRisk`); `peaks design check` fails `DESIGN_MOTION_STACKING`, `DESIGN_MOTION_FALLBACK_MISSING`, `DESIGN_MOTION_REDUCED_MOTION_MISSING`, `DESIGN_MOTION_RED_LINE`, `DESIGN_MOTION_SCROLL_HIJACK` and warns `DESIGN_MOTION_UNKNOWN_PATTERN`.

## Direction matrix, component path and contract rules

- **Direction matrix:** read the idea brief's five states when present (`.peaks/_runtime/<sessionId>/idea/`: empty, loading, error, no permission, over-limit — each needs a screen or designed absence; nothing outside the not-doing list gets built). Propose six named directions (three fast lane) with metaphor, main interaction, product shape; the person picks (reuse recorded `styleBaseline` if present). Token family (paper-editorial, product-calm, poster-contrast); record `styleBaseline: <family>`; override accent with the real brand colour. Honour `prefers-reduced-motion`, keyboard, touch.
- **Component path (scenario B):** inventory needed components; state matrix per component (`default / hover / focus / active / disabled / loading / error`, plus `empty`) with sizes, tokens, motion; one positive + one negative example; record in `## Components`; verify rendered states.
- **Contract rules:** **mandatory** (logo proportion, core identity, required information), **variable** (stated range), **advisory** (examples), **exception** (conditions, approver, scope, expiry). Log every exception; unlogged exceptions become the standard. Card J in `references/directions.md` has the checklist.

## Hard rules (spec §10)

- Never return `pass` when the engine, browser, URL trust or change set is missing; `blocked` is not a pass.
- designlang is on-demand, never bundled; install only after the person agrees (`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` or a browser mirror); browser checks reuse installed Chrome (`CHROME_PATH`, `/Applications/Google Chrome.app`, system Chrome) or Playwright MCP's Chromium; missing engine/browser is `blocked`.
- **An audit always starts with `peaks design check`** — never inspect pages, reason about drift or draft findings before it runs; if it cannot run, say why. Manual audit is not a substitute.
- Never conflate `not-applicable` and `blocked`; empty `findings` with null drift is "not measured", never "clean".
- Never write an observed outlier into the contract automatically; never vendor designlang or install its plugin/MCP/skill.
- Never require the user to type a CLI verb or hand-author evidence; the LLM runs the CLI.
- Never commit session artifacts or runtime screenshots; only redacted/synthetic screenshots after user confirmation (`design/exemplars/README.md`).
- Never deliver a feature/bugfix handoff without `design/check-<rid>.md`: `DESIGN_CONFORMANCE` refuses `rd:qa-handoff` once its back-compat window closes.
- G3a is hard only where a baseline exists: fidelity below 90 fails; unreachable/trusting-side is `blocked`; no baseline is `skipped('no-baseline')`. Route identity is evidence-bound both ways: a negative marker counts only in the page's own title or heading; chrome cannot prove a route or satisfy a declaration; a route without `routeMarkers` is inert (`route <path>: inert (no routeMarkers entry)`, never a pass; observed is `route <path>: declared marker observed`); markers must be title/collected-heading text (designlang collects headings in semantic sections only).
- G3b is advisory: six dimensions (1–5) normalise to the 40-point scale; below-threshold warns until recorded calibration; `--skip-exemplar` needs the user's own words and never skips G3a.
- Never let `peaks-ui` taste rules override a project contract; never depend on an optional MCP in the `peaks-code` core flow; never become a second `peaks-code`.

## Output contract

- Produces: `design/contract.md`, `design/tokens.json`, `design/paved-road.json` and the design check report `design/check-<rid>.md`
- Format: Markdown design contract with required sections tokens, components and routes; JSON fields `tokens` (object), `components` (array), `routes` (array)
- Validate: `peaks design check --gate` writes `design/check-<rid>.md` and exits 0, or reports `blocked` / `fail` for repair
