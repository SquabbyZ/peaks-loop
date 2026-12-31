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

# Peaks-Loop Final Review

Prepare 4-dim business review evidence for human acceptance. The LLM assembles the evidence; the human judges the outcome.

## Service entry point (authoritative)

The single source of truth is `src/services/final-review/final-review-service.ts`:

```ts
export async function prepareFinalReview(
  rid: string,
  opts: PrepareFinalReviewOptions
): Promise<FinalReviewOutput>;
```

`PrepareFinalReviewOptions` is `{ projectRoot: string; sessionId: string; llmRunner: LlmRunner }` (`LlmRunner` imported from `src/services/audit/audit-goal-service.ts:16`, the same provider-injection seam as `audit-goal-service`; no provider is baked in).

The service reads the approved audit-goal JSON from `.peaks/_runtime/<sessionId>/audit-goal/<rid>.json`, **collects real evidence from disk** (`qa/test-reports`, `qa/test-cases`, `qa/security-findings`, `qa/performance-findings`, `rd/{tech-doc,bug-analysis-<rid>,code-review-<rid>,security-review}.md`, `prd/handoff.md`), inlines it under byte bounds, calls the injected `LlmRunner` exactly once, parses the response and validates that all four dimensions are present. Malformed JSON or a missing dimension throws `IncompleteFinalReviewError` — a gate failure, never a partial review. Verdicts are gated structurally, not by prompt wording: a `pass` whose supporting sources are all missing/empty is rewritten to `inconclusive` + `confidence: low` (`fail` is never softened), `allPass` is derived from the gated verdicts, and every non-`found` source renders `STATUS: MISSING (<why>)` so the model knows what it does not know.

## Precondition

All of these MUST hold before invoking the skill:

- **RD complete** — implementation merged and the slice boundary recorded at `.peaks/sc/slice-decomposition/<rid>.json`, or `peaks slice check --rid <rid> --json` returns `pass`.
- **QA complete** — `test-cases`, `test-reports`, `security-findings` and `performance-findings` under `.peaks/_runtime/<sessionId>/qa/...`, with every applicable gate satisfied (`skills/bee/peaks-qa/references/qa-transition-gates.md`).
- **Security and performance** — no open CRITICAL/HIGH findings and no regression beyond the agreed threshold.
- **Approved audit-goal on disk** — `.peaks/_runtime/<sessionId>/audit-goal/<rid>.json` exists and carries `successCriteria`.

If any precondition is missing, **STOP** and route back to the responsible skill. Do not hand-write a `successCriteria` to paper over a missing artifact — the review must reflect what the human originally approved.

## Invocation

```bash
peaks prepare-final-review <rid> --session-id <sid> [--project <path>] [--llm-provider <name>] [--json]
```

- `<rid>` is **positional** (not `--rid`); it resolves to `.peaks/_runtime/<sessionId>/audit-goal/<rid>.json`.
- `--session-id` is **REQUIRED** (`src/cli/commands/final-review-commands.ts` declares it required; omitting it fails with `MISSING_REQUIRED_FLAG`). The validator rejects `..`, `/`, `\` and an empty string.
- `--llm-provider` defaults to `stub`: a `status: scaffold-only` / `providerBinding: stub` envelope that spends no model call. A real provider is reachable — `--llm-provider anthropic` returns `status: review-complete` / `providerBinding: anthropic-messages-api`.
- `--json` is required for machine consumption (peaks-code, peaks-txt, downstream CI).
- Evidence delivery is whole-or-not-at-all against `MAX_EVIDENCE_BYTES_PER_FILE` (10,240 bytes, derived from the total): a thorough 42 KB test-case file is truncated and its dimension cannot be judged. When **every** source supporting a dimension exceeds the cap, the prompt carries a `## Evidence delivery reachability (structural)` block naming the source and size, and that dimension is permanently `inconclusive`.

Calling `prepareFinalReview(rid, { projectRoot, sessionId, llmRunner })` directly remains valid for a custom `LlmRunner`.

## Output

A `FinalReviewOutput` (`src/services/final-review/final-review-types.ts:50`):

```ts
interface FinalReviewOutput {
  readonly rid: string;
  readonly generatedAt: string;                      // ISO timestamp
  readonly dimensions: readonly DimensionEvidence[]; // EXACTLY 4
  readonly overallSummary: string;                   // one paragraph
  readonly allPass: boolean;                         // all 4 verdicts === 'pass'
  readonly needsAttention: readonly DimensionKind[]; // dims that are 'fail' or 'inconclusive'
}
```

Each `DimensionEvidence` carries `dimension`, `verdict` (`pass | fail | inconclusive`), `summary`, `evidence` (list of `EvidenceItem` `{ kind, description, artifact?, link? }` with `kind` ∈ `test-result | test-coverage | manual-spot-check | pre-post-diff | regression-suite | ac-mapping`) and `confidence` (`high | medium | low`).

All 4 dimensions are enforced; a missing one throws `IncompleteFinalReviewError` and the call is a gate failure. Treat `allPass === true` + empty `needsAttention` as a clean handoff only where reachable: a baseline that cannot be computed, or a scope contract (`prd/handoff.md`) that is absent, empty, unreadable or too large, makes that dimension permanently `inconclusive` and `allPass` structurally `false` — read it as "the reviewer was not given the document this verdict needs", never as "the work regressed" (a `scope-contract-gate` or `delivery-reachability` marker says so). `needsAttention` is populated by the SERVICE too: a delivered baseline whose `VERDICT: ` line reports `STRUCTURAL DRIFT DETECTED` lands there and clears `allPass` even when the reviewer answered `pass`. Anything else — `allPass === false`, a `fail`, or an `inconclusive` — returns to the LLM loop for a re-prompt; do not ask the human to interpret raw LLM output.

## The 4 dimensions (one-line summary)

Full evidence contract per dimension: `references/4-dimensions.md`.

1. **functional-completeness** — every AC from the approved audit-goal maps to a passing test (`ac-mapping` + `test-result`), and the approved-scope contract (`prd/handoff.md`) was delivered to the reviewer in full.
2. **problem-resolution** — a targeted `test-result` covers the original problem case.
3. **no-new-bugs** — the regression suite is green AND the LLM surfaces 0 net-new failures (`regression-suite` + `manual-spot-check`).
4. **existing-functionality-intact** — a pre/post baseline diff (test count, public API surface, key behavior) shows no unintended drift (`pre-post-diff`).

Dimension 4's producer ships: `peaks prepare-final-review` runs a read-only git comparison of a base ref against the working tree and writes `.peaks/_runtime/<sessionId>/final-review/api-diff.txt` — test-file and non-test `.ts`/`.tsx` lists, `it(`/`test(` counts before/after, added/removed top-level `export` names — and attaches it as a `pre-post-diff` `EvidenceItem`. Both halves are required: computed **and** delivered; a dropped baseline is downgraded to `inconclusive` and no `pre-post-diff` item is attached. A baseline that cannot be computed is never invented: no base ref, a base ref resolving to HEAD (a shallow clone's empty range), or a non-git tree leaves no artifact, says why in the prompt and downgrades `pass` to `inconclusive`, with no exemptions. `--base <ref>` overrides the default chain: merge-base with `origin/HEAD`, then `origin/main`, then `origin/master`, then `HEAD~1`. On a project where no base resolves, `allPass === true` can never be reached — intended, not a bug. Boundary: the export comparison is a line-anchored regex (detects a removed/renamed export or deleted file, not a changed signature). Do **not** "fix" a red dimension by re-mapping `qa/test-reports` into its `supports`.

## Failure branches

- **If `IncompleteFinalReviewError` is thrown** -> **STOP**: a gate failure, not a recoverable error; return to the human/re-prompt loop and never let autonomous work proceed.
- **If a precondition is missing** -> **STOP** and route back to the responsible skill.
- **If a dimension is `fail` or `inconclusive`** -> otherwise re-prompt the LLM with the gap; never hand the human raw LLM output (a failing `pass` gate is yours to fix).
- **If every supporting source exceeds the per-file cap** -> the evidence cannot be delivered on any run; report the reachability block as a missing-input gap, not a pass.

## Hard rules (never)

Each bullet is a hard block; an exception needs the human's explicit confirmation (`AskUserQuestion`).

- **Never** modify the audit-goal at `.peaks/_runtime/<sessionId>/audit-goal/<rid>.json` — the service reads it as-is; a criteria change routes back to `peaks-audit` for re-approval.
- **Never** call `prepareFinalReview()` twice for the same `(rid, sessionId)` without surfacing the prior result to the human.
- **Never** substitute the 4-dim review for the QA gate family; QA gates must pass first.
- **Never** write the review output to git or commit runtime evidence — keep it under `.peaks/_runtime/<sessionId>/final-review/<rid>.json` (gitignored); **STOP** before any commit.
- **Never** let autonomous work proceed on `IncompleteFinalReviewError`.

## Boundaries

- The LLM does NOT decide whether the work is shipped. It only assembles evidence.
- A 90-point evaluation (`peaks evaluate --preset <preset> --input <review.json>`, run by the LLM) is advisory supporting evidence and never replaces the service's structural verdicts.
- The human reviews evidence and **judges business outcomes (NOT code)**. Two internal names, each explained once: `allPass` is the overall answer (true when every check passed), and `needsAttention` is the list of items that need a person's decision. For each attention item the human accepts it, flips a "passed" to "failed" when evidence is thin, or sends the work back with a clearer instruction; release/archive is the human's call.

## Compact handoff

Emit: rid, `allPass`, `needsAttention[]`, output path, source service version (commit hash of `src/services/final-review/final-review-service.ts`), LLM provider used, and a one-line summary. Link the full `FinalReviewOutput` JSON instead of pasting it.

## References

| File | Coverage |
|---|---|
| `references/4-dimensions.md` | Per-dimension evidence contract, verdict semantics, examples. |
| `src/services/final-review/final-review-service.ts` | Authoritative service implementation. |
| `src/services/final-review/final-review-types.ts` | `FinalReviewOutput`, `DimensionEvidence`, verdict/evidence/confidence enums. |
| `tests/unit/final-review/final-review-service.test.ts` | Service-level unit tests (evidence inlining, the no-evidence⇒no-`pass` gate, prompt bounds). |
| `skills/bee/peaks-qa/SKILL.md` | Upstream QA skill — 4-dim review is downstream of all QA gates. |
| `skills/peaks-audit/SKILL.md` | Sibling skill — produces the `audit-goal` JSON this skill consumes. |

## Output contract

- Produces: `FinalReviewOutput` envelope for the 4-dimension business review
- Format: JSON object with required fields `rid` (string), `generatedAt` (ISO string), `dimensions` (array of 4 DimensionEvidence), `allPass` (boolean), `needsAttention` (array), `overallSummary` (string)
- Validate: `peaks prepare-final-review <rid> --session-id <sid> --json` requires all 4 `dimensions`, per `.peaks/standards/loop-engineering-guidelines.md`
