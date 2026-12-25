---
name: peaks-final-review
description: Final-review skill for Peaks. Use when a workflow needs to assemble 4-dimension business-review evidence (functional-completeness, problem-resolution, no-new-bugs, existing-functionality-intact) for human acceptance at the end of an autonomous slice. Triggers on "/peaks-final-review", "prepare final review", "4-dim review", or peaks-code end-of-workflow handoff.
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

## Single-scope-axis naming convention

> **Read once at the top of this file; the rest of the skill is written against it.**

The `.peaks/` workspace is partitioned by a **single scope axis** (session-id, at `.peaks/_runtime/<sessionId>/...`) with a nested **sub-agent axis** under `.peaks/_sub_agents/<sessionId>/...`. Use `<sessionId>` placeholders (NEVER bare `<sid>`). The peaks-loop change-id axis was removed in slice `2026-06-29-change-id-root-removal`; reviewable artifacts now live under `.peaks/_runtime/<sessionId>/<role>/...` only. OpenSpec's independent `openspec/changes/<change-id>/` vocabulary (L4) is preserved untouched. CLI mapping: session-id → `peaks session *`; sub-agent → `peaks sub-agent *`. Normative by documentation only — the guard that once asserted (a) zero bare `<sid>`, (b) an axis label on every runtime path, and (c) this callout's presence was deleted in `457b9a87`. Comply by convention.

# Peaks-Loop Final Review

Prepare 4-dim business review evidence for human acceptance. The LLM does the work; the human judges the outcome.

## Service entry point (authoritative)

The single source of truth for the 4-dim review is the service:

```ts
// src/services/final-review/final-review-service.ts
export async function prepareFinalReview(
  rid: string,
  opts: PrepareFinalReviewOptions
): Promise<FinalReviewOutput>;
```

Where `PrepareFinalReviewOptions` is:

```ts
interface PrepareFinalReviewOptions {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly llmRunner: LlmRunner; // imported from src/services/audit/audit-goal-service.js
}
```

The service is the **gate primitive** that closes the 10% human / 90% LLM loop. It reads the approved audit-goal JSON from `.peaks/_runtime/<sessionId>/audit-goal/<rid>.json`, **collects real evidence from disk** (`qa/test-reports`, `qa/test-cases`, `qa/security-findings`, `qa/performance-findings`, `rd/{tech-doc,bug-analysis-<rid>,code-review-<rid>,security-review}.md`, `prd/handoff.md`), inlines it into the 4-dim review prompt under byte bounds, calls an injected `LlmRunner` exactly once, parses the response, and validates that all four required dimensions are present. It throws `IncompleteFinalReviewError` on malformed JSON or missing dimensions — callers MUST treat that as a gate failure (return to human for re-prompting) and never let autonomous work proceed on a partial review.

> **Evidence-backed verdicts (added 2026-09-12).** The service previously sent the model only `successCriteria` and no evidence at all, so it could not honestly grade anything — a real run returned 4/4 `inconclusive`, and a model willing to confabulate could have returned `pass`. Verdicts are now gated **structurally**, not by prompt wording: any `pass` whose supporting sources were all missing/empty is rewritten to `inconclusive` + `confidence: low` (`fail` is never softened), and `allPass` is derived from the gated verdicts so it can only narrow. Every non-`found` evidence source renders an explicit `STATUS: MISSING (<why>)` in the prompt, so the model always knows what it does not know.

> The `LlmRunner` interface is intentionally minimal so this service reuses the same provider injection seam as `audit-goal-service` and the slice LLMArbitrator (`src/services/audit/audit-goal-service.ts:16`). No provider implementation is baked in at this layer.

## Precondition

All of the following MUST be true before invoking this skill:

- **RD complete** — implementation merged and the slice boundary recorded at `.peaks/sc/slice-decomposition/<rid>.json` (or `peaks slice check --rid <rid> --json` returns `pass`).
- **QA complete** — `test-cases` + `test-reports` + `security-findings` + `performance-findings` present under `.peaks/_runtime/<sessionId>/qa/...` and all applicable gates A/A2/A3/A4/B/C/E/F satisfied (per `skills/bee/peaks-qa/references/qa-transition-gates.md`).
- **Security check complete** — slice 025 project-level security test plan executed; no open CRITICAL/HIGH findings.
- **Performance baseline complete** — slice 025 project-level perf baseline recorded; no regression beyond the agreed threshold.
- **Approved audit-goal on disk** — `.peaks/_runtime/<sessionId>/audit-goal/<rid>.json` exists and contains `successCriteria` (the service feeds these into the LLM user prompt verbatim).

If any precondition is missing, **STOP** and route back to the responsible skill. Do not paper over a missing artifact with a hand-written successCriteria — the review must reflect what the human originally approved.

## Invocation

> **Correction (2026-09-12).** An earlier revision of this file claimed `peaks prepare-final-review`
> "does NOT yet exist" and told callers to hand-roll a `prepareFinalReview()` caller instead.
> **That was wrong.** The CLI wrapper exists and is registered —
> `src/cli/commands/final-review-commands.ts` (`W5 Fix M2`), command registered at its line ~130.
> The hand-rolled snippet that used to sit here also had the wrong flag shape (`--rid <rid>`);
> **the rid is positional**. Use the CLI.

```bash
peaks prepare-final-review <rid> --session-id <sid> [--project <path>] [--llm-provider <name>] [--json]
```

- `<rid>` is **positional** (not `--rid`). It resolves to `.peaks/_runtime/<sessionId>/audit-goal/<rid>.json`.
- **`--session-id` is REQUIRED.** It is not inferred from the active binding: the CLI validates it and
  refuses an empty value.
  > **⚠️ 2026-10-12 correction.** This line read *"`--session-id` defaults to the active workspace
  > binding when omitted"* and the usage line above showed it as optional. **Both were false** —
  > omitting it fails with `MISSING_REQUIRED_FLAG` (`final-review-prepare-command.ts:84` returns that
  > code — **not `MISSING_REQUIRED_OPTION`, which is what the handoff §2.14 recorded and what an
  > earlier version of this line repeated**; the wrong identifier had been copied between documents
  > without anyone reading the code. `final-review-commands.ts:51` declares the option as required, so
  > it is not inferred from the binding.) The validator also rejects `..`, `/` and `\` in the value.
  > segment and rejects an empty string). Recorded as a doc-behind-code drift in
  > `.peaks/docs/backlog.md` §7.14; fixed here.
- **`--llm-provider` defaults to `stub`.** `stub` runs no real review — it returns a
  `status: scaffold-only` / `providerBinding: stub` envelope so the route's reachability can be proven
  without spending a model call.
- **A real provider is reachable.** `--llm-provider anthropic` returns `status: review-complete` with
  `providerBinding: anthropic-messages-api`.
  > **⚠️ 2026-10-12 correction.** This block previously asserted the opposite — *"`stub` is the only
  > provider that works today"*, plus a "verified 2026-09-12" measurement of
  > `status: not-applicable` / `serviceWired: false` / `providerBinding: unknown`, concluding there was
  > **no reachable path to a real 4-dim review**. **That is no longer true and was measured false twice
  > on 2026-10-12** (once per slice), on both a `feature` and a `bugfix` rid.
  >
  > What the old note was really describing is a *different* problem, and it is worth keeping: a real
  > review's four dimensions can still come back `inconclusive` — but because of **evidence delivery**,
  > not the provider. The assembler inlines a source **whole or not at all** against a per-file cap, so
  > a thorough artifact (a 42 KB test-case file, a 28 KB PRD handoff) is truncated and the dimension
  > cannot be judged. **Writing more evidence can therefore make a dimension less judgeable.** See
  > `.peaks/_runtime/2026-10-12-session-74bd69/sc/rollout-findings.md` §S-7.
- `--json` is required for machine consumption (peaks-code, peaks-txt, downstream CI).

Calling the service directly (`prepareFinalReview(rid, { projectRoot, sessionId, llmRunner })`) remains
valid for callers that need a custom `LlmRunner` injection seam, but it is no longer the only path.

## Output

A `FinalReviewOutput` (`src/services/final-review/final-review-types.ts:50`):

```ts
interface FinalReviewOutput {
  readonly rid: string;
  readonly generatedAt: string;                   // ISO timestamp
  readonly dimensions: readonly DimensionEvidence[]; // EXACTLY 4
  readonly overallSummary: string;                 // one paragraph
  readonly allPass: boolean;                       // all 4 verdicts === 'pass'
  readonly needsAttention: readonly DimensionKind[]; // dims that are 'fail' or 'inconclusive'
}
```

Each `DimensionEvidence` carries:

- `dimension` — one of the four required `DimensionKind` values
- `verdict` — `pass | fail | inconclusive`
- `summary` — one short paragraph
- `evidence` — list of `EvidenceItem` (`{ kind, description, artifact?, link? }`) with `EvidenceKind` ∈ `test-result | test-coverage | manual-spot-check | pre-post-diff | regression-suite | ac-mapping`
- `confidence` — `high | medium | low`

The service enforces that **all 4 dimensions are present**; a missing dimension throws `IncompleteFinalReviewError` and the call is a gate failure. Treat `allPass === true` + empty `needsAttention` as a clean handoff to the human **only where it is reachable at all**: if the pre/post baseline for dimension 4 cannot be **computed** at all (see dimension 4 below), that dimension is permanently `inconclusive` and `allPass` is structurally `false` on every run — a `false` there means "no comparison was shown to the reviewer", not "the work regressed". The same delivery rule applies to **dimension 1's approved-scope contract** (`prd/handoff.md`): a contract that is absent, empty, unreadable, or too large to reach the reviewer costs that dimension its `pass` (a `scope-contract-gate` marker says so in the summary). Read both as "the reviewer was not given the document this verdict needs", never as "the work regressed". A computed baseline or a present contract is no longer at the mercy of the byte budget: both sources hold a floor in the allocator, so the budget-starved delivery failures left are the ones with no document behind them. One failure is NOT the budget's to fix, and the service says so in as many words: when **every** source on disk that supports a dimension is larger than the per-file cap (`MAX_EVIDENCE_BYTES_PER_FILE`, 10,240 bytes — derived from the total, so raising the total does not raise it), that dimension can never be delivered — not on this run and not on any run. The reviewer gets a `## Evidence delivery reachability (structural)` block naming the source and its size, and the dimension's summary carries a `delivery-reachability` marker with the same arithmetic. Read that `inconclusive` as "no evidence for this dimension can reach the reviewer", never as "the reviewer was unsure". Two cases worth naming: `needsAttention` is populated by the SERVICE too, not only by the verdicts — a delivered baseline whose own `VERDICT: ` line reports `STRUCTURAL DRIFT DETECTED` puts dimension 4 in `needsAttention` and clears `allPass` even when the reviewer passed it, because a detected removal is not "nothing needs attention"; and every dimension named by the reachability block above lands there too (it can never be `pass`), so the field tells you *why* it is red. And anything else — `allPass === false`, a `fail` verdict, or an `inconclusive` verdict — must come back to the LLM loop with a re-prompt (do not ask the human to interpret raw LLM output).

## The 4 dimensions (one-line summary)

Full evidence contract per dimension: `references/4-dimensions.md`.

1. **functional-completeness** — every AC from the approved audit-goal maps to a passing test (`evidence.kind === 'ac-mapping'` + `test-result`), and the approved-scope contract (`prd/handoff.md`) was delivered to the reviewer in full.
2. **problem-resolution** — there is a targeted test for the original problem case (`evidence.kind === 'test-result'` against the original repro).
3. **no-new-bugs** — the regression suite is green AND the LLM surfaces 0 net-new failures (`evidence.kind === 'regression-suite'` + `manual-spot-check`).
4. **existing-functionality-intact** — a pre/post baseline diff (test count, public API surface, key behavior) shows no unintended drift (`evidence.kind === 'pre-post-diff'`).

> **Status of this dimension — updated 2026-09-12 (the `pre-post-diff` producer now ships).**
> The producer exists. `peaks prepare-final-review` runs a read-only git comparison of a base ref
> against the working tree and writes `.peaks/_runtime/<sessionId>/final-review/api-diff.txt`
> — the test-file and non-test `.ts` / `.tsx` source-file lists, the `it(` / `test(` case counts
> before/after, and the added/removed top-level `export` names over changed `.ts` / `.tsx` files —
> and maps that artifact into this dimension's `supports`. The service also attaches it to the
> dimension as an `EvidenceItem` of kind `pre-post-diff` whose `artifact` points at that file.
> The dimension can reach `pass` — when a baseline could actually be computed **and was delivered to the
> reviewer**. Both halves are required. The source holds a floor in the evidence allocation, so a
> budget that runs out no longer drops it; if it ever is dropped the reviewer's prompt says
> `STATUS: COMPUTED ON DISK, NOT DELIVERED`
> instead of claiming a comparison it does not carry, the dimension's `pass` is downgraded to
> `inconclusive`, and no `pre-post-diff` `EvidenceItem` is attached to it. A baseline the reviewer never
> saw is not evidence, exactly as a baseline that was never computed is not — the verdict may not
> outlive the evidence that was actually handed over. Two properties make that judgement structural
> rather than arithmetic: a source is delivered only when the bytes the reviewer received carry its
> conclusion (for this artifact, its opening `VERDICT:` line), and the delivered conclusion is then
> READ — a `STRUCTURAL DRIFT DETECTED` line puts this dimension in `needsAttention` and clears
> `allPass` even when the reviewer answered `pass`, because a detected removal is a question for a
> human, not a clean handoff.
>
> **A baseline that cannot be computed is never invented.** No base ref resolving, a base ref that
> resolves to HEAD itself (an empty range — what a shallow clone's `merge-base` produces on its
> default path), or a project that is not a git work tree, all mean the same thing: no artifact is
> written, the reviewer is told why in the prompt, and a `pass` on this dimension is downgraded to
> `inconclusive` — for EVERY one of those causes, with no exemptions. "This project keeps no
> baseline" is the CAUSE of the missing evidence; it is not a reason to trust the claim the
> evidence was supposed to support, and a permanently-`inconclusive` dimension is the honest
> reading of a comparison that never happened. The base ref comes from `--base <ref>`; the default
> is the merge-base with `origin/HEAD`, then `origin/main`, then `origin/master`, then `HEAD~1`,
> and when none of those resolve the reason says so and names `--base` as the way out.
>
> **What that means for `allPass`.** On a project that is not a git work tree — or where no base ref
> resolves — this dimension is permanently `inconclusive`, so `allPass === true` can never be reached
> there, however complete the other nine evidence sources are. That is the intended reading and not a
> bug to work around: nothing was ever compared, so there is no answer to hand over. Likewise, a
> project whose evidence set outgrows the reviewer's input budget leaves this block OMITTED, and the
> honest envelope then says `inconclusive` rather than asserting a comparison the reviewer was never
> shown.
>
> **Boundary:** the export comparison is a line-anchored regex, not a type checker — it detects a
> removed or renamed export and cannot detect a changed signature. Type-only exports count, both
> spellings (`export type { T }` and `export { type T }`). File-level DELETION is visible, because
> it is read from the file lists rather than inferred from the counts — a module with no
> `export ` line and no `it(` is still reported when it is deleted. And the reverse direction is
> guarded too: a name that appears on both sides of the diff, a `git mv`, and an `it(` ->
> `test.each(` conversion are reported as changes, not as removals. The artifact carries a
> wall-clock timestamp, so two runs over the same base differ on that line and on nothing else.
> And still do **not** "fix" a red dimension by re-mapping `qa/test-reports` into its `supports`:
> that turns the gate green without producing the baseline diff the definition above requires.

## Human's role

The human reviews evidence, **judges business outcomes (NOT code)**. The LLM produces structured evidence. Two internal names appear below, each explained once: `allPass` is the overall answer (true when every check passed, false when at least one did not), and `needsAttention` is the list of items that need a person's decision. The human's job is to:

- check that "everything passed" really matches the outcome you want — not just "the tests are green", and not just "a report file exists somewhere";
- for each item on the attention list, accept it as it stands, change a "passed" to "failed" when the evidence is thin, or send this small piece of work back to be redone with a clearer instruction;
- decide whether this can be released or archived — using "everything passed" plus your own read of the result, not the machine's line alone.

The LLM does NOT decide whether the work is shipped. The LLM only assembles evidence. The human is the final reviewer of business outcomes; the service is the gate that gives them structured evidence to review.

A 90-point evaluation (`peaks evaluate --preset <preset> --input <review.json>`,
run by the LLM) is supporting evidence the human can read alongside the 4-dim
verdicts; it is advisory and never replaces the service's structural verdicts.

## Boundaries

- Do not modify the audit-goal at `.peaks/_runtime/<sessionId>/audit-goal/<rid>.json` — the service reads it as-is. If criteria need to change, route back to `peaks-audit` and re-approve.
- Do not call `prepareFinalReview()` twice for the same `(rid, sessionId)` without first surfacing the prior result to the human. Each call costs one LLM invocation and may diverge.
- Do not substitute the 4-dim review for the QA gate family (A/A2/A3/A4/B/C/E/F). The 4-dim review is a human-acceptance surface, not a regression gate. QA gates must pass first.
- Do not write the review output to git. The LLM output is ephemeral — keep it under `.peaks/_runtime/<sessionId>/final-review/<rid>.json` (gitignored) and reference it from the change-id-scoped handoff at `.peaks/_runtime/<changeId>/handoff/<rid>-<change-id>.md` if downstream review needs it.
- Do not allow autonomous work to proceed on a `IncompleteFinalReviewError` — that is a gate failure, not a recoverable runtime error.

## Compact handoff

When handing off, emit: rid, `allPass`, `needsAttention[]`, output path, source service version (commit hash of `src/services/final-review/final-review-service.ts`), LLM provider used, and one-line summary. Link to the full `FinalReviewOutput` JSON instead of pasting it.

## References

| File | Coverage |
|---|---|
| `references/4-dimensions.md` | Per-dimension evidence contract, verdict semantics, examples. |
| `src/services/final-review/final-review-service.ts` | Authoritative service implementation. |
| `src/services/final-review/final-review-types.ts` | `FinalReviewOutput`, `DimensionEvidence`, verdict/evidence/confidence enums. |
| `src/services/audit/audit-goal-service.ts:16` | Line of evidence that `LlmRunner` is reusable across audit + final-review (service-level integration). |
| `tests/unit/final-review/final-review-service.test.ts` | Service-level unit tests (8 cases: evidence inlining, the no-evidence⇒no-`pass` gate, prompt bounds, plus contract guards). |
| *(retired — no file)* | The Phase-4 plan prose (Task 14) this row used to cite was deleted in `e6e35842`; no file on this tree carries it, and nothing pins it since. |
| `skills/bee/peaks-qa/SKILL.md` | Upstream QA skill — 4-dim review is downstream of all QA gates. |
| `skills/peaks-audit/SKILL.md` | Sibling skill — produces the `audit-goal` JSON that this skill consumes. |

## Output contract

- Produces: `FinalReviewOutput` envelope for the 4-dimension business review
- Format: JSON object with required fields `rid` (string), `generatedAt` (ISO string), `dimensions` (array of 4 DimensionEvidence), `allPass` (boolean), `needsAttention` (array), `overallSummary` (string)
- Validate: `peaks prepare-final-review <rid> --session-id <sid> --json` requires all 4 `dimensions`, per `.peaks/standards/loop-engineering-guidelines.md`
