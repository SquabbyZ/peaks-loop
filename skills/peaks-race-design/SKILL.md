---
name: peaks-race-design
description: Fast lane for design work — this window edits the page directly, with no sub-agents and no paperwork. Use it when a single page or component needs a visual direction, a prototype restored into that one page, or a polish pass that a screenshot can check (spacing, type scale, a first-screen direction, a card that looks off). Not for a design system, many routes, shared components, or any work needing a durable audit trail — those belong to peaks-design or peaks-code, and a repo that adopted a design contract still runs its gate. Triggers on /peaks-race-design, "peaks race design", 直接改设计, 快速改 UI, 这个页面看着不对, 页面很丑, 帮我美化, 设计打分, 还原这个页面, 按原型改这个页面.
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

# Peaks-Loop Race Design

Fast lane for design work in a code repository: this window edits the page directly, inspects
real screenshots, and skips the sub-agent paperwork. Use it when the change is one page or one
component whose visual delta you can hold in your head and re-check in a screenshot — a spacing
pass, a type scale, a card that "looks off", a first-screen direction.

**Not this skill** when: the work is cross-cutting (a design system, many routes, a shared
component), needs a durable audit trail or acceptance gates, or touches a risk surface named in
`../peaks-code/references/fast-lane-norm.md` — those belong to `peaks-design` (the orchestrator)
or `peaks-code`. A fast lane is a smaller window, not a lower bar: if the repo has adopted a
design contract, the delivery gate still applies.

**Probe before you start.** Run
`peaks code orchestrator-can-do --lane race --race-subtasks <n> --race-files <n> --race-risk <list>`
first; when `raceVerdict.mustHandoff` is true, stop and hand the work to `peaks-code`.

## The five moves (what actually makes AI-made UI look right)

The failure sentence is always the same: "the features are there, but it still looks wrong."
Answering it with "make it more premium" buys more shadows and gradients. These five moves replace
that with something executable.

1. **Find the right reference first.** Tool UI: Linear for hierarchy, Raycast for search and
   shortcuts. Marketing site: Stripe for product narrative, Notion for content organisation.
   Product flows live on Mobbin; brand expression and motion on Awwwards. Pick by the *kind* of
   page, not by taste in general — the input is one named `reference` line, not a mood.
2. **Give a screenshot AND the reason.** A link alone is not a reference. Circle what you like —
   the title size, the whitespace, the nav, the image-to-text ratio — and say which one it is.
   One primary `screenshot` reference per round; other references only fill a local gap.
3. **Rules before pages.** Fix background, accent, type scale, spacing and radius as numbers
   first ("body 16px, card gap 24px" beats "refined"). Treat the numbers as a starting point and
   adjust per content and device — but write the `token` numbers down before drawing the page.
4. **First screen first.** Put the real title, image and button in it; decide the direction
   there. The `first-screen` screenshot is the artifact; only then extend to the rest of the page
   and to interaction states.
5. **Look at the actual screenshot every round.** Desktop and phone. Each round, name the three
   most obvious problems in plain words — what is cramped, what steals attention, what is
   misaligned — fix those three, and screenshot again. The artifact of each round is a fresh
   `screenshot` plus the three fixed problems. Repeat until the three are gone.
6. **The direction must live in form.** When the ask is "the title and the button both shout",
   the fix is typographic — a face, a weight, a size and space that let the title lead by form —
   not a quieter palette over the same heavy CTA. The outputs are the `direction` line and the
   list of tells the audit kept out; do not put back a tell the audit just cut (a lock icon, an
   emoji, a gradient) — that is the audit contradicting itself.

## The slop audit (run it before the five moves)

STOP before you delete anything: audit and name the tells first, and cut only what the audit lists.

Tells are cheaper to delete than to design around. Adapted from
`github.com/felipebasurto/unslop-ui` (rule catalog) and `github.com/heydamir/unslop`
(audit-first procedure) — read them as references; do not install or execute them without
asking the user.

1. **Audit and name** every offending element with where it lives; the output is an audit `list`,
   and it is audit-only when the screen is already solid. Do not redesign a good screen.
2. **Ordered passes, one axis at a time:** spacing → colour → icons → copy → type → layout →
   details → visuals and motion. A redline review, not a rewrite.
3. **Copy tells:** eyebrow labels, decorative `01 /` numbering, subtitles repeating the title,
   botsplaining, leaked design notes, status strings/dots/badges not tied to real state,
   label+placeholder+helper saying one thing, staccato slogans, decorative emoji, arrows after
   links, generic names. Rewrite as a plain statement; the output is rewritten `copy`, with no
   em dashes, no "seamless/robust/empower/effortlessly", no forced rule of three.
4. **Surface tells:** gradients and glows, off-scale spacing (4/8/12/16/20/24/32/40/48/64),
   `font-extrabold`, `transition-all`, `hover:scale-*`, fade-ups, count-ups; thick coloured edge
   stripes unless they encode state. Each tell lands on a `fix-list` with the element it lives on.
5. **Guardrails:** STOP before you delete: cut first, never invent numbers or testimonials,
   preserve `aria-label`, `alt`, visible labels, links and real state; a screen with nothing to
   cut stays untouched.

## Steering vocabulary (adjectives in, tokens out)

STOP before any edit: the direction is agreed with the person first. Adapted from
`github.com/pbakaus/impeccable` — reference only, never installed or executed.

- Nine directives: bolder · quieter · distill · colorize · typeset · layout · animate · delight ·
  overdrive. "太吵" → quieter; "too timid" → bolder; "too dense" → distill; "flat hierarchy" →
  typeset. The person steers with adjectives; you translate, and you ask for one only when two
  directions are equally defensible.
- The negative list is the strong one: no card-in-card, no hue-to-hue gradient, no default
  Inter/Roboto face, no skipped heading level, no 12px body text. Say which tell the audit cut.
- This lifts the floor, not the ceiling — do not promise taste.

## Motion and platform, minimum viable

- Name the motion (`showheyohtaki.github.io/motion-prompt`, MIT — reference only): a move, its
  duration and easing, instead of "make it smooth". 150–250ms, named properties only, and a
  reduced-motion variant.
- **Pattern budget (fast lane).** Inventory the page's patterns against the peaks-design skill's
  motion-pattern-catalog reference; keep at most one heavy scroll pattern, name its fallback and
  its reduced-motion variant, and do not stack. Red lines: scroll hijacking, un-pausable
  marquee/carousel, scroll-driven video/image sequences, long intro animations. Record the
  declaration in `design/motion.json`; `peaks design check` fails `DESIGN_MOTION_STACKING`,
  `DESIGN_MOTION_FALLBACK_MISSING`, `DESIGN_MOTION_REDUCED_MOTION_MISSING`,
  `DESIGN_MOTION_RED_LINE` and `DESIGN_MOTION_SCROLL_HIJACK`, and warns
  `DESIGN_MOTION_UNKNOWN_PATTERN`.
- Platform conventions are part of the direction: safe areas and tabs/toolbars on mobile,
  menus/shortcuts on desktop; accessibility (contrast, control size, focus, screen-reader names)
  blocks the pass rather than being noted after it.
- STOP: the direction is agreed before any file changes; nothing is committed or deleted until
  the person confirms it.

## Fast direction (three candidates, the person picks)

After the slop audit and before the five moves, name three directions rather than sculpting one
from adjectives. Each carries a metaphor, its main interaction and the product shape it suits;
the person picks. Then attach one token family and keep it for every page in the task.

- Vocabulary, the token quick table, the typography trust checklist and the polish loop:
  `references/design-quick.md`.
- Never pick a visual direction for the person; the only exception is a contract that already
  records `styleBaseline`.
- Motion: hover 150 ms, menus 200 ms, settle 300 ms, entrances 400–500 ms; honour
  `prefers-reduced-motion`, keyboard operation and touch.
- A visual direction is a user choice even in 24h mode — pause for it, as the shared hygiene
  block says.

## Contract and gate discipline (when `design/` exists)

- Read `design/contract.md` + `design/paved-road.json`; pages use `componentEntrypoints` only.
- Before delivery, the LLM runs `peaks design check` toward the gate (the user never types
  a CLI verb). A `blocked` is an environment problem to fix, not a pass; a `fail` is yours
  to fix.
- A `settings`-style page with inputs is legitimate: the probe's form signal only blocks when a
  declared route marker is unobserved.
- Route identity reads the page's own identity (title, headings) against a marker declared per
  route in `paved-road.json` `routeMarkers`; a shared header button is never evidence. Declare a
  marker for a route the gate must identify — undeclared, a client-side redirect leaves the
  stage inert, and inert is not a pass.
- STOP before any commit: never commit runtime screenshots; only redacted or synthetic captures belong beside exemplars.

## Screenshot-only review (advisory)

No frontend app root? A screenshot hand-off still gets a verdict. `peaks design check
--screenshots a.png,b.png` (comma-separated or repeatable) returns `screenshot-review` (exit 0)
instead of `not-applicable`/`DESIGN_NOT_FRONTEND`. It is **advisory**: never a pass, and its
`--gate` evidence marker stays `not-applicable`, so it cannot satisfy `DESIGN_CONFORMANCE` as one.

- The inventory is measured: path, sha256, byte size and PNG/JPEG (WebP best-effort) header
  dimensions.
- The rubric is judged: `--screenshot-review <json>` with `schemaVersion: 1`, `reviewedBy`, and
  per image `{ path, sha256, rubric: { hierarchy, spacing, type, color, states, accessibility }
  each 1..5, findings, limitations }`. Every entry must match an inspected screenshot by path or
  sha256; a missing/invalid/mismatched review is `blocked`, never an invented score.
- An image over 2 MiB, an unsupported extension, an unreadable header, or a path escaping the
  project root is `blocked` (`DESIGN_SCREENSHOT_*`). Without `--screenshots`, `not-applicable` is
  unchanged.

## Design critique (fast lane)

When the ask is "this looks off / ugly / beginner" and a screenshot can check it, use the
critique protocol in `../peaks-design/references/design-critique.md`:

- Score eight dimensions 1–5 with one visible observation each; show one score, the
  bottom two, three findings and exactly three directions (conservative / balanced /
  bold).
- Run the CLI when available: `peaks design critique --project . --screenshots
  a.png,b.png --review design/critique-<rid>.json --json` validates the schema v2
  review, computes the weighted score and writes the Markdown report plus a
  self-contained HTML human view. The LLM supplies every score; the CLI never judges.
- Optional measured evidence: `--url` adds live-DOM contrast/type/spacing facts at
  1280×800; `--before`/`--after` (both or neither) embed a side-by-side visual. The
  measured facts never change the judged 8-dimension score or the directions; a
  failed render is a blocked `DESIGN_CRITIQUE_URL_*` code, never a pass.
- The person picks; this window implements one direction at a time, then
  re-screenshots and re-scores.
- It is advisory. **STOP before any commit**; never commit runtime screenshots.

## Fidelity diff (fast lane)

When a design draft exists and this window built or polished the page, a measured pixel
diff is the quickest honest check of how close the build is. Use the same rules as the
governance lane — read `../peaks-design/references/implementation-fidelity-and-system.md` — and run
`peaks design diff` (or `peaks design critique --design <png> --url <url>`) on the
person's behalf; never hand them the command. The verdict is advisory, the hotspot grid
points at the fix, and the pixel section never changes the judged critique score. It is a
read: no source is touched.

## Restoring one page from a prototype

A prototype (HTML/screenshot/design draft) for a single page is in scope here: take the
shared method in `../peaks-design/references/implementation-fidelity-and-system.md` — inventory the section
(tokens, regions, components, states, interactions), map it to the project's components and
tokens, implement, then measure with `design fidelity` (geometry) and `design diff` (pixels).
This lane cannot dispatch a sub-agent, so it applies `peaks-ui`'s rules in-window:
`../bee/peaks-ui/references/design-language-system.md` (the token numbers) and
`../bee/peaks-ui/references/anti-slop-hard-rules.md` (the default bans and the desktop +
mobile screenshot self-check).
The honest target is structure + token + state/interaction parity with a recorded pixel
budget, never "100% identical"; the reference names which differences are engine-caused and
not to chase. A prototype spanning several routes or introducing shared components is not a
fast-lane task — hand it to `peaks-design`.

## OpenDesign handoff (fast lane)

When the person gives a prototype link (or a local HTML/PNG) and the local front end is running,
this lane can do the handoff for one page without dispatching a sub-agent:

- **Public link:** do not fetch it; open it at 390x844, 834x1112 and 1280x800, save the PNGs,
  and pass them as local files. **LAN/local:** pass the URL directly with the exact
  `--allow-private-host`; metadata/link-local addresses are always refused.
- The LLM runs `peaks design prototype capture` with `--prototype` and `--implementation`;
  read the snapshot, the mismatch % and the hotspots. A login wall without a storage state is
  blocked, never a page to score.
- If an OpenDesign package is given, the LLM runs `peaks design system inspect` and uses its
  tokens for this page. Do not overwrite the contract from this lane; hand a contract change to
  `peaks-design`.
- Implement in this window, re-capture after each round, then run `peaks design critique` with
  the prototype screenshot. `peaks design check --gate` still applies if the repo adopted a
  contract.
- Multi-route, shared components, or a durable audit trail: hand to `peaks-design`.
- Full commands, snapshot layout and refusal codes: `../peaks-design/references/open-design-handoff.md`.

## OpenDesign catalog (fast-lane picker)

When the person has not named a system or a template, run the catalog first; never ask for a
slug, an id or a path. Scan the local `design-systems/` first, fall back to the official repo; show
3–5 candidates in everyday language (name, category, one line, why it suits this page); the person
picks, and "你帮我选" gets one recommendation with a reason. After the pick, fetch into the runtime,
inspect, and use the tokens for this page. Templates work the same way and are reference material.
An empty or rate-limited catalog offers a local folder or the default; the whole surface is
optional and never blocks the existing path.

## Per-route parallel read-only audit

When the check spans two or more routes (the page plus a redirect target, or a shared shell
that renders on several routes), the audit and the fidelity check may run in parallel — but
only the reading and the judging:

- **One read-only reader per route.** Each reader audits its own route's screenshot,
  fidelity evidence and route-identity marker, and returns a bounded verdict. STOP at that
  verdict: it never writes the page, never edits anything, and never commits.
- **Page writes stay single-threaded.** Only this window edits the page, and it does so
  after merging the readers' verdicts. Parallelism stops at the edge of the read and the
  judgment; it never reaches `Edit`, `Write` or the delivery gate.
- **A failed reader is an ERROR, never a pass.** A reader that times out or errors is
  marked **ERROR**, never "this route had no problem". Rerun it or read the routes serially,
  and say in the conclusion that the audit was degraded.
- **No rid, no artifact contract, no worktree lease.** Read-only auditing writes nothing,
  so it binds and leases nothing; those belong to the parallel-write surface (S3.3).

## Concurrency in this lane — parallel reading, single-threaded writing

The lane edits the page itself; it does not serialise the reads that inform the edit.

- **Capture in parallel.** One round takes the desktop and phone screenshots, the
  interaction states and the current `design check` in the same turn. The three named
  problems are read from the combined set, not from one viewport after another.
- **Judge in parallel, write once.** The per-route readers above run together; the page
  edit happens once, after their verdicts are in.
- **One gate over the union.** The delivery check runs once after the merged edit; a red
  route is not re-gated per route.
- **Never fan out writes.** Only this window edits the page; parallel units are read-only,
  and runtime screenshots are never committed.
- **A failed reader or capture is ERROR**, never "the route looked fine". Rerun it or read
  serially, and say in the conclusion that the audit was degraded.

## Failure branches

- **If `peaks design check` fails -> fix the page** and re-run the check; never report a fail to the person as a verdict.
- **If the probe cannot run -> hand back** to `peaks-code` with the reason; a blocked environment is not a pass.
- **If a reader errors -> mark it ERROR** and read the routes serially — the serial read is the fallback, and the conclusion states the audit was degraded.
- **If a round's screenshot shows no change -> stop** and re-check the three named problems before another edit.

## Hard rules (do NOT do)

STOP before any write, commit or delete in this section — the fast lane still runs the repo's gate.

- Never invent numbers, testimonials or product claims; cut the tell instead.
- Never pick a visual direction for the person; the three candidates are their pick.
- Never commit runtime screenshots — only redacted or synthetic captures.
- Never fan out parallel writes; only the read-only audit may run per route.
- Never treat a failed reader as a pass; ERROR is not "no problem".

## Boundaries

- It imports `.peaks/standards/loop-engineering-guidelines.md` and is a sibling fast lane to
  `peaks-race-code`, not a sub-mode: it does design work in a repository, and it does not
  orchestrate RD/QA.
- The user speaks or picks; the LLM runs every command and reads every screenshot back to them
  in plain language.

## Output contract

- Produces: page changes built from a design draft plus the design critique report (`design/critique-<rid>.json`) and its Markdown/HTML pair
- Format: JSON critique review and Markdown report; fields `score` (number), `dimensions` (array of 8), `findings` (array), `directions` (array of 3)
- Validate: run `peaks design check` or `peaks design critique --project . --screenshots a.png,b.png --review design/critique-<rid>.json --json` and keep the verdict advisory
