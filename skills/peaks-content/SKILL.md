---
name: peaks-content
description: Non-code orchestrator for content workflows (draft / edit / publish / archive). Use when a user wants to drive an end-to-end content-production loop (blog post, newsletter, marketing copy, social thread, doc page) where the LLM must coordinate draft / edit / tone / publish / archive stages with explicit gates between them, and where the user only wants to speak natural language and pick options. NOT for free-form chatting; NOT for code review. Reuses the peaks-loop Loop Engineering primitives (Loop Engineering Asset, Bee Asset, Workflow Trace, Evolution Evaluation) but does NOT import peaks-code internals. Triggers on `/peaks-content`, "peaks content", "content workflow", "publish this to <channel>", "edit the draft", "archive the previous version".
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

# peaks-content

`peaks-content` is the **content-domain** orchestrator for peaks-loop. It drives an end-to-end content-production loop — draft, edit, publish, archive — through LLM-mediated sub-agents (the "bees") so a non-technical user can produce a polished, channel-ready piece of writing by speaking natural language and picking from multi-choice options. The user never types a CLI verb; the user never hand-authors markdown or JSON; the LLM runs every structured operation on the user's behalf.

This is a **content-domain** orchestrator. It is NOT code (peaks-code does that), NOT research (a future `peaks-research` skill does that), NOT data, NOT medical, and NOT legal. It does NOT import peaks-code internals — it reuses the same Loop Engineering primitives (Loop Engineering Asset, Bee Asset, Workflow Trace, Evolution Evaluation) defined in the shared guideline file at `.peaks/standards/loop-engineering-guidelines.md`.

## Loop Engineering role

`peaks-content` is a **non-crystallizing orchestrator** for the content domain. The skill drives LLM-mediated sub-agents (the "bees" — see "Sub-agents (the bees)") that perform the actual draft / edit / publish work. The skill does NOT crystallize `loop_release` / `bee_release` / `crystallization_event` rows by itself. A user may optionally invoke `peaks asset crystallize` AFTER a run to persist the workflow as a Loop Engineering asset, but that is a separate, post-run step owned by `peaks-maker` (not this skill).

This non-crystallizing shape mirrors the M6 `peaks-maker` pattern: the durable artifact of a content run is the published piece + the archive history, not a peaks-loop SkillHub release. Crystallizing the orchestrator itself would conflate "I shipped a blog post" with "I want this run to become a reusable skill" — two different user intents, kept on two different timelines.

Reference: the karpathy-engineered red lines that govern every Loop-Engineering-participating peaks-* skill live at `.peaks/standards/loop-engineering-guidelines.md`. `peaks-content` honors `RL-0` (karpathy × darwin co-equal), `RL-1` (Human-NL-Choice-Only), `RL-2` (no durable change pre-run), `RL-8` (peaks-code domain boundary), and `RL-9` (desktop + share go through the peaks CLI).

## When to use

Concrete triggers:

- The user says `/peaks-content` or "peaks content" or "content workflow".
- "Draft a blog post about `<topic>`" / "write a post on `<topic>`".
- "Edit the draft" / "tighten the tone" / "check the claims" / "shorten this".
- "Publish to `<channel>`" / "post this to Medium" / "send the newsletter" / "schedule the thread".
- "Archive the previous version" / "supersede the old post".
- "Take this topic from draft to publish" (full-pipeline run).
- "What stage is `<draft>` in?" (inspect-pipeline-state run).
- "Save this draft → edit → publish loop as a Loop Engineering asset" (crystallization request — routed to `peaks asset crystallize`).

## NOT for — when peaks-content must refuse

The rubric-banned surfaces — `peaks-content` MUST refuse these targets:

- **Medical advice** — anything that contains (or appears to contain) clinical recommendations, dosage, diagnosis, or treatment. The skill refuses and routes the user to a different peaks-* skill with stricter medical gates.
- **Legal advice** — anything that contains statutory interpretation, contract review, or jurisdictional guidance. The skill refuses and routes the user to a legal-domain peaks-* skill.
- **Financial advice** — anything that contains investment guidance, tax planning, or securities recommendations. The skill refuses and routes the user to a finance-domain peaks-* skill.
- **User-generated content moderation** — bulk review, flagging, takedown, or appeal handling for user-submitted content is a different policy with different gates; the user must use a moderation-specific peaks-* skill.
- **Personal data extraction** — drafts that ingest emails, phone numbers, addresses, government IDs, or other PII into the piece. The skill refuses to ingest PII (see RL-2).
- **Code-coupled content** — drafts that require the LLM to write or modify source code (e.g. "show me the API response in this post") are routed to peaks-code for the code part; the content part stays here, but only after the code piece is stable.
- **Hand-authored markdown / JSON** — anything that requires the user to type markdown structure or fill a JSON file. The LLM authors the markdown; the user describes the intent in NL.

If the only available candidate falls in a banned surface, the skill surfaces the skip list with reasons and asks the user to expand the topic source — it does not bypass the rubric.

## Domain boundary (RL-8 echo)

`peaks-content` is **content-domain only**. It does NOT do code, research, data, medical, or legal. Cross-domain work goes to:

- `peaks-code` for code.
- `peaks-research` (future) for research.
- `peaks-product` (future) for product artifacts.
- A medical-domain peaks-* skill for medical content.
- A legal-domain peaks-* skill for legal content.

Each of these is a separate orchestrator skill, NOT a subclass of `peaks-content` and NOT a subclass of `peaks-code`. Each must import `.peaks/standards/loop-engineering-guidelines.md` and pass `peaks skill lint --category loop-engineering-readiness`.

## Inputs (NL or choice only — RL-1)

The skill accepts exactly **four** trigger forms. Every form resolves via `AskUserQuestion` multi-choice or free-form NL; the user never types a CLI verb or hand-authors JSON.

1. **A. Run a stage on a piece** — "draft a post about `<topic>`" / "edit the draft" / "publish to `<channel>`" / "archive `<old-version>`". The user names the stage; the LLM finds the piece in `.peaks/content/drafts/` and runs only that stage.
2. **B. Run a full pipeline** — "take this topic from draft to publish". The skill proposes the 4-stage chain (draft → edit → publish → archive) and asks for one confirm pick.
3. **C. Inspect pipeline state** — "what stage is `<draft>` in?" The skill reads the frontmatter and returns a one-screen status.
4. **D. Crystallize the workflow** — "save this draft → edit → publish loop as a Loop Engineering asset". The skill routes to `peaks asset crystallize` after a successful run; the crystallization prompt itself is owned by `peaks-maker`, not this skill.

The user also provides: (a) the topic or piece slug (NL — "hermes-agent launch post", "Q3 newsletter", "developer-tool thread"); (b) the target channel (NL — "blog", "Medium", "Twitter thread", "email newsletter", "internal doc"); (c) the tone (NL — "casual", "editorial", "technical"); (d) the length target (NL — "500 words", "a long-form post"); (e) the publish deadline (ISO or NL — "next Friday" → the LLM derives an ISO date).

## Growth framing (人货场 3.0)

When a piece is meant to support growth, check the four-factor frame before drafting:
which audience asset it addresses (behavior / interest / relationship / value), which offer
role it serves (引流 / 利润 / 形象 / 狙击), which field it belongs to (content / transaction /
relationship) and which touchpoint handoff it improves. Name one edge and one measurable next
action; do not turn one piece into a multi-offer pitch. Keep unsourced numbers as `假设` and
do not invent audience or conversion data for the story.

## Default runbook

The 6-step procedure the LLM must follow on every run. The LLM runs the CLI on the user's behalf — the user only describes and picks.

### 1. Anchor + skill marker

```bash
peaks workspace init --project .
peaks skill presence:set peaks-content --gate startup
```

### 2. NL interview (one question at a time)

The LLM asks ONE question at a time (the "test user does not know the system" scenario). The interview collects: the piece slug (or the LLM looks it up in `.peaks/content/drafts/`), the target channel, the tone, the length target, and the publish deadline. The user never sees a JSON form or a CLI prompt — every input is a multi-choice pick or free-form NL.

### 3. Draft stage — `bee-content-draft`

The LLM dispatches to the draft bee. The draft is a plain markdown file at `.peaks/content/drafts/<slug>.md`. The frontmatter captures the 4-section brief (see "PR / artifact format"). The body is the actual content.

### 4. Edit stage — `bee-content-edit`

A separate edit bee runs. The 4-section gate fires between draft and edit:

- **Tone gate** — the edit bee confirms the piece matches the user-confirmed tone.
- **Factual-claims gate** — the edit bee flags any claim that lacks a citation. Drafts with unflagged claims cannot advance to publish (RL-3).
- **Length gate** — the edit bee confirms the piece is within the user-confirmed length target.
- **No-PII gate** — the edit bee scans for emails, phone numbers, addresses, government IDs. If any are present, the bee refuses to advance and tells the user which lines to remove (RL-2).

### 5. Publish stage — `bee-content-publish` (GATED on user pick)

A separate publish bee runs. The gate fires between edit and publish: the user (Human-NL-Choice-Only) confirms the **final draft + target channel** via `AskUserQuestion`. The skill MUST ask the user to pick the final channel + final tone + final length before any external write. Only after the user's pick is captured does the publish bee run.

**Hard rule (RL-1 enforcement):** the skill MUST refuse to write to any external channel (Twitter / Medium / email / Discord / etc.) without an explicit user pick. The user is the only actor who can authorize an external write. The LLM may prepare the payload (markdown, tags, schedule), but the actual outbound call is gated on the user's choice.

### 6. Archive stage — `bee-content-archive`

The previous version of the piece (if any) is moved to `.peaks/content/archive/<channel>/<slug>-<version>.md`. A `crystallization_event` is recorded for the full run only if the user picked option D in the inputs (and even then, the crystallization itself is owned by `peaks-maker` via `peaks asset crystallize`).

## Failure branches

The runbook above is the happy path. Each branch below is a **STOP** point — resolve it before the next stage runs.

- **If the draft bee fails to produce `.peaks/content/drafts/<slug>.md`** → stop the pipeline and report the missing path; do not run the edit bee against a missing file.
- **If the edit bee's PII scan finds a match** → refuse to advance and hand the person the exact line numbers; the run stays at the draft stage.
- **If the publish pick is dismissed or `AskUserQuestion` returns no selection** → do not publish; keep the draft at `.peaks/content/drafts/` and stop before the archive stage.
- **If the channel adapter is unavailable** → fall back to writing the payload at `.peaks/content/published/<channel>/<slug>-<version>.md` and give the person that file to post manually; record the run as `publish-pending`.
- **If the archive step fails** → keep the new version in the drafts directory and stop; do not overwrite the previous version, and never publish without an archived predecessor.

## Sub-agents (the bees)

The skill orchestrates four bees. Each bee is a sub-agent dispatch; the skill is the orchestrator that schedules them. Each bee has its own prompt + context; none of them touch the user's content directly without the orchestrator passing them the artifact path.

- `bee-content-draft` — generates the first draft from a brief. Consumes: topic + tone + length + audience. Produces: `.peaks/content/drafts/<slug>.md` with frontmatter + body.
- `bee-content-edit` — runs tone / factual / length / PII checks. Consumes: the draft path + the frontmatter brief. Produces: an edit report (line-level findings) + an advance/blocked verdict.
- `bee-content-publish` — formats + posts to the channel (gated on user pick). Consumes: the final-draft path + the user-confirmed channel. Produces: the outbound payload + the publish receipt.
- `bee-content-archive` — moves the previous version to the archive dir. Consumes: the current-version path + the new-version path. Produces: the archived copy + a manifest update.

## Visual illustrations (optional, reference only)

When an article, post or newsletter would be clearer with diagrams or illustrations, read
`references/visual-explanations.md` after the draft or outline is settled. It lists the optional
external skills (`diagram-design`, `smart-illustrator`, `ian-xiaohei-illustrations`,
`guizang-material-illustration`; `concept-infographic-engine` source unverified) and the
consent-gated `npx -y skills@latest use <owner>/<repo>@<skill>` temporary form (never
auto-install or persist a skill; never send private data; image models need explicit consent
and a key from the environment). Pick 1-3 illustration spots for a short post (3-5 for
long-form), QA labels and text, and save assets under
`.peaks/_runtime/<sessionId>/peaks-content/assets/<slug>/`, never in the project root. The
publish gate still needs the person's explicit pick; never publish images to an external
channel without it.

## PR / artifact format

The markdown file header used in `.peaks/content/drafts/<slug>.md`:

```markdown
---
title: <piece title>
channel: <target channel>
status: draft | edit | publish | archive
version: <semver>
created_at: <ISO>
updated_at: <ISO>
author_intent_raw: <the user's original NL request>
tone: <user-confirmed tone>
length_target: <user-confirmed length>
publish_deadline: <ISO or null>
crystallization_event: <id or null>
---
```

The 4-section brief is stored as the frontmatter; the body is the actual content. This mirrors M4/M5 evidence-brief conventions. The `crystallization_event` field is null unless the user picked option D in the inputs and a crystallization event was recorded by `peaks-maker`.

## Red lines (karpathy 4-section form)

Each red line below is written in the karpathy 4-section form (Failure modes / Rewrite / Self-check / Out-of-scope). The skill refuses to advance past any red line violation.

## RL-1 — Human-NL-Choice-Only (echo; the publish gate)

**Failure modes.** User is asked to hand-fill JSON or type a CLI verb; user pushed into schema decisions; user accepts opaque publish recommendations by default; the publish bee writes to an external channel without an explicit user pick.

**Rewrite.** Every user input is either an `AskUserQuestion` multi-choice pick or free-form NL. The LLM runs the CLI. The publish bee is gated on an explicit `AskUserQuestion` confirm of channel + tone + length; the LLM may prepare the payload, but the outbound call only fires after the pick.

**Self-check.** Did any step require the user to type a verb? Is the publish bee blocked until the user picks the channel? Does every recommendation include an evidence brief? Does the new skill still gate every CLI invocation through the LLM?

**Out-of-scope.** Machine-driven CI flows; emergency security gates (LLM + red lines take over; user is informed in NL).

## RL-2 — No personal data (PII) in any draft

**Failure modes.** A draft contains an email, phone number, postal address, or government ID; the edit bee advances the piece anyway; the piece publishes with PII and the user's privacy is exposed.

**Rewrite.** The edit bee MUST scan the draft for emails, phone numbers, addresses, and government IDs. If any are present, the bee refuses to advance and the user must explicitly remove them before the next gate. Forbidden patterns: `\b\S+@\S+\.\S+\b`, `\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b`, any 9-digit numeric run, any line containing "SSN" / "passport" / "driver's license".

**Self-check.** Does the edit bee's report include a PII scan section? Are any of the forbidden patterns matched in the draft? If matched, did the bee refuse to advance?

**Out-of-scope.** Public-figure bylines (the user explicitly opted in to a public byline at draft time), branded content that names the user's company (not personal data).

## RL-3 — No fabricated citations / facts

**Failure modes.** A draft makes a claim ("X% of users prefer Y") with no citation; the edit bee advances the piece anyway; the piece publishes with unverified claims and the user's credibility is exposed.

**Rewrite.** The edit bee MUST flag any claim that lacks a citation. Drafts with unflagged claims cannot advance to publish. A "claim" is any sentence containing a number, a percentage, a date, a named study, or a comparative ("X is faster than Y"). A "citation" is a URL, a paper title, or a user-supplied source pointer.

**Self-check.** Does the edit bee's report include a claims-without-citations list? Is the list empty? If non-empty, did the bee refuse to advance?

**Out-of-scope.** Subjective opinions ("I think X"), user-supplied anecdotes ("in my experience"), or branded opinions ("we believe X") — these are not factual claims.

## RL-4 — One piece = one decision

**Failure modes.** The LLM batch-publishes multiple pieces in one user pick; the user did not see each piece's final draft; an embarrassing piece slips through with the good ones.

**Rewrite.** Each piece gets its own confirm pick. The publish bee is invoked once per piece. The user sees the final draft of THIS piece only and confirms THIS piece's channel + tone + length. No "publish all 5 of these" UI affordance is offered.

**Self-check.** Did the user see a confirm pick for THIS piece? Did the publish bee run for THIS piece only? Is the count of pieces the user confirmed equal to the count of pieces the publish bee ran for?

**Out-of-scope.** A user-explicit "publish the whole batch" — the skill surfaces the list, asks the user to confirm each one, and refuses to bulk-publish.

## RL-5 — Tone + length + channel are user-confirmed before publish

**Failure modes.** The LLM infers tone / length / channel from the brief alone; the user did not confirm; the piece publishes with the wrong shape.

**Rewrite.** The publish bee refuses to run without these three fields set in the frontmatter. The user-confirmed values come from the `tone`, `length_target`, and `channel` fields of `.peaks/content/drafts/<slug>.md`. If any of the three is null or empty, the publish bee returns `BLOCKED_NEEDS_USER_CONFIRM`.

**Self-check.** Are all three frontmatter fields non-null at publish time? Did the user confirm each of the three in the publish-gate pick? If any field changed during edit, did the user re-confirm?

**Out-of-scope.** Auto-correction at edit time — the edit bee may propose a tone tweak, but the user must re-confirm before the publish bee runs.

## RL-6 — Drafts are immutable once published

**Failure modes.** A live edit modifies a published piece without archiving the previous version; the user loses the audit trail; the piece's history is untraceable.

**Rewrite.** Once a piece is published, the only path to update it is the archive step. A "live edit" without archive is forbidden. The archive step moves the previous version to `.peaks/content/archive/<channel>/<slug>-<version>.md` before the new version is written.

**Self-check.** Is the previous version present in the archive dir? Does the new version have a semver greater than the archived one? Did the archive step run BEFORE the new write?

**Out-of-scope.** Typo fixes — those go through the same archive step (typo fixes are version bumps, not silent edits).

## RL-7 — No medical / legal / financial advice

**Failure modes.** The LLM drafts a piece that contains medical dosage, legal interpretation, or investment guidance; the user ships it; the user is exposed to liability.

**Rewrite.** The skill MUST refuse to draft any piece that contains (or appears to contain) advice in those domains. The trigger phrases are checked at draft time: any sentence containing "should take", "is safe to", "prescribe", "diagnose", "statute", "case law", "investment recommendation", or similar domain markers → the skill refuses and routes the user to the appropriate peaks-* skill.

**Self-check.** Does the draft contain any of the forbidden trigger phrases? If yes, did the skill refuse to advance? Did the skill surface the skip list with reasons?

**Out-of-scope.** General-audience health explainers ("how sleep works"), legal news summaries ("the EU passed a law"), financial education ("how index funds work") — these are not advice in the actionable sense.

## RL-8 — Cross-domain work is a different skill

**Failure modes.** The skill smuggles code-writing into a blog post; the user gets a code-coupled draft that the LLM cannot reliably produce; the content piece relies on broken code.

**Rewrite.** If the user asks for a content piece that requires code (e.g. "show me the API response in this post"), the skill routes the code part to `peaks-code`; the content part stays here, but only after the code piece is stable and reviewed. The skill never writes or modifies source code.

**Self-check.** Does the draft reference code that the LLM authored? If yes, did that code go through `peaks-code` first? Is the code piece reviewed and stable?

**Out-of-scope.** Documentation pages that link to existing code snippets in the user's repo (read-only references, no code authoring).

## RL-9 — Crystallization is opt-in

**Failure modes.** The skill auto-crystallizes a run, polluting the user's SkillHub with one-off content runs; the user did not opt in; the asset pool fills with low-signal content loops.

**Rewrite.** The skill does NOT auto-crystallize. The user must pick option D in the inputs to crystallize a run as a Loop Engineering asset. Even then, the crystallization itself is owned by `peaks-maker` via `peaks asset crystallize`; the skill only records the run in the frontmatter `crystallization_event` field.

**Self-check.** Is the `crystallization_event` field null unless the user picked option D? Did the skill refuse to call `peaks asset crystallize` without the user pick?

**Out-of-scope.** Replay of a previously crystallized content run — the replay is a new run, not a new crystallization; the frontmatter `crystallization_event` field points to the existing asset, not a new one.

## Boundaries

What this skill MUST NOT do:

- **Publish to any external channel without an explicit user pick** (RL-1 / RL-5).
- **Touch the user's repo** (write to source code) — `peaks-code` does that.
- **Hand-author markdown / JSON on the user's behalf** when the user is just describing intent.
- **Ingest personal data** into the draft (RL-2).
- **Run a publish** without the user-confirmed tone / length / channel (RL-5).
- **Live-edit a published piece** without archiving the previous version (RL-6).
- **Draft medical / legal / financial advice** (RL-7).
- **Smuggle code-writing into a content piece** (RL-8).
- **Auto-crystallize a run** without the user's option D pick (RL-9).
- **Batch-publish multiple pieces in one user pick** (RL-4).

## Audit (reproducibility)

The 5-line verification block the user can run after a content run:

```bash
cat .peaks/content/drafts/<slug>.md            # piece exists, frontmatter is complete
git status .peaks/content/                    # archive step committed
cat .peaks/content/archive/<channel>/<slug>-<version>.md 2>/dev/null   # previous version archived
.peaks/standards/loop-engineering-guidelines.md -c "RL-1|RL-5|RL-7"   # ensure RLs are referenced
.peaks/_runtime/<sessionId>/crystallization-event.json 2>/dev/null   # crystallization event if user picked D
```

If any line returns an unexpected value, the run has been mutated externally; the per-piece frontmatter + the archive history are the source of truth.

## First-class outputs

The skill produces the following files for the user to verify:

- `.peaks/content/drafts/<slug>.md` — the working draft (frontmatter + body).
- `.peaks/content/drafts/<slug>.edit-report.md` — the edit bee's report (tone / factual / length / PII findings).
- `.peaks/content/archive/<channel>/<slug>-<version>.md` — the previous version (after archive step).
- `.peaks/content/published/<channel>/<slug>-<version>.md` — a copy of the published piece (for audit; the real publish lives on the channel).
- `.peaks/_runtime/<sessionId>/peaks-content/run-summary.md` — the LLM's run summary (stage sequence, gate verdicts, user picks).
- `.peaks/_runtime/<sessionId>/peaks-content/publish-receipt.json` — the publish bee's receipt (channel, post URL, timestamp).
- `.peaks/_runtime/<sessionId>/crystallization-event.json` — the crystallization event (only if the user picked option D).

## Output contract

- Produces: `.peaks/content/drafts/<slug>.md`, `.peaks/content/drafts/<slug>.edit-report.md` and `.peaks/_runtime/<sessionId>/peaks-content/run-summary.md`
- Format: Markdown draft and edit report; run-summary fields `slug` (string), `channel` (string), `tone` (string), `lengthTarget` (number) and stage verdicts
- Validate: check the draft and edit-report files exist under `.peaks/content/` and the four edit checks (tone, factual-claims, length, No-PII) are recorded in `run-summary.md`
