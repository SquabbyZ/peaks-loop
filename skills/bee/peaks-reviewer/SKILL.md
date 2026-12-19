---
name: peaks-reviewer
visibility: internal
description: Third-party independent code-review skill for Peaks. Use when a workflow needs an out-of-band (non-RD-model) review pass that runs parallel to karpathy-reviewer, to mitigate single-LLM self-dogfood blind spots. Emits a schema-validated ReviewerEnvelope (no free-form LLM JSON). v2.14.0 G4.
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

## Single-scope-axis naming convention

> **Read once at the top of this file; the rest of the skill is written against it.**

The `.peaks/` workspace is partitioned by a **single scope axis** (session-id, at `.peaks/_runtime/<sessionId>/...`) with a nested **sub-agent axis** under `.peaks/_sub_agents/<sessionId>/...`. Use `<sessionId>` placeholders (NEVER bare `<sid>`). The peaks-loop change-id axis was retired in slice `2026-06-29-change-id-root-removal`; reviewable artifacts now live under `.peaks/_runtime/<sessionId>/<role>/...` only. OpenSpec's independent `openspec/changes/<change-id>/` vocabulary (L4) is preserved untouched. CLI mapping: session-id → `peaks session *`; sub-agent → `peaks sub-agent *`. Normative by documentation only — the guard that once asserted (a) zero bare `<sid>`, (b) an axis label on every runtime path, and (c) this callout's presence was retired in `457b9a87`. Comply by convention.

## peaks-context auto-build (v3.0)

The peaks-reviewer workflow automatically runs `peaks context build --audience peaks-reviewer` before the LLM is invoked. No manual setup needed.

# Peaks-Loop Third-Party Reviewer (v2.14.0 G4)

`peaks-reviewer` is a **parallel** reviewer to `karpathy-reviewer`. It is intentionally **not** a replacement: karpathy-reviewer keeps enforcing the 4 guidelines; peaks-reviewer adds an out-of-band perspective from a different model family to mitigate single-LLM self-dogfood blind spots.

## Why a separate reviewer (R6 from the PRD)

In v2.13.x, two real cases slipped through 49/49 unit-test-pass + tsc-clean + single-LLM dogfood:
- v2.13.1: aggregateVerdict cross-source dedup BLOCKER
- v2.13.2: parseSecurity/Perf v2.12.0 markdown envelope parse failure

`peaks-reviewer` does NOT promise to eliminate such cases (A4.5 prohibits the claim). It is a structural mitigation that adds a second opinion with a guaranteed-distinct model family.

## Hard contract — modelFamily distinctness (BLOCKING)

The peaks-reviewer modelFamily MUST differ from the karpathy-reviewer modelFamily. Configuration enforces this:
- `~/.peaks/config.json` `reviewer.providers[]` lists at least 2 distinct providers
- `reviewer.requireDistinctModelFamily: true` (default)
- The CLI/agent stamps `modelFamily` from the actual `modelId` we called — the LLM cannot self-report a different family

If the distinctness check fails, the CI gate fails. See `references/reviewer-schema.md` for the envelope shape and `references/reviewer-prompt.md` for the prompt the provider receives.

## CLI surface

```
peaks reviewer config --provider <name:model> --provider <name:model> [options]
peaks reviewer run --rid <rid> [--write] [--session-id <id>] [--json]
peaks reviewer status [--json]
```

`config` writes the `reviewer` section to `~/.peaks/config.json` — the LLM
runs it on the user's behalf; nobody hand-authors JSON. It refuses a section
with fewer than two dispatchable providers (`ollama` / `anthropic` / `openai`).

When every configured provider fails, fall back to the skip envelope — `passed: false`,
`gateAction: 'warn'`, with the failure named in `reason` — and hand the verdict back; never
convert a failed reviewer into a pass.

`run --write` produces `rd/third-party-review-<rid>.json` (the validated envelope)
and the human-readable `rd/third-party-review-<rid>.md` under
`.peaks/_runtime/<sessionId>/rd/`. It writes **nothing** on a skip and
reports why: a skip is `passed: false` + `gateAction: 'warn'`, never a pass.

**Check what the run would actually see.** Since 4.5.0 the run path assembles the
slice context itself — the RD request, the PRD handoff, the changed files and the
working-tree diff, capped inside the prompt window, with absent sources recorded in
the envelope's `reason`. Read `contextMeta` before trusting a verdict: if every
source was absent, the envelope is grounded in nothing. The rid must be the
in-flight request — a stale rid reviewed instead is the same failure.

`status` reports one of three states — `no-section`, `insufficient-providers`
(naming the count and the >=2 requirement), or `configured` — and carries the
fix command in `nextActions`.

## Deterministic review units (required files, rule templates, verification)

Before asking a provider to review a multi-file or cross-module change, follow
`references/deterministic-review.md`:

- Build the manifest first: changed files, direct callers/callees, relevant tests
  and config/schema files; list exclusions and reasons (`rd/reviewer-manifest-<rid>.json`).
  The LLM runs `peaks reviewer units --project . --rid <rid> --write --json` for
  the deterministic manifest (reviewable files, excluded paths, bounded units
  and templates); it never calls a model and an empty tree is not a reviewed pass.
- Split it into cohesive review units (at most 8 files and 400 changed lines);
  dispatch one independent reviewer per unit, then gate the merge and dedupe by
  root cause. Keep karpathy-reviewer and the 5-way fan-out intact.
- Apply the file-feature rule template; every finding carries verified
  `path:line`, symbol, severity and a concrete failure scenario; run a reflection
  pass and drop stale or already-covered items with a reason.
- Report reviewed, excluded, uncertain and skipped items separately. Precision-
  first never becomes a silent recall drop; tests, existing reviewers and the
  person's acceptance remain the recall backstop.

## Checkpoints

- **AskUserQuestion — provider choice.** Before `peaks reviewer config`, ask the person which two providers to use; the LLM runs the command on their behalf.
- **STOP — distinctness.** Stop if fewer than two distinct model families are available; report `status: insufficient-providers` and do not hand-author the config.
- **STOP — skip envelope.** Stop if a run produced no envelope; report the skip as `passed: false`, never retell it as a pass.

## Configuration (`~/.peaks/config.json`)

```jsonc
{
  "reviewer": {
    "providers": [
      { "name": "ollama",    "model": "llama3.2:8b", "endpoint": "http://localhost:11434" },
      { "name": "anthropic", "model": "claude-haiku-4-5" },
      { "name": "openai",    "model": "gpt-4o-mini" }
    ],
    "selection": "round-robin",
    "rdProviderName": null,
    "requireDistinctModelFamily": true,
    "fallbackOnError": "skip",
    "schemaPath": "schemas/reviewer-envelope.schema.json"
  }
}
```

Missing section: reviewer is skipped. The skip envelope records
`passed: false` + `gateAction: 'warn'` plus `skipped: no-reviewer-config` in
`reason` — it is never reported as a pass. Per A4.1, the CLI flag
`--reviewer-model` is no longer accepted; configuration goes through
`peaks reviewer config`.

**Read the file before diagnosing it.** `~/.peaks/config.json` usually exists
and lacks the `reviewer` section — that is `status: no-section`, not "the file
does not exist". Report which of the three states `peaks reviewer status`
returned, the provider count against the >=2 requirement, and the env vars the
provider would read (its Anthropic provider reads `ANTHROPIC_API_KEY` only, not
`ANTHROPIC_AUTH_TOKEN`).

## Hard prohibitions — do not

- DO NOT modify karpathy-reviewer (NG4). peaks-reviewer is a parallel addition.
- DO NOT claim the config file is missing without reading it; a missing section and a missing file are different diagnoses.
- DO NOT introduce new heavy dependencies (no langchain / openai-sdk). Use `fetch` + manual schema validation.
- DO NOT silently prompt users for API keys. Missing env vars surface as `providerUnavailable` and the `fallbackOnError` policy decides skip vs throw.
- DO NOT change the schema for the 5 existing envelope parsers (v2.13.3 territory). The ReviewerEnvelope schema is additive.

## Sub-agent dispatch (when launched by peaks-code swarm)

When this skill runs as a sub-agent dispatched by peaks-code, the sub-agent receives the parent session id and change-id via envelope. It MUST write its output to `.peaks/_runtime/<sessionId>/rd/third-party-review-<rid>.json` + `.md` and return a compact JSON envelope.

## L2 surface reference (post rid-l2-extended)

For slices that touch the L2 surface, run these only after the slice is authorized — **gate** each one:
- `peaks worktree {spawn,renew,list,gc,lease-status,release}` — lease lifecycle (Part 1-2)
- `peaks sub-agent dispatch --isolation worktree|container` — auto-spawns a lease (Part 2.C + Part 8 contract)
- `peaks container {spawn,release}` — L4 container runtime (Part 12, docker)
- `peaks lease-metrics [--rate] [--all-sessions]` — per-kind counts + leak rate (Part 4-5)
- `peaks lease-stats` — project-wide summary (Part 6)
- `peaks cron {init,list,run}` + `peaks cron-scheduler start` — periodic lease gc (Part 14-15)
- `peaks audit red-lines --project .` — 119 catalog red-lines / 86+ cli-backed enforcers / 0 prose-only (Part 13)

Verify the surface (no need to re-derive):
1. `peaks audit red-lines --project .` reports `proseOnly: 0` for any shipped L2 surface.
2. `peaks lease-metrics --rate` after a clean run reports `estimatedLeaked: 0`.
3. `peaks worktree list` returns 0 active leases after a clean run.

Shared loop-engineering rules: `.peaks/standards/loop-engineering-guidelines.md`.

## Output contract

- Produces: `.peaks/_runtime/<sessionId>/rd/third-party-review-<rid>.json` ReviewerEnvelope and its human-readable `rd/third-party-review-<rid>.md`
- Format: JSON ReviewerEnvelope with required fields `passed` (boolean), `gateAction` (string), `reason` (string), `verdict` (string) and `contextMeta` (object)
- Validate: check `peaks reviewer run --rid <rid> --write --json` writes both files, and a missing envelope is reported as `passed: false`
