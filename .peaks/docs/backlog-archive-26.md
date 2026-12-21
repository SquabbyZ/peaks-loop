## 22. The 2026-10-26/28 observability session — the measurement layer shipped, the evolution layer did not (2026-10-28)

> One line: a 35-commit branch gave peaks-loop an eye for its own skills and gates, and the eye produced a number that
> **overturned the plan's own headline rule** — but the ratchet it was built to feed still has **0 rows** and still takes
> **LLM-self-claimed** scores.
>
> **What shipped**: `peaks-loop@4.1.23` (branch `docs/self-evolution-observability-loop`, release commit `f2512e62`,
> tag `v4.1.23`, published via OIDC). The gate-1 record is in
> `docs/superpowers/specs/2026-10-26-self-evolution-observability-loop-design.md` §2.4 / §2.4.1; the plan is
> `docs/superpowers/plans/2026-10-26-observability-evidence-and-visibility.md`.
>
> **The measured headline** (re-derived from the raw event stream by a reviewer who did not use the shipped code, and
> again by the **published build** — all three agree to the digit): `nearMissRate 0.1276595744680851` = **12 / 94**,
> of which **11 are "the owning role had not yet attempted its transition"** and **1 is "a check was actively refusing"**;
> coverage says **1 of 3 reason classes observable**, the other two `rate: null`.
>
> **Two corrections to this session's own earlier claims, recorded here because they are the shape this document is about:**
> (1) the plan's first `prereq-skipped` rule **counted a refused-then-satisfied check as a skip** — 49.5% instead of 0%,
> and the corrected rule is what shipped; (2) a CHANGELOG draft **asserted a fix that did not exist** and was caught by
> the re-review. Both are the same defect the campaign exists to kill — **a claim whose evidence was never gathered**.

### 22.1 The compliance rate has a judge but no reader

- **Where**: `src/services/observability/session-metric-rows.ts` (`buildSessionMetricRow` / `writeSessionMetricRow` /
  `readSessionMetricRow`) and `src/services/observability/compliance-judge.ts` (`judgeCompliance`, 194 lines).
- **MEASURED 2026-10-28**: `grep -rn "writeSessionMetricRow\|buildSessionMetricRow" src/ --include=*.ts` returns
  **no caller outside the module itself**; the only callers are
  `tests/unit/services/observability/session-metric-rows.test.ts` and
  `tests/unit/services/observability/session-metric-row-request-types.test.ts`. So the per-session metric row and the
  compliance number are **unreachable in production**.
- **Why left**: the plan scoped Task 9 to the module, and the plan's completion checklist **left that box unticked** and
  says so. Shipping it without a reader would have been a claim without evidence.
- **What it needs**: a slice that calls `writeSessionMetricRow` at session end (or on demand) and a surface that shows
  the compliance rate — the same treatment the near-miss rate already has.
- **DONE 2026-10-28** (rid `2026-10-28-22-1-compliance-reader`): a new `peaks observability session-row` command
  resolves the scoped session, judges each recorded slice against the `peaks-rd` compliance spec, writes the tracked
  row via `writeSessionMetricRow`, and prints both rates. It is the **first production caller** of the module.
  **On demand, not at session end** — the PRD's "no session-end hook exists" means there is nothing to attach to, so
  the row is written when the command is asked for. The command is a **new surface**, not an addition to `report`.
  Unobserved is null + a reason, never 0, for both rates; a **judged** 0 is still reported as 0.
  **The slice also found and fixed a path traversal this change made reachable** — see §23.5. The rate is the
  **unweighted mean** over judged slices (recorded in the code review; the row's shape was out of scope).

### 22.2 Two skills live under `src/skills/` and neither is in the published package

> **RE-MEASURED 2026-10-28 (after the §22 slices shipped).** The first version of this entry named only
> `peaks-mut` and said the `mut/` artifacts have **no producer** on an installed peaks-loop. **The producer is
> there; the RECIPE is not.** And a **second** skill is missing from the package — `peaks-maker`, whose own
> description says it is **always-loaded**. The decision below is therefore bigger than it looked, and the
> framing of "no producer" was wrong.

- **Where**: `src/skills/peaks-mut/SKILL.md` and `src/skills/peaks-maker/SKILL.md` (+ `index.ts`); the artifact
  contract names `mut/mut-report.json` (`MUT_REPORT`) in the feature / bugfix / refactor `rd -> qa-handoff` prereq
  tables (`src/services/artifacts/artifact-prerequisites.ts`); `package.json`'s `files` whitelist contains `skills/**`
  and **not** `src/skills/**`.
- **MEASURED 2026-10-28** (`npm pack --dry-run --ignore-scripts --json`): **2955 files**, of which **0** match
  `peaks-mut` and **0** are under `src/skills/`. All 15 user-visible `skills/` skills and all 9 `skills/bee/` skills
  **are** in the package. `src/skills/` holds **two** entries — `peaks-maker` and `peaks-mut` — and **neither** is
  in the tarball, so the first version of this entry ("`peaks-mut` is the only skill whose `SKILL.md` exists and
  cannot be installed") was **wrong**: there were two.
- **The producer IS available.** `peaks-loop-mut` is a **separate npm package** (version 0.1.77) listed in
  `dependencies`, and the root CLI's `dist/cli/commands/mut-commands.js` imports it — so `peaks mut run` works on
  an installed peaks-loop. What is missing is the **recipe**: the SKILL.md that tells the agent how to run the
  chain (`strat write` → `tact write` → `mut run --input-sig`) that produces `mut/mut-report.json`.
- **AND the installer never looks at `src/skills/` at all.** `scripts/install-skills-bundles.mjs:79` reads
  `join(packageRoot, 'skills')` and enumerates that directory — there is no second source. So the two skills are
  not merely unpackaged: they are **invisible to the installer** by construction.
- **The corrected consequence**:
  - `mut/mut-report.json` is a **hard `rd -> qa-handoff` prerequisite** for feature / bugfix / refactor. An
    installed peaks-loop can produce the file, but nothing installed tells it the chain, and the gate that wants
    the file does not care how it was made.
  - `peaks-maker` — *"the user-facing skill that turns natural-language intent into `peaks skill sediment …` CLI
    calls. **It is always-loaded.**"* — is **not installed** on any npm-installed peaks-loop. The sedimentation
    entry point is missing from every install. That is a wider blast radius than the mut gate, and it was not
    recorded at all.
- **Why left**: this is a **packaging defect, not a contract defect**, and it needs its own slice. It was recorded
  as a finding in the spec's §2.4.1 rather than fixed inside a release that was already published.
- **What it needs**: decide whether these two are **distributed skills** (move them under `skills/`, which is the
  only directory the installer reads — `peaks-maker`'s `index.ts` needs its own answer, since `src/skills/` also
  holds compiled TS) or **internal-only programs** (in which case the `MUT_REPORT` prerequisite is wrong for an
  installed peaks-loop and the contract needs a conditional, and the always-loaded sedimentation entry point needs
  a different home). **The question is now about TWO skills, not one.**
- **DECIDED 2026-10-28 (owner)**: **both become distributed skills** — they move under the repository's root
  `skills/`, the only directory the installer reads. The "internal program" option was considered and rejected, so
  the `MUT_REPORT` prerequisite stays exactly as it is: shipping the skill is what satisfies it. Being worked as
  rid `2026-10-28-skills-distributed-peaks-mut-maker`. The evidence that closes it is `npm pack --dry-run` showing
  both under `skills/` — **not a green unit test**, because the last time this was checked a green suite sat next
  to a package containing neither skill.

### 22.3 There is no guard for scratch files at the `.peaks/_runtime/` root

- **Where**: the repository has `tests/unit/standards/root-scratch-artifact-guard.test.ts` for the **repository root**.
  There is **no equivalent for the runtime root**, `.peaks/_runtime/`.
- **MEASURED 2026-10-28**: six scratch files sat **directly** in `.peaks/_runtime/` (`tmp-smr.log`,
  `tmp-2fail.log`, `tmp-full-unit.log`, `tmp-hm.txt`, `tmp-hs.err`, `tmp-reconcile.ts`) — none of them under a
  `<sessionId>/`. Two of the six were **a TypeScript source file** and a shell redirect.
- **Functional risk: none, and that was checked rather than assumed.** `src/services/session/session-manager.ts:455`
  and `:646` both do `readdirSync(root, { withFileTypes: true })` and filter with `if (e.isDirectory())`, and the second
  additionally matches `^\d{4}-\d{2}-\d{2}-session-[a-f0-9]+$` — so a stray file at the runtime root was **never
  mistaken for a session directory**.
- **Why it still matters**: `.peaks/_runtime/` is the **scope-axis root**; a file at that level belongs to **no**
  session, so no session's cleanup or GC reaches it and it accumulates. The convention was carried by memory alone, and
  the two agents in this session put scratch there **because the controller's dispatch told them to**.
- **What it needs**: a guard that fails when a non-session file appears directly under `.peaks/_runtime/`, with the two
  documented exceptions (`session.json`, `generated-artifacts.json`).
- **DONE 2026-10-28** (rid `2026-10-28-22-3-runtime-root-guard`): `tests/unit/standards/runtime-root-scratch-guard.test.ts`.
  **The two-exception list in the paragraph above was wrong** — the runtime root legitimately holds **six** files
  that code writes during normal use (`.outer-session-cache.json`, `.rebuild-binding.lock`, `classify-audit.jsonl`
  and the two named ones, plus the registry's own entries), so a two-name allowlist would false-positive on an
  ordinary run. The guard instead **reuses the authoritative registry** —
  `src/services/workspace/runtime-layout.ts` (`RUNTIME_SYSTEM_ENTRIES`, `censusRuntimeRoot`), which the doctor check
  already uses — because a second hand-maintained list is the drift the registry's own comments warn about.
  The guard is **file-only** (the root also holds `_audit/`, `callers/`, `change/` directories, which the census
  owns), passes honestly when the runtime root is **absent** (it is gitignored, so CI usually has nothing to
  inspect), and carries an **injection control** proving the arm can go red. The six scratch files measured above
  were **already gone** by the time the slice ran.
- **The underlying cause was a controller instruction, not a missing guard**: the two agents in the §22 session put
  scratch at the runtime root **because the controller's dispatch told them to**. A gate that a dispatch sends agents
  through needs the dispatch to say where scratch goes.

### 22.4 The path census documents a source it does not read

> **CORRECTION 2026-10-28 (the slice that fixed this)**: the census covered **two** of the three sources, not
> one. The gate-evidence declaration was **already** read — `GATE_EVIDENCE_KEYS` is imported from
> `src/services/prd/handoff-types.ts` and each key is added as `gateEvidence.<key>` (`:99-100`). Only the
> **judged-declaration tiers** were missing. The line numbers below had also drifted. The finding was real;
> the count in the first paragraph was not.

- **Where**: `src/services/artifacts/prerequisite-path-census.ts` enumerates the prereq table's `relativePath` and its
  `legacyRelativePath` / `legacyRelativePaths` tiers. The prereq `missing` list has **three** sources, and the census
  covers **two**.
- **MEASURED 2026-10-28**: the three sources are the table loop (`artifact-prerequisites.ts:517,533,541`), the
  judged-declaration refusals (`:588` → `gap.artifact`), and the handoff capsule's gate-evidence declaration (`:574`).
  All four `securityArtifactTiers` paths (`src/services/audit-independent/judged-declaration-check.ts:108-115`) coincide
  with table paths **today**, so nothing is unowned and the census arm is green — **that is why the hole is invisible**.
- **Why left**: this is **future-proofing**; there is no live defect. It was recorded in the fix-round report rather than
  fixed, because the census's contract is "every path that can reach the missing list".
- **What it needs**: the census should read the judged-declaration tiers from their defining module, so a future tier
  under a new directory is both owned **and** policed. Without it, a new tier would be unowned **and** outside the
  census — and the arm would stay green.
- **DONE 2026-10-28** (rid `2026-10-28-22-4-census-judged-tiers`): `allPrerequisitePaths` now takes the tiers from
  their defining module (`securityArtifactTiers`, imported — **not** copied) through an injectable seam, so a tier
  under a new directory is picked up. The default output is **unchanged** — the four tiers coincide with table paths,
  so no existing verdict moves. A test injects `audit/novel-dir/security-<rid>.md` and asserts it appears.

### 22.5 The `gate-never-evaluated` class is weaker than the rule it used to claim

- **Where**: `src/services/observability/near-miss.ts:42-47` (the rule as documented) vs
  `src/services/observability/near-miss-facts.ts` (the live set, built **only** from `category === 'gate'` events).
- **The gap**: a gate that emitted **no** event at all is not in the live set, so it cannot be flagged. The rule catches
  such a gate only when a **sibling** gate event establishes that phase's live set. The **eleven `unattempted`** slices
  are exactly the shape where nothing was emitted at that phase.
- **MEASURED 2026-10-28**: this repository has **zero** `gate` events (every recorded session predates Task 3's
  emitter), so the class is honestly reported as **unobservable** — `rate: null`, `unobservedSliceCount: 94`. The
  coverage mechanism is what keeps it from being an absence read as a result.
- **Why left**: deriving the live set from the `slice-transition` stream would change the metric's semantics, and the
  declared type rides only on gate events. The comment was corrected to say what the code does; the stronger rule is
  deferred with its reason recorded.
- **Why it matters anyway**: once gate events exist, this class's rate would be computed over "slices that produced a
  gate event" — **silently excluding the slices most likely to hide a skipped gate**.

### 22.6 One artifact, two owners, depending on which surface reads it

- **Where**: `rd/security-review-<rid>.md` resolves to `peaks-rd` by path (`owner-skill-map.ts`, the `rd/` row) and to
  `peaks-security-audit` by the `gateEvidence.securityReview` key.
- **MEASURED 2026-10-28**: the sibling case **was** fixed in this branch — `rd/third-party-review-<rid>.md` is
  `peaks-reviewer`'s artifact (`artifact-prerequisites.ts:293`) and is now attributed to `peaks-reviewer` by a longer
  prefix row, which the length-descending lookup resolves automatically. `rd/security-review-<rid>.md` still has two
  producers and was **not** silently resolved.
- **Why left**: fixing it needs a decision about which surface is authoritative, and it was **recorded rather than
  guessed** — the same treatment `rd/third-party-review-` got, minus the part that was unambiguous.
- **DECIDED 2026-10-28 (owner)**: `rd/security-review-<rid>.md` belongs to **`peaks-security-audit`**. The path side
  is what was wrong — the artifact's own description already named the audit skill, and the `gateEvidence` key
  already said so. The fix follows the `rd/third-party-review-` precedent exactly: a longer, more specific prefix
  row that the specificity sort resolves ahead of the generic `rd/` directory claim, and the legacy tier
  `rd/security-review.md` given the same owner so the two-owner problem does not survive in the legacy path. Being
  worked as rid `2026-10-28-own-security-review-by-audit`.

### 22.7 Two commit subjects under-describe their contents

- **MEASURED 2026-10-28** by the final whole-branch review, reading every one of the branch's commits' file sets:
  **30 of 32 match their subject**; two do not. `44c0b9b6` ("the finding says whether the check was refusing or
  unattempted") carries **21 files** across three concerns, including **210 lines of hotspot test infrastructure** under a
  near-miss subject — the residual of the concurrency incident in §22.9; `1005fe00` (`docs(...)`) adds a 39-line
  behavioural test.
- **Why left**: this is **record quality, not content** — the commit bodies explain the content and the code in both is
  correct and reviewed. A 32-commit history rewrite immediately before a publish is a materially bigger risk than the
  defect it fixes, so the decision was **not** to rewrite and to name both commits in the release notes instead.
- **The concurrency incident that produced it**: three agents committed to one working tree with a shared index, and one
  commit swept up **20 files belonging to another task** (recovered with `git reset --soft` and re-made; the bad commit
  `d3a8f7e0` survives as a dangling object). The root cause was a **too-weak guard**, not a missing one: the
  instruction was "check `git diff --cached --name-only`; if it is non-empty, another agent is mid-commit — wait", and
  that is **ambiguous when two agents are both staging** — a non-empty index does not say *whose* files are in it. The
  replacement is `git commit -- <paths>`, which commits only those paths whatever else is staged. **Two agents here wrote
  scratch files into `.peaks/_runtime/` because the controller's dispatch told them to** (§22.3) — a controller
  instruction was the defect.

### 22.8 The evolution half of the programme was never started — the ratchet still takes self-claimed scores

- **Where**: `src/services/evolution/` — `evolution-service.ts`, `evolution-evaluation-schema.ts`,
  `independent-evaluator-runner.ts`, `regression-skeptic-runner.ts`; the CLI `peaks evolution propose / evaluate /
  mark-keep / revert / status`.
- **MEASURED 2026-10-28**: `peaks evolution status --project . --target bee:peaks-rd` → `{"total": 0, "byVerdict":
  {"keep": 0, "revert": 0, "needs-user-decision": 0}}`, and the `evolution_evaluation` table in `.peaks/state.db` has
  **0 rows** (`crystallization_event` 0, `bee_change` 0). **`bee` — a skill — was already a legal evolution target.**
- **The defect this session found and did not fix**: `peaks evolution propose` takes `--before-score` / `--after-score`
  as **0..10 numbers the author asserts**; `before_snapshot_json` / `after_snapshot_json` / `diff_json` /
  `rubric_json` / `red_lines_json` / `source_traces_json` are all still empty by construction; and `after_snapshot`
  currently holds only `{ after_score: <the claimed number> }`.
- **Why left**: **out of scope for this branch by design** — the branch shipped the *measurement* layer, and S3/S4
  (mine → propose → evaluate → measure → keep/revert) was planned as the next stage precisely because its input has to
  be a measured number rather than an asserted one. The measurement layer now exists, so **S3 is unblocked**; S4
  (the ratchet consuming those numbers, with the Darwin constraint gates and the PR-only deployment) is what is left.
- **What it needs**: `before_score` / `after_score` become **projections of a measured metric** rather than author
  claims — the same change this session made to the near-miss rate. The eight constraint gates Hermes uses
  (`benchmarks are GATES, not fitness functions`, holdout, size budget, semantic-drift, PR-only) and the
  `peaks --version`-independent verification of a published build are the shape to copy.

### 22.9 There is no tool-call trace, so "a gate that recorded nothing" can only be inferred

- **Where**: the plan's **S1.7** was **never built**. There is no tool-call-level trace; the gate layer's "no event at
  all" case (see §22.5) can only be detected by reconstructing the live set, never by reading a trace of what was
  attempted.
- **Why it matters now**: the near-miss rate can say "**this gate was live and never evaluated**" only for phases
  where some other gate left an event. A phase where **nothing** was recorded is indistinguishable from a phase that
  never happened.
- **Why left**: it needs a **runtime-adapter** decision — the trace source is the host's tool-call log, and peaks-loop
  is vendor-neutral by rule (`AGENTS.md`: "the adapter layer is the only place vendor-specific translation lives"), so
  the live vendor layer is `src/services/runtime/vendors/`, **not** `src/services/adapter/` (whose
  `claude`/`codex`/`copilot` adapters are **dead code**, zero importers, every method throwing
  `ADAPTER_NOT_IMPLEMENTED`). The near-miss metric does not depend on it today.
- **What it needs**: one slice to decide the trace source per runtime, one to record it, and one to let the live set be
  read from the trace rather than reconstructed. Until then, treat "no gate event at a phase" as **unobserved**, not as
  "no gate was live".

### 22.10 A release-flow fact that will bite the next release (found 2026-10-28, measured)

- **What**: `git push origin vX.Y.Z` was **refused by the pre-push gate** on this branch, correctly:
  > `peaks-gate: origin/main resolves to HEAD (f2512e62), so the changed set is empty by construction. REFUSING to
  > report that as a pass: "nothing to compare" and "compared and clean" are different results, and only one of them is
  > evidence.`

  The gate's default base is `origin/main` (`.husky/gate/changed.mjs:48`), and **main is always pushed before the tag**,
  so the diff is always empty for a tag push. The gate's own failure message names the sanctioned escape, and an
  explicit override gets **no fallback** (`:100-103`) so a typo fails loudly.
- **The fix used**: `PEAKS_GATE_CHANGED_BASE=<the commit main was at before the release>` — `1780ef7c` here — so the gate
  compares **what this release changed** rather than an empty set. **`--no-verify` was not used.**
- **Why it is in this document**: the hook's own comment says "Normally git does not run pre-push when there is nothing
  to push", which is true for a branch push and **false for a tag push**. That gap will stop every future tag push
  until the hook learns the tag case — worth either a hook fix or a line in the release runbook.
- **DONE 2026-10-28** (rid `2026-10-28-22-10-tag-push-base`): the hook **learns the tag case**. `.husky/pre-push`
  reads git's pushed-ref lines from stdin and exports them as `PEAKS_PUSH_REFS`; when **every** pushed ref is a
  `refs/tags/` ref, the changed set is measured against **the previous release tag**
  (`git describe --tags --abbrev=0 <sha>^`). A tag push that cannot name its previous release **refuses loudly**;
  the override still wins with **no fallback**; a branch push is unchanged. The stale comment now states the
  tag-push truth. `PEAKS_GATE_CHANGED_BASE` becomes the **fallback**, not the routine.
- **CORRECTION to the premise above**: "main is always pushed before the tag" is a **release-flow fact**, not a git
  invariant — git does not require it. The accurate statement is that this repository's release flow pushes main
  first, so the branch diff is empty at tag-push time.
- **The slice found a second, sharper problem in the same feature** — a tag name is repository-controlled and git
  reads an argv element starting with `--` as an option, so the base had to be resolved to a **SHA** before it
  reached git's argv. See §23.3.
