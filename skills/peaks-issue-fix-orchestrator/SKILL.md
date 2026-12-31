---
name: peaks-issue-fix-orchestrator
description: 'End-to-end orchestrator that surveys open issues in a target repo, classifies them by difficulty, mines reference merged-PRs, fixes each issue with real commits (with Repository + AI-modified declaration), writes normalized PR description files, and emits a one-line submit script. Use when the user wants to drive a "fix N open issues and prepare PRs" run on an upstream repo (any language; primarily Python + TypeScript). Reuses Loop Engineering primitives: 4-layer asset model, Darwin ratchet, karpathy-engineered red lines, Human-NL-Choice-Only. Triggers on `/peaks-issue-fix-orchestrator`, "fix 30 issues", "dogfood on <repo>", "open-issue sweep on <repo>".'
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

# peaks-issue-fix-orchestrator

User-facing skill that turns a natural-language "dogfood on this repo, fix 30 open issues" request into a reproducible batch fix run. The LLM orchestrates survey, classification, reference-PR mining, per-batch fix + commit, per-branch relocation, normalized PR-body authoring and submit-script emission. The user only describes a target and picks among a few multi-choice options.

## Loop Engineering role

A **non-crystallizing orchestrator**: no `loop_release` / `bee_release` / `crystallization_event` rows in the local SkillHub. Its durable artifact is the git history plus PR body files inside the **target repo**; a post-run `peaks asset crystallize` is owned by `peaks-maker`, not this skill. Shared red lines: `.peaks/standards/loop-engineering-guidelines.md` (`RL-1`, `RL-2`, `RL-3`, `RL-8`).

## When to use

- The user says `/peaks-issue-fix-orchestrator` or `peaks issue-fix-orchestrator`.
- "Dogfood on `<owner>/<repo>`" or "open-issue sweep on `<owner>/<repo>`".
- "Fix 30 (or N) open issues" / "prepare PRs for the top open issues" / "ship PRs against upstream".
- A team wants a `simple + medium + hard` difficulty-banded sweep on a Python or TypeScript upstream.

## When NOT to use (rubric-banned — MUST refuse)

- **OAuth / auth / secrets / token / credential-pool** paths (e.g. `tools/mcp_oauth.py`, `agent/auth/*`, anything mutating `.env` / keyring / token cache).
- **Agent-loop critical paths**: `agent/conversation_loop.py`, `agent/tool_guardrails.py`, `agent/error_classifier.py` retry-loop interaction.
- **Model router / inference-classifier** surfaces that gate the retry loop.
- **Prompt-cache** surfaces (`*/prompt_cache*`, `*/token_cache*`, cache TTL, OTel propagation that touches the cache).
- **Multi-subsystem refactors** touching >3 modules or adding a new public API surface.
- **macOS-only / Windows-only** candidates — replace with cross-platform alternatives before commit (RL-7).
- Anything touching a **security-critical hot path** (auth, secrets, prompt cache, agent loop, model router, tool dispatcher).

If the only candidates fall in these surfaces, surface the skip list with reasons and ask the user to expand the issue source list — never bypass the rubric.

## Inputs (NL or choice only — RL-1)

Four trigger forms; every form resolves via `AskUserQuestion` multi-choice or free-form NL, and the user never types a CLI verb or hand-authors JSON.

1. **`user_explicit count`** — "fix 30 issues": LLM picks the first N after classification.
2. **`difficulty bucket sizes`** — "10 simple + 10 medium + 10 hard": pick via multi-choice (`[10/10/10]`, `[5/10/15]`, `[15/5/10]`, `[20/10/0]`).
3. **`scope-bounded count`** — "fix every memory-provider bug": filter the survey by the user's NL filter, take all matches.
4. **`survey-only`** — "just survey, no commits": produce `01-issue-survey.md` + skip list; no commits, no PRs.

The user also provides the upstream `<owner>/<repo>` and optional `max-diff-lines` cap (default 30); the LLM derives the working directory from `peaks workspace init`.

## Default runbook

Flow: `survey → classify → reference PRs → fix + commit → per-issue branches → PR body + submit script`.

### 1. Anchor + skill marker

```bash
peaks workspace init --project <repo>
peaks skill presence:set peaks-issue-fix-orchestrator
```

### 2. Survey

Three pages of `GET /repos/<owner>/<repo>/issues?state=open&per_page=100` via the public REST API (no auth). Save raw JSON to `<plan>/raw/page-1.json` ... `page-3.json` and a summary table at `<plan>/01-issue-survey.md` Section A.

### 3. Classify

Bucket 10 simple + 10 medium + 10 hard by the rubric (file scope, blast radius, surface area). Replace a platform-only candidate with the next cross-platform alternative and log the swap in `01-issue-survey.md` Section E. List 5+ skipped issues with reasons in Section D.

### 4. Mine reference PRs

Search closed/merged PRs via `GET /search/issues?q=is:pr+is:merged+<topic>`; capture PR# + title + touched paths + a one-line mimic strategy in `<plan>/02-reference-pr-summary.md`; cache raw responses in `raw/ref-pr-<issue>.json`.

### 5. Fix + commit (per-batch)

Dispatch sub-agents in three batches: **simple**, **medium**, **hard**. Each returns commit SHAs + per-issue file paths. Each commit body MUST be:

```text
fix(<scope>): <short title> (#<NNNNN>)

Repository: https://github.com/<owner>/<repo>
AI-modified: yes
Modifying tool: peaks-loop / peaks-issue-fix-orchestrator
Session: <ISO date>
Reference PR(s): <PR list>

<1-2 paragraph body>

Closes #<NNNNN>
```

- **Author identity** = local gitconfig `user.name` / `user.email`; never override to an AI name.
- **No** `Co-Authored-By: Claude / Anthropic / MiniMax` trailer — AGENTS.md red rule.
- Tests: run the touched area's test before commit; if none exists, add one, and paste the output in the PR body.

### 6. Relocate commits to per-issue branches

For each fix, cut a per-issue branch from upstream HEAD and cherry-pick the commit:

```bash
git checkout -b fix/<NNNNN>-<slug> <upstream-HEAD>
git cherry-pick <sha>
git checkout main
```

Then reset `main` to upstream HEAD (never `--force` push). `git log <upstream-HEAD>..main` must be empty at end of run (RL-8).

## PR body format

Each PR description follows the normalized 11-section shape:

```markdown
# fix(<scope>): <short title> (#<NNNNN>)

## Summary
<1-paragraph description of the issue and the user-visible fix>

## Root cause / Scope
<1-paragraph: file(s) + class/function + the path through the bug>

## Fix
<1-paragraph: the change, with code-block snippet if short>

## Tests
<test file paths + a 1-line description of what each test asserts>

## Reference
<the merged PR(s) mimicked + a 1-line "why this is a good mimic">

**Repository:** https://github.com/<owner>/<repo>
**AI-modified:** yes
**Branch:** fix/<NNNNN>-<slug>
**Issue:** Closes #<NNNNN>
```

Output path: `<repo>/.peaks/_runtime/<sessionId>/peaks-issue-fix-orchestrator/prs/<NNNNN>.md` — one file per issue.

## Submit script

Write `<repo>/.peaks/_runtime/<sessionId>/peaks-issue-fix-orchestrator/push-all-prs.sh` (`#!/usr/bin/env bash`, `set -euo pipefail`), iterating each `(issue, branch)` pair with:

```bash
gh pr create --repo <owner>/<repo> --base main --head <user>:<branch> \
  --title "fix(<scope>): <short title> (#<NNNNN>)" --body-file "<plan>/prs/<NNNNN>.md"
```

Pre-flight guards: `git log --oneline -1 main` equals upstream HEAD (refuses dirty main) and `gh auth status` succeeds. Append each PR URL to `push-all-prs.log`. The script is written but NOT run by default — **STOP** and get the user's explicit confirmation before running it.

## Failure branches

Each branch is a **STOP** point; resolve it before the run advances.

- **If `gh auth status` fails** -> stop before writing the submit script; keep per-issue branches local and write nothing outward.
- **If the survey API returns a rate-limit error** -> fall back to cached `raw/page-*.json` and record the cache timestamp in `01-issue-survey.md`; never re-hit the limit blindly.
- **If a sub-agent fails to return commit SHAs** -> stop that batch and re-dispatch only the failed issues; do not mark them fixed.
- **If reference-PR search finds no merged PR** -> skip the candidate with a reason (RL-4); never invent a pattern.
- **If the test run fails** -> the issue is not fixed; keep the commit off the per-issue branch and put the failing output in the PR body draft.

## Red lines

Karpathy 4-section form (Failure modes / Rewrite / Self-check / Out-of-scope); the skill refuses to advance past any violation.

| Rule | Failure mode | Rewrite | Self-check |
|---|---|---|---|
| RL-1 Human-NL-Choice-Only | user hand-fills JSON or types a CLI verb | every input is an `AskUserQuestion` pick or NL; LLM runs the CLI; forbidden: `peaks issue-fix-orchestrator` verbs | did any step require a verb? |
| RL-2 no commit on a security-critical path | fix touches auth, agent loop, router, prompt cache | banned list in `01-issue-survey.md` Section D; forbidden globs below | does the candidate's file list intersect the banned set? |
| RL-4 reference PR required | fix invented with no upstream analogue | 1-2 merged reference PRs in `02-reference-pr-summary.md` with a mimic strategy | is a merged PR# listed and mirrored? |
| RL-5 test before commit | fix lands without a regression test | run the test before commit; add one if absent; paste output in `## Tests` | did the test exit 0 and fail without the fix? |
| RL-6 one commit per issue | fixups / multi-issue commits | 1:1 issue → branch → commit → PR; one commit on upstream HEAD; no amend/reset/squash | `git log <upstream-HEAD>..<branch>` shows exactly 1 commit? |
| RL-7 cross-platform only | platform-locked candidate slips through | replace macOS/Windows-only candidates; log the swap in Section E | does the `os` label hit the platform-only set? |
| RL-8 `main` never polluted | fix commits land on `main` or get pushed | work only on per-issue branches cut from upstream HEAD; reset `main` to upstream HEAD | `main` at upstream HEAD, `git log <upstream-HEAD>..main` empty? |

### RL-2 banned surfaces

Forbidden file paths (survey-banned, doc or code): `tools/mcp_oauth.py`, `agent/auth/*`, `agent/conversation_loop.py`, `agent/tool_guardrails.py`, `agent/error_classifier.py`, `*/prompt_cache*`, `*/token_cache*`. A change that mutates an auth/secret/credential-pool keyring or a retry-loop classifier is refused; do not touch those files.

### RL-3 — AI-modified declaration

**Failure modes.** Commit silently authored by an LLM with no marker; a `Co-Authored-By: <AI name>` trailer sneaks in; future readers cannot tell which commits are AI-modified.

**Rewrite.** Every commit body contains literal lines `Repository: …`, `AI-modified: yes`, `Modifying tool: peaks-loop / peaks-issue-fix-orchestrator`, `Session: <ISO date>`. Forbidden trailers: `Co-Authored-By: Claude`, `Co-Authored-By: Anthropic`, `Co-Authored-By: MiniMax`.

**Self-check.** Does `git show -s <sha> | grep -E 'Repository:|AI-modified:'` return both lines? Is the trailer set empty of AI names?

**Out-of-scope.** Squash merges that preserve only the merged message — the LLM re-applies the body when relocating.

## Hard rules — what this skill MUST NOT do

Every bullet is a hard block; an exception needs an explicit `AskUserQuestion` confirmation from the person.

- **Never push without explicit user confirmation** — the submit script is written, **STOP** before running it; no `--force` / `--force-with-lease` push.
- **Do not edit upstream history** (no interactive rebase, no `git filter-branch`, no commit signing for someone else); **STOP** before any commit that would rewrite it.
- **Do not write to security-critical paths** (OAuth, secrets, agent loop, model router, prompt cache — RL-2).
- **Never change the user identity** in git (no `git config user.name "Claude"`, no `-c user.email=...` override).
- **Never add `Co-Authored-By: <AI>` trailers** — AGENTS.md red rule.
- **Do not hand-author JSON or SKILL.md on the user's behalf** when the user is describing a target.
- **Never create a `loop_release` / `bee_release` / `crystallization_event`** in peaks-loop's own SkillHub.

## Audit (reproducibility)

The 5-line verification block to run after a dogfood session:

```bash
git -C <repo> log --oneline -1 main                                  # must be upstream HEAD
git -C <repo> log --oneline <upstream-HEAD>..main                    # must be empty
git -C <repo> branch --list | grep -c '^  fix/'                      # must equal N
ls <repo>/.peaks/_runtime/<sessionId>/peaks-issue-fix-orchestrator/prs | wc -l   # must equal N
git -C <repo> show -s fix/<branch> | grep -E 'Repository:|AI-modified:'   # every commit must have both
```

If any line is unexpected the run was mutated externally; the PR body files + `00-FINAL-AUDIT.md` are the source of truth.

## First-class outputs

All under `<repo>/.peaks/_runtime/<sessionId>/peaks-issue-fix-orchestrator/`: `01-issue-survey.md` (survey + skip list + replacement table), `02-reference-pr-summary.md`, `03-replacement-candidates.md`, `00-FINAL-AUDIT.md`, `prs/<NNNNN>.md` (one per issue), `push-all-prs.sh` (NOT run by default), `raw/page-{1,2,3}.json` and `raw/ref-pr-<issue>.json`. Plus N local `fix/<NNNNN>-<slug>` branches, each with exactly 1 commit on upstream HEAD.

## Output contract

- Produces: `prs/<NNNNN>.md` per issue, `01-issue-survey.md` and `00-FINAL-AUDIT.md` under `.peaks/_runtime/<sessionId>/peaks-issue-fix-orchestrator/`
- Format: Markdown PR body with required sections Summary, Root cause / Scope, Fix, Tests and Reference; fields `Repository` (string), `Branch` (string), `Issue` (string)
- Validate: check `prs/` holds one file per issue and `00-FINAL-AUDIT.md` names each issue number with its test evidence
