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

# Peaks-Loop Design

`peaks-design` is the design-governance orchestrator of the Peaks-Loop skill family. It owns the design domain end-to-end — the `design/` contract, the design audit, the remediation plan
and the delivery gate — as a sibling lane beside `peaks-code`, not beneath it.

## Scope (RL-8 — design work in code repositories only)

Design work here means visual and token governance of a frontend surface inside a code repository: building the contract, auditing page consistency, and bringing a page back to the
business style. This skill imports `.peaks/standards/loop-engineering-guidelines.md` and is a
sibling lane, never a subclass or variant of `peaks-code`.

- **In scope:** the design truth layer (design init / status / uninit / refresh), the source
  consistency audit, design-shaped requests, **visual direction for new UI** (the three/five
  direction choice in `references/directions.md`), **prototype-to-code fidelity** (turning an
  HTML/screenshot/design-draft prototype into an implementation and measuring the match —
  `references/implementation-fidelity-and-system.md`), systematic UI remediation planning, and exemplar
  registration. The visual artifact itself is produced by `peaks-ui`, dispatched with `peaks
  sub-agent dispatch ui` (direction prototypes, page states, component specs); this skill never
  improvises it in the orchestrator window.
- **Out of scope:** hand-authoring `src/**` in this window (implementation is dispatched to
  `peaks-rd`, with `peaks-ui` for the visual work), Figma sync, non-frontend projects,
  absolute "beauty" scores, and brand, print or slide design. A "design a UI" or "restore this
  prototype" request is **not** refused for being out of scope: it takes the direction /
  prototype workflow, where this skill owns the decision and the fidelity acceptance.
- **Sibling-lane boundary:** `peaks-code` owns feature development and dispatches `peaks-ui`
  inside it. `peaks-code` never dispatches `peaks-design`, and `peaks-design` never takes over
  a feature-development flow; when a request is the other lane's shape, each recommends the
  switch to the user instead of stretching its own boundary.

**Probe before you start.** Before treating a request as a fast single-window task, run
`peaks code orchestrator-can-do --lane race --race-subtasks <n> --race-files <n> --race-risk <list>`;
when `raceVerdict.mustHandoff` is true, stop and hand the task to `peaks-code`.

## Owned vs delegated

Owned by this skill:

- the `design` request and its gate transitions (the same gate ownership `peaks-code` has,
  limited to design-shaped requests);
- building and revising the contract (design init orchestration, review summary, user
  confirmation);
- the design audit (`peaks design check`, plus render evidence and drift interpretation);
- the remediation plan and acceptance for systematic UI fixes;
- exemplar registration, review and refresh;
- the pre-delivery design gate.

Delegated, and never done here:

- **`peaks-ui`** owns the visual execution: prototypes, page states and design artifacts —
  aesthetics on top of the contract. Its general taste rules apply only when no contract
  exists; they never override a project contract. Direction is a joint step: this skill frames
  the named directions and the person picks; peaks-ui renders the chosen one.
- **`peaks-rd`** owns every `src/**` and `tests/**` edit. This orchestrator never calls
  Edit/Write on source; it dispatches `peaks sub-agent dispatch rd` with the contract and the
  findings as hard constraints.
- **`peaks-qa`** owns verification and regression evidence.
- **`peaks-prd`** is dispatched only when a design change needs a requirement frame.

## Default flow (spec §9.3)

1. Recognise a design-shaped request; read `.peaks/standards/loop-engineering-guidelines.md`
   and the project contract (the contract file inside the app root's `design/` directory)
   when one exists.
2. The LLM runs `peaks design status --project .` to decide whether the project is integrated.
3. Not integrated: walk design init (the three user choices at spec §6.6), then let the user
   confirm the contract.
4. Design audit: **the first action is `peaks design check`**, before any manual page
   inspection — the LLM invokes it on the user's behalf. Report its three outcomes
   distinctly: `not-applicable` (the project is not a UI project) is **not** `blocked`;
   `blocked` means the engine, browser, URL trust or change set is missing and is handled by
   its reason — never skipped, never turned into a pass; an empty `findings` list with null
   drift is **not measured**, never "clean". A manual opinion never substitutes for the
   command's verdict.
5. Code change needed: dispatch `peaks sub-agent dispatch rd` with the contract, the paved
   road and the findings as hard constraints, then dispatch `peaks-qa` for verification.
6. Delivery: `peaks design check --gate` writes the conformance evidence. Use
   `--allow-source-only --accept-note "<user words>"` only as the explicit source-only
   acceptance. A `fail` returns to RD inside the 3-round cap; a `blocked` fixes the
   environment first and does not consume a round.
7. Wrap up: update the exemplars after user confirmation — registration is the file
   convention `design/exemplars/<archetype>/` holding `meta.json`, `<name>.tsx` and
   `<name>.png` (screenshots redacted or synthetic, per the README beside them) — then
   extract memory.
8. Contract revision happens only after user confirmation, through design init --refresh.
   `status` shows the contract age and the latest observed drift; an observed outlier is never
   adopted into the contract automatically.

## Screenshot-only review (advisory)

A repository with no frontend app root normally checks as `not-applicable` +
`DESIGN_NOT_FRONTEND`. When the person supplies screenshots, `peaks design check
--screenshots a.png,b.png` (comma-separated or repeatable) returns the distinct verdict
`screenshot-review` (exit 0) instead. It is **advisory**: never a pass, and its `--gate`
evidence marker stays `not-applicable`, so it cannot satisfy `DESIGN_CONFORMANCE` as one.

- **Inventory is measured, not judged.** Each image's repo-relative path, sha256, byte size and
  header dimensions (PNG/JPEG; WebP best-effort) are written into `design/check-<rid>.md`.
- **The rubric is judged, not measured.** `--screenshot-review <json>` takes
  `{ "schemaVersion": 1, "reviewedBy": "...", "images": [{ "path": "...", "sha256": "...",
  "rubric": { "hierarchy": 1, "spacing": 1, "type": 1, "color": 1, "states": 1,
  "accessibility": 1 }, "findings": [], "limitations": [] }] }` with every score in 1..5. Each
  entry must match an inspected screenshot by path or sha256; a missing, invalid or mismatched
  review is `blocked` with a stable code — never an invented score.
- **Refusals are blocked, not not-applicable.** An image over 2 MiB, an unsupported extension, an
  unreadable PNG/JPEG/WebP header, or a path escaping the project root returns `blocked`
  (`DESIGN_SCREENSHOT_*`).
- **Without `--screenshots`, nothing changes:** the old `not-applicable` + `DESIGN_NOT_FRONTEND`
  behavior stands.

## Design critique (scorecard + three directions)

When the person says the page is ugly, looks like a beginner made it, or asks how to
beautify it, do not jump to a restyle. Run the critique protocol in
`references/design-critique.md`, then see `references/directions.md` §决策类型 → 页面表达重点:

- Score eight dimensions 1–5 with one visible observation each: hierarchy, spacing,
  type, color, alignment/grid, density, states, accessibility. Use the page-type
  weights; 90 = weighted ≥ 4.5 and no dimension below 3.
- Show one score, the bottom two, the top three findings, and exactly three
  directions — conservative / balanced / bold — each with its changes, trade-offs
  and expected score.
- Run the CLI when available: `peaks design critique --project . --screenshots
  a.png,b.png --review design/critique-<rid>.json --json` validates the schema v2
  review, computes the weighted score and writes
  `design/critique-<yyyy-mm-dd>.md` plus a self-contained `.html` human view. The
  LLM supplies every score, finding and direction; the CLI never judges.
- Add evidence without changing the judgment: `--url <url>` measures the live DOM
  at 1280×800 (WCAG contrast pairs/failures, type sizes, spacing off the named
  4px ladder, alignment edges) and `--before`/`--after` (both or neither) embed a
  side-by-side visual validated through the screenshot inventory. Both are
  **measured evidence**; the 8-dimension score and three directions stay judged
  and advisory. A failed render is a blocked `DESIGN_CRITIQUE_URL_*` code with a
  next action, never a pass or a zero.
- The person picks; never pick for them. Implement one direction at a time, then
  re-screenshot and re-score.
- It is advisory, not a gate. When the repo has no frontend app root,
  `peaks design check --screenshots ... --screenshot-review ... --gate` still
  supplies the measured inventory and the v1 six-dimension evidence; the critique
  adds alignment/density, the three directions and the before/after.

## Experience evaluation gate (HEART + triangulation)

When a UI change needs evidence that it is usable, not merely pretty, run the
protocol in `references/experience-evaluation.md` and read `references/directions.md` §决策类型 → 页面表达重点 before calling it done:

- Pick the stage first: pre-concept, prototype usability, or post-launch continuous
  evaluation.
- Choose 2–4 HEART dimensions (Happiness, Engagement, Adoption, Retention, Task
  Success) with a source, time window and baseline; with no real users, label the
  result `proxy evidence` and use heuristics or task walkthroughs.
- Complete the 8 visual principles checklist and the state-coverage matrix, then
  record findings with severity 0–4 and write `design/experience-eval-<rid>.json`.
- Validate it with `peaks design experience-check --project . --input design/experience-eval-<rid>.json --json`; a non-zero result names the contract error.
- Triangulate quantitative + qualitative + expert evidence; record conflicts
  instead of averaging them away, and mark missing evidence `not measured`.
- This evidence is advisory and complements the critique; `peaks design check
  --gate` remains the gate. Never invent metrics, users or baselines.

## Measured fidelity diff (advisory)

When the person asks "how close is this build to the design draft?" — a draft vs
implementation check, or a before/after of one edit — run the measured pixel diff instead
of eyeballing the two screenshots. It answers with a mismatch percentage, an advisory
verdict and a hotspot grid that localises the drift a DOM/geometry score misses (type
rendering, colour, shadow, spacing). The LLM runs `peaks design diff` and `peaks design
critique ... --design <png> --url <url>` on the person's behalf; the person never types the
command. Read `references/implementation-fidelity-and-system.md` for when to use it, what it measures, how to
read the hotspots back to the fix, and the named refusal codes. It is advisory: the pixel
section never changes the critique score, the three directions or any gate verdict.

## Prototype → code (direction + fidelity, not a refusal)

A request to "design this UI" or "restore this prototype in React" is in scope: it takes the
direction / prototype workflow, never a boundary refusal.

- **Design a UI from nothing:** run the slop audit, then the direction matrix
  (`references/directions.md`); the person picks one of the named directions and the same
  inventory → implementation → fidelity loop follows.
- **Restore a prototype:** an HTML page (including a large one), a screenshot set or a design
  export is first inventoried (tokens, regions, components, states, interactions), mapped to
  the project's components and tokens, implemented through `peaks-ui` (dispatched with `peaks
  sub-agent dispatch ui` for the visual artifact) and `peaks-rd` (source), and measured
  section by section with `peaks design fidelity` (geometry), `peaks design diff` (pixels) and
  `peaks design critique --design` (the eight dimensions). The token numbers and the default
  bans are `../bee/peaks-ui/references/design-language-system.md` and
  `../bee/peaks-ui/references/anti-slop-hard-rules.md` — read them before the inventory.
- **The honest target:** structure + token + state/interaction parity with a recorded pixel
  budget — not "100% identical". Rendering stacks differ; the method says which differences
  are engine-caused and not to chase. Read `references/implementation-fidelity-and-system.md` for the full
  method and `references/directions.md` for the direction cards. This skill owns the direction
  decision and the fidelity acceptance; it never edits `src/**` itself.

## OpenDesign prototype handoff (link + local app)

When the person pastes a prototype link (an OpenDesign share page, a LAN preview, a local
HTML/PNG) and says the local front end is running, take the handoff path instead of a manual
screenshot review.

- **Public link:** do not fetch it in this phase. Open it at 390x844, 834x1112 and 1280x800,
  save the three PNGs, and pass them as local files. **LAN/local:** pass the URL directly; a LAN
  host needs its exact `--allow-private-host`, and metadata/link-local addresses are always
  refused.
- **First action** is `peaks design prototype capture` (the LLM runs it). It writes a runtime
  snapshot, per-viewport screenshots, implementation screenshots and a first-screen pixel diff.
  A blocked capture is never a pass; read the refusal code back in plain language.
- **Login:** obtain an optional Playwright storage state through a headed browser login the
  person performs; keep it runtime-only and never log or commit it. No state + a login wall is
  blocked.
- **Design system:** if the person has an OpenDesign package folder, the LLM runs
  `peaks design system inspect` on it; propose the token/contract change, show the diff, and
  write it only after the person confirms (`.bak` first). The package is read-only; never vendor
  it, and never copy its `DESIGN.md` wholesale into the contract.
- **Implementation** stays delegated: `peaks-rd` for `src/**` and `peaks-ui` for the visual
  artifact. Re-capture after each section and read the mismatch % + hotspots back to the person.
- `peaks design check --gate` remains the only gate. Capture, diff and critique are advisory.
- Full commands, snapshot layout, refusal codes and the token-mapping rules live in
  `references/open-design-handoff.md`.

## OpenDesign catalog (optional picker)

When the person wants an OpenDesign look but has not named a system or a template, run the
catalog first; never ask for a slug, an id or a filesystem path.

- **Local first:** scan the local `design-systems/` (or the folder the person points at); when it
  is absent or empty, fall back to the official `nexu-io/open-design` repository.
- **Show 3–5 candidates in everyday language:** name, category, one-line description, and why it
  suits this page. The person picks; "你帮我选" gets one recommendation with a reason, then a
  confirmation.
- **After the pick:** fetch the package into the runtime, inspect it, propose the token/contract
  change, show the diff, and write only after the person confirms (`.bak` first).
- **Templates:** the same catalog/fetch path; a template is direction/prototype reference, not a
  design system.
- **Never block:** an empty or rate-limited catalog offers a local folder or the existing default;
  the screenshot/HTML path keeps working. The whole OpenDesign surface stays optional.

## Style and interaction catalogs (reference only)

When the person names a style, asks what style to try, or asks for a distinctive component
interaction, read `references/ui-design-catalogs.md`. StyleKit
(`https://github.com/AnxForever/stylekit`, MIT) provides ten named style families with token and
recipe seeds, 24 interactions, 84 animations and 37 page templates; Pin UI
(`https://github.com/shadcn-labs/Pin-UI`, MIT components; name/logo/demo media excluded) provides
35 tactile components in four groups plus Blocx page sections.

- **Pick by job:** choose at most one style family and one tactile interaction per page; use the
  catalog entry as one direction candidate or component recipe, never as default chrome.
- **Translate, do not paste:** map catalog tokens into the project `DESIGN.md` contract and
  declare heavy interactions in `design/motion.json` with fallback and reduced motion.
- **Reference-only boundary:** never install an MCP server, CLI or agent skill, or run
  `shadcn add`, without explicit human consent; never send private code; keep the MIT notice
  when code is copied. Accessibility, the slop audit and `peaks design check` still decide.
- **Design-system structure:** when building or auditing a reusable UI system, read
  `references/implementation-fidelity-and-system.md` (primitive → semantic → component → page layers,
  component documentation's five sections, and "when not to use").

## Per-route parallel read-only audit

The audit and the fidelity check are reads, so they may fan out; the page write never does.
When the audit covers two or more routes, give each route one **read-only** reader:

- **One reader per route.** Each reader inspects its route's screenshot, fidelity verdict
  and declared `routeMarkers` evidence, and returns a bounded report. It reads and reports;
  it does not edit, does not write the page, and never commits.
- **Writes stay sequential.** `peaks-rd` still receives one sequential dispatch once the
  readers' evidence is merged, and page edits stay single-threaded. Parallelism lives in the
  audit, never in the remediation.
- **A failed reader is an ERROR, never a pass.** A reader that times out or errors marks its
  route **ERROR**; it is never read as "this route had no problem". Rerun it, or audit the
  routes serially, and state the degradation in the conclusion. One route's `blocked` still
  blocks the audit — it does not become a pass because another route was green.
- **No rid, no artifact contract, no worktree lease.** Read-only auditing writes nothing, so
  nothing is bound or leased; those belong to the parallel-write surface (S3.3).

## From usable to good-looking (the five moves)

"The features are there, but it still looks wrong" is not fixed by "make it more premium".
Replace adjectives with these five moves, in order; the fast lane `peaks-race-design` uses the
same method for a single page. Run them **after** the slop audit and the direction matrix
below: remove the tells, pick a direction, then polish.

1. **Reference by the kind of page.** Tool UI: Linear (hierarchy), Raycast (search/shortcuts);
   marketing site: Stripe (narrative), Notion (content organisation); flows: Mobbin; brand and
   motion: Awwwards.
2. **Screenshot plus the reason.** Circle what you like — title size, whitespace, nav, image-to-
   text ratio — and name it. One primary reference per round; others fill local gaps only.
3. **Rules before pages.** Write the numbers first: background, accent, type scale, spacing,
   radius ("body 16px, card gap 24px"), then adjust per content and device.
4. **First screen first.** Real title, image and button; decide the direction there, then
   extend to the rest and to the interaction states.
5. **Look at the actual screenshot every round**, desktop and phone. Name the three most
   obvious problems (what is cramped, what steals attention, what is misaligned), fix those
   three, screenshot again.

## Slop audit (before any direction)

Aim the gate at AI tells, not at taste adjectives. Method adapted from two external
references (read them; do not install or execute them without the user's approval):
`github.com/felipebasurto/unslop-ui` (a rule catalog for tells) and `github.com/heydamir/unslop`
(an audit-first procedure). The catalog below is the subset the design gate can check.

- **The shared hard bans and the mandatory self-verification** live in
  `../bee/peaks-ui/references/anti-slop-hard-rules.md` (hero copy cap, no eyebrow, no decorative
  numbering, banned palette pairs, AI vocabulary, pill clusters, card-in-card; desktop + mobile
  screenshots before "done"). Apply them here as defaults; an exception is explicit and recorded.
- **Audit first, name the tell, then propose a direction.** List each problem with where it
  lives; derive the direction from the product (its character, the one or two moments that carry
  the colour, a signature detail), never from a generic "premium" aesthetic. Do not redesign a
  screen that is already good — say so.
- **Ordered passes** (each pass touches only its axis): spacing → colour → icons → copy → type →
  layout → details → visuals and motion. This is a redline review, not a rewrite.
- **Copy tells** (remove, do not restyle): eyebrows above headings; decorative `01 /` numbering;
  subtitles that repeat the title; botsplaining ("click the button above"); leaked design notes
  ("(updates in real time)"); status strings not tied to real state; label + placeholder + helper
  all saying the same word; staccato slogans; badges and status dots with no state; decorative
  emoji or tinted icon squares; arrows after links; generic names ("Learn more", "Submit").
  Rewrite the retained string as a plain statement; no em dashes, no AI vocabulary ("seamless",
  "robust", "empower", "effortlessly"), no forced rule of three.
- **Surface tells (opt-in, only when the user asks for the visual surface):** hue-to-hue gradients,
  gradient text, coloured glows; off-scale spacing (use 4, 8, 12, 16, 20, 24, 32, 40, 48, 64);
  `font-extrabold`/`font-black` (use 500 or 600); `transition-all`, `hover:scale-*`, fade-up on
  scroll, count-up numbers (named properties at 150 ms; show content in place); thick coloured
  edge stripes unless they encode state.
- **Charts:** title the measure, not the chart type; no reading instructions; direct labels instead
  of a legend box; hairline gridlines; one line of KPI context.
- **Guardrails:** delete first, write little; never invent numbers, speeds, features or
  testimonials; preserve `aria-label`, `alt`, visible labels, links and anything tied to real
  state; a screen with nothing to cut stays untouched; unverifiable claims become follow-up tasks,
  not silent edits.

## Design vocabulary (steer with adjectives, not pixels)

Adapted from `github.com/pbakaus/impeccable` (the "design vocabulary" thesis) — read it as a
reference; do not install or execute it. Its lesson: the person directs in adjectives, the skill
translates them into tokens.

- **Nine steering directives.** bolder · quieter · distill · colorize · typeset · layout ·
  animate · delight · overdrive. "太吵" → quieter; "too timid" → bolder; "too dense" → distill;
  "needs colour" → colorize; "flat hierarchy" → typeset; "wrong grid" → layout; "nothing moves" →
  animate; "one delightful moment" → delight; "go all in" → overdrive. Ask for an adjective only
  when two directions are genuinely equally defensible.
- **Three layers, in order.** Context first — `PRODUCT.md` / `DESIGN.md` carry audience,
  constraints, palette with semantic roles, component inventory and a **negative list**; then the
  named vocabulary; then the deterministic gate. The gate is code (`peaks design check`,
  `designlang slop`), never a model: fast, cheap, stable.
- **The negative list beats the positive one.** "No card-in-card, no hue-to-hue gradient, no
  default Inter/Roboto face, no skipped heading level, no 12px body text" catches slop faster than
  any adjective.
- **Ceiling warning.** This vocabulary raises the floor (40 → 80), not the ceiling; say so rather
  than promising taste.

## Platform lens (vendor-neutral, Apple HIG-inspired)

- Eight principles as questions, not badges: purpose, agency, responsibility, familiarity,
  flexibility, simplicity, craft, delight.
- Accessibility blocks the pass: text scaling, contrast, control size, screen-reader names,
  keyboard access, reduced motion and transparency.
- Platform conventions: tabs / toolbars / sheets / safe areas on mobile; menus / windows /
  sidebars / shortcuts on desktop; light and dark both handled.
- An improvement plan is five things: palette, type roles, layout wireframe, one signature
  element, motion spec.

## Motion, named

- Name the motion instead of gesturing at it. A vocabulary of named moves with a spec each
  (`showheyohtaki.github.io/motion-prompt`, MIT — reference only) lets the direction say
  "the card settles with #012 at 180ms" instead of "make it feel smooth". Read
  `references/directions.md` for the two external dictionaries, a reusable entry
  structure, and the migration contract (replace text/colour/assets; preserve duration,
  easing, delay and path).
- Bound it: 150–250ms for state changes, named properties only (never `transition-all`), and a
  reduced-motion variant is required, not optional.
- **Pattern budget.** Inventory the page's scroll, motion and navigation patterns against
  `references/motion-pattern-catalog.md` before proposing a direction. One heavy scroll or
  narrative pattern per screen; every heavy pattern needs a fallback (button, pagination, static
  image, plain scroll) and a reduced-motion variant. Never stack parallax + zoom + mask + video
  scrub + marquee. Scroll hijacking, un-pausable marquee/carousel and video scrubbing are red
  lines, not polish options.
- **Declare it so the gate can judge it.** Record the page's patterns in `design/motion.json`
  (`name` / `heavy` / `fallback` / `reducedMotion`, plus `acceptedRisk` for a red line).
  `peaks design check` fails `DESIGN_MOTION_STACKING`, `DESIGN_MOTION_FALLBACK_MISSING`,
  `DESIGN_MOTION_REDUCED_MOTION_MISSING`, `DESIGN_MOTION_RED_LINE` and
  `DESIGN_MOTION_SCROLL_HIJACK`, and warns `DESIGN_MOTION_UNKNOWN_PATTERN`. The shape and the
  slug convention are in the catalog's "Declaring motion in `design/motion.json`" section.

## Direction matrix (after the slop audit, before the five moves)

Name the possible directions before committing to one. Methods: `references/directions.md`
(cards A–L; §决策类型 → 页面表达重点) and `references/token-families.md` (three token families).

**Read the idea brief's five-state list when one exists.** A confirmed idea brief under
`.peaks/_runtime/<sessionId>/idea/` carries the page states the requirement must show — empty,
loading, error, no permission, over-limit — plus the "not doing" scope. Treat those as design
inputs: every state needs a screen or a designed absence, and nothing outside the not-doing
list gets built.

- **Propose six named directions** (three in the fast lane), each with a metaphor, its main
  interaction, and the product shape it suits. Draw the vocabulary from what the style does to
  information (tool / reading / memorable), not from what it looks like.
- **The person picks one.** Ask once, with a plain-language choice; never pick a visual
  direction for them. The only exception is a project contract that already records
  `styleBaseline` — then reuse it and say so.
- **Then attach a token family** (paper-editorial, product-calm, poster-contrast) and record
  `styleBaseline: <family>` in the contract. The family's accent is a slot: override it with the
  project's real brand colour.
- **Two scenario classes, both requirement-first.** A page or flow uses product composition
  (matrix → composition → tokens → build → screenshot check). A component system uses the
  component path below. A page that adds components runs both.
- **Motion is part of the direction**, not decoration: use the shared motion table and always
  honour `prefers-reduced-motion`, keyboard operation and touch.

## Component path (scenario B)

When the deliverable is a component system rather than a page:

1. Inventory the components the product actually needs, and for each write its state matrix —
   `default / hover / focus / active / disabled / loading / error`, plus `empty` for collections.
2. Give each component its sizes, tokens and motion; the states are the deliverable, not an
   afterthought.
3. Provide one positive and one negative example per component.
4. Record the inventory and state matrix in the contract (`## Components`), and verify the
   rendered states, not the description.

## Contract rules are classified

When authoring or revising the contract, classify every rule as **mandatory** (logo proportion,
core identity elements, required information), **variable** (a stated range for secondary
colour, image ratio, number of selling points), **advisory** (positive and negative examples)
or **exception** (conditions, approver, scope, expiry). Log every exception; an unlogged
exception becomes the new standard. Card J in `references/directions.md` carries the review
checklist.

## Hard rules (spec §10)

- Never return `pass` when the engine, the browser, URL trust or the change set is missing.
  `blocked` is not a pass.
- designlang is an on-demand add-on (not bundled in the main CLI install, so
  `npm i -g peaks-loop` never downloads a browser). Install it on demand only
  after the person agrees (with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` so the
  install never downloads a browser either, or using a Playwright browser
  mirror). Every browser check reuses the Chrome already installed on the
  machine (`CHROME_PATH`, `/Applications/Google Chrome.app`, or system Chrome)
  or the Chromium already cached by Playwright MCP — peaks never downloads a
  browser. A missing engine or browser is `blocked`, never a pass.
- **An audit always starts with `peaks design check`.** Do not inspect pages, reason about
  drift or draft findings before that command has run; if it cannot run, say why and report
  the reason. A manual audit is not a substitute for the engine's verdict.
- **Do not conflate the engine's outcomes.** `not-applicable` (not a UI project) is not
  `blocked`; `blocked` is reserved for a missing engine, browser, URL trust or change set;
  empty `findings` with null drift is "not measured", never "clean".
- Never write an observed outlier into the contract automatically.
- Never require the user to type a CLI verb or hand-author evidence: the user picks or
  describes in natural language, and the LLM runs the CLI on the user's behalf.
- Never vendor designlang source, or install its plugin, MCP or skill.
- Never commit session artifacts or runtime screenshots; only redacted or synthetic
  screenshots may be committed, and only after user confirmation — see
  `design/exemplars/README.md`.
- Never deliver a feature/bugfix handoff without `design/check-<rid>.md`: the
  `DESIGN_CONFORMANCE` prerequisite refuses `rd:qa-handoff` once its back-compat window closes.
- G3a is hard only where a baseline exists: fidelity below 90 fails, an unreachable or
  trusting-side block is `blocked`, and a route without a baseline is `skipped('no-baseline')`
  — never a pass and never an invented baseline.
- Route identity is evidence-bound, in BOTH directions. A negative marker counts only when it
  opens the page's own title or a heading, and a declared marker is observed only there too — a
  shared header button (`Sign in` on every page) or a sidebar link is chrome, so it can neither
  prove a wrong route nor satisfy a declaration.
  A route whose `paved-road.json` declares no `routeMarkers` entry cannot be told apart after a
  client-side redirect, so the stage is inert. G2 and G3a record that judgment as an evidence line:
  `route <path>: inert (no routeMarkers entry)` for an inert route, or
  `route <path>: declared marker observed` for one whose marker was observed. Declare a marker for
  every route the gate must identify, and never read the inert line as a pass. The marker must be
  text the page's own title or a collected heading carries; designlang collects headings inside
  semantic sections only, so a marker whose only home is a non-semantic `<h1>` reads as unobserved
  and blocks the route.
- G3b is advisory: the rubric's six dimensions (each 1–5) are normalised to the 40-point scale
  the spec names, a below-threshold total warns, and the threshold only becomes a failure after
  a recorded calibration run. `--skip-exemplar` needs the user's own words and never skips G3a.
- Never let general taste rules from `peaks-ui` override a project contract.
- Never let the `peaks-code` core flow depend on an optional MCP.
- Never become a second `peaks-code`: this skill does not edit source and does not take over
  feature development.

## Output contract

- Produces: `design/contract.md`, `design/tokens.json`, `design/paved-road.json` and the design check report `design/check-<rid>.md`
- Format: Markdown design contract with required sections tokens, components and routes; JSON fields `tokens` (object), `components` (array), `routes` (array)
- Validate: `peaks design check --gate` writes `design/check-<rid>.md` and exits 0, or reports `blocked` / `fail` for repair
