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

# peaks-content

`peaks-content` is the **content-domain orchestrator** for peaks-loop: it drives an end-to-end content-production loop — draft, edit, publish, archive — through LLM-mediated sub-agents ("bees") so a non-technical user can produce a polished, channel-ready piece by speaking natural language and picking options. The user never types a CLI verb or hand-authors markdown/JSON; the LLM runs every structured operation on the user's behalf.

It is a **non-crystallizing orchestrator**: it does NOT crystallize `loop_release` / `bee_release` / `crystallization_event` rows itself; `peaks asset crystallize` after a run is a separate post-run step owned by `peaks-maker`. The durable artifact is the published piece + archive history, not a SkillHub release. It is NOT code (`peaks-code`), research, data, medical, legal or finance; it does NOT import peaks-code internals — it reuses the shared Loop Engineering primitives in `.peaks/standards/loop-engineering-guidelines.md` and honors `RL-0`, `RL-1`, `RL-2`, `RL-8`, `RL-9`.

## When to use / NOT for

- **Use for**: `/peaks-content`, "peaks content", "content workflow"; "draft a blog post about `<topic>`"; "edit the draft" / "tighten the tone" / "check the claims"; "publish to `<channel>`" / "send the newsletter"; "archive the previous version"; "take this topic from draft to publish" (full pipeline); "what stage is `<draft>` in?"; "save this draft → edit → publish loop as a Loop Engineering asset" (routed to `peaks asset crystallize` via `peaks-maker`).
- **NOT for — refuse these targets**: medical advice, legal advice, financial advice; user-generated content moderation; personal-data extraction (PII ingestion); code-coupled content (route the code part to `peaks-code`, content stays here only after the code is stable); hand-authored markdown/JSON (the LLM authors it). If the only candidate falls in a banned surface, surface the skip list with reasons and ask the user to expand the topic source — never bypass the rubric.
- **Domain boundary (RL-8 echo)**: cross-domain work goes to `peaks-code` (code), a future `peaks-research` / `peaks-product`, or medical/legal-domain skills — each a separate orchestrator, not a subclass of `peaks-content`.

## Inputs (NL or choice only — RL-1)

Exactly four trigger forms, all resolved via `AskUserQuestion` multi-choice or free-form NL (never a CLI verb or hand-authored JSON):

1. **A. Run a stage on a piece** — name the stage; the LLM finds the piece in `.peaks/content/drafts/` and runs only that stage.
2. **B. Run a full pipeline** — proposes the 4-stage chain (draft → edit → publish → archive) and asks for one confirm pick.
3. **C. Inspect pipeline state** — reads `.peaks/content/drafts/<slug>.md` frontmatter and returns a one-screen status.
4. **D. Crystallize the workflow** — routes to `peaks asset crystallize` after a successful run (owned by `peaks-maker`).

The user also supplies in NL: topic or piece slug, target channel, tone, length target, publish deadline (the LLM derives an ISO date).

## Growth framing (人货场 3.0)

When a piece supports growth, check the four-factor frame before drafting: which audience asset it addresses (behavior / interest / relationship / value), which offer role it serves (引流 / 利润 / 形象 / 狙击), which field it belongs to (content / transaction / relationship), and which touchpoint handoff it improves. Name one edge and one measurable next action; do not turn one piece into a multi-offer pitch. Keep unsourced numbers as `假设`; never invent audience or conversion data.

## Default runbook (the LLM runs every command)

1. **Anchor + skill marker** — `peaks workspace init --project .` and `peaks skill presence:set peaks-content --gate startup`; the session workspace is the artifact root.
2. **NL interview (one question at a time)** — collect the piece slug (or look it up in `.peaks/content/drafts/`), target channel, tone, length target and publish deadline; every input is a multi-choice pick or free-form NL.
3. **Draft stage — `bee-content-draft`** — dispatches the draft bee; it writes the plain markdown draft `.peaks/content/drafts/<slug>.md` with the 4-section frontmatter brief and the content body.
4. **Edit stage — `bee-content-edit`** — a separate edit bee runs the four-check gate between draft and edit: **Tone gate** (matches user-confirmed tone), **Factual-claims gate** (any claim lacking a citation is flagged; drafts with unflagged claims cannot advance to publish, RL-3), **Length gate** (within the confirmed length target), **No-PII gate** (emails, phone numbers, addresses, government IDs → refuse to advance and name the lines, RL-2).
5. **Publish stage — `bee-content-publish` (GATED on user pick)** — the gate fires between edit and publish: the user confirms final draft + target channel + tone + length via `AskUserQuestion` before any external write. The skill MUST refuse to write to any external channel (Twitter / Medium / email / Discord / etc.) without that explicit pick; the LLM may prepare the payload, but the outbound call only fires after the pick (RL-1, RL-4, RL-5).
6. **Archive stage — `bee-content-archive`** — moves the previous version to `.peaks/content/archive/<channel>/<slug>-<version>.md`; records a `crystallization_event` for the full run only if the user picked option D (crystallization itself is `peaks-maker`'s `peaks asset crystallize`).

## Failure branches

- If the draft bee fails to produce `.peaks/content/drafts/<slug>.md` → stop the pipeline and report the missing path; do not run edit against a missing file.
- If the edit bee's PII scan finds a match → refuse to advance and hand the person the exact line numbers; the run stays at draft.
- If the publish pick is dismissed or `AskUserQuestion` returns no selection → do not publish; keep the draft and stop before archive.
- If the channel adapter is unavailable → fall back to writing `.peaks/content/published/<channel>/<slug>-<version>.md` for manual posting and record `publish-pending`.
- If the archive step fails → keep the new version in drafts and stop; never overwrite the previous version, and never publish without an archived predecessor.

## Sub-agents (the bees)

Each bee is a sub-agent dispatch; the orchestrator schedules them and passes the artifact path. `bee-content-draft` — first draft from a brief (topic + tone + length + audience) → `.peaks/content/drafts/<slug>.md`. `bee-content-edit` — tone / factual / length / PII checks → an edit report (line-level findings) + advance/blocked verdict. `bee-content-publish` — formats + posts (gated on user pick) → outbound payload + publish receipt. `bee-content-archive` — moves the previous version to the archive dir → archived copy + manifest update.

## Visual illustrations (optional, reference only)

When a piece would be clearer with diagrams, read `references/visual-explanations.md` after the draft or outline is settled. It lists the optional external skills (`diagram-design`, `smart-illustrator`, `ian-xiaohei-illustrations`, `guizang-material-illustration`) and the consent-gated `npx -y skills@latest use <owner>/<repo>@<skill>` temporary form (never auto-install or persist; never send private data; never publish images without the person's pick). Save assets under `.peaks/_runtime/<sessionId>/peaks-content/assets/<slug>/`, never in the project root.

## PR / artifact format

`.peaks/content/drafts/<slug>.md` frontmatter:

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

The body is the actual content; `crystallization_event` is null unless the user picked option D.

## Red lines (karpathy 4-section form, condensed)

- **RL-1 Human-NL-Choice-Only** — every input is an `AskUserQuestion` pick or free-form NL; the LLM runs the CLI; publish is gated on an explicit channel + tone + length pick.
- **RL-2 No PII in any draft** — edit scans for emails (`\b\S+@\S+\.\S+\b`), phone numbers (`\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b`), addresses, 9-digit runs, "SSN"/"passport"/"driver's license"; refuse to advance and name the lines.
- **RL-3 No fabricated citations / facts** — flag any claim (a sentence with a number, percentage, date, named study or comparison) lacking a citation (URL, paper title or user-supplied pointer); unflagged claims cannot advance.
- **RL-4 One piece = one decision** — each piece gets its own confirm pick and its own publish run; never bulk-publish.
- **RL-5 Tone + length + channel are user-confirmed before publish** — if any is null/empty the publish bee returns `BLOCKED_NEEDS_USER_CONFIRM`; a tone change during edit needs re-confirmation.
- **RL-6 Drafts are immutable once published** — the only update path is archive first (`.peaks/content/archive/<channel>/<slug>-<version>.md`), then the new version; typo fixes are version bumps too.
- **RL-7 No medical / legal / financial advice** — refuse domain advice markers ("should take", "prescribe", "diagnose", "statute", "case law", "investment recommendation"); general explainers/news/education are out of scope of this ban.
- **RL-8 Cross-domain work is a different skill** — code parts route to `peaks-code`; never write or modify source code.
- **RL-9 Crystallization is opt-in** — never auto-crystallize; only option D, and only `peaks-maker` calls `peaks asset crystallize`.

## Boundaries (Hard rules — do not)

- Do not publish to any external channel without an explicit user pick (RL-1 / RL-5).
- Never touch the user's repo or write source code — `peaks-code` does that.
- Do not hand-author markdown / JSON on the user's behalf when the user is just describing intent.
- Never ingest personal data into the draft (RL-2), or publish without confirmed tone / length / channel (RL-5).
- Never live-edit a published piece without archiving the previous version (RL-6).
- Never draft medical / legal / financial advice (RL-7), smuggle code-writing into a piece (RL-8), auto-crystallize (RL-9), or batch-publish in one pick (RL-4).

## Audit and first-class outputs

Verification commands after a run: `cat .peaks/content/drafts/<slug>.md`; `git status .peaks/content/`; `cat .peaks/content/archive/<channel>/<slug>-<version>.md`; check `.peaks/_runtime/<sessionId>/crystallization-event.json` if option D. The frontmatter + archive history are the source of truth.

Outputs: `.peaks/content/drafts/<slug>.md`; `.peaks/content/drafts/<slug>.edit-report.md`; `.peaks/content/archive/<channel>/<slug>-<version>.md`; `.peaks/content/published/<channel>/<slug>-<version>.md`; `.peaks/_runtime/<sessionId>/peaks-content/run-summary.md`; `.peaks/_runtime/<sessionId>/peaks-content/publish-receipt.json`; `.peaks/_runtime/<sessionId>/crystallization-event.json` (only option D).

## Output contract

- Produces: `.peaks/content/drafts/<slug>.md`, `.peaks/content/drafts/<slug>.edit-report.md` and `.peaks/_runtime/<sessionId>/peaks-content/run-summary.md`
- Format: Markdown draft and edit report; run-summary fields `slug` (string), `channel` (string), `tone` (string), `lengthTarget` (number) and stage verdicts
- Validate: check the draft and edit-report files exist under `.peaks/content/` and the four edit checks (tone, factual-claims, length, No-PII) are recorded in `run-summary.md`
