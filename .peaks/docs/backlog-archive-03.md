## 2. Real defects, verified — one now fixed, the rest not

> **§2.11 is FIXED** (2026-09-24, rid `rid-muf2sasw`) and its entry records what shipped. Everything else
> in this section is still open. The section keeps its name for the rest of the items; read §2.11's entry,
> not this heading, for its state.
>
> **Citations re-verified 2026-09-24.** `cf21d188` reformatted 1129 files, so the line numbers
> this section quotes were invalidated by a commit that changed no semantics. Re-checked against
> the current tree, item by item — the **substances all still hold**; several citations had rotted.
> Paths were written loosely here (bare filenames), which is why some do not resolve verbatim.
>
> | Item | Cited                               | Actual now                                    | Substance                                                                |
> | ---- | ----------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------ |
> | 2.1  | `dispatch-commands.ts:196` / `:199` | **`:262-264`** / **`:266`**                   | **live** — the `--from-dag` branch still returns before `validateRole`   |
> | 2.1  | `sub-agent-dispatcher.ts:169`       | `:169` — `src/services/dispatch/`             | **live, exact**                                                          |
> | 2.2  | `reviewer-dispatch-policy`          | `src/services/rd/reviewer-dispatch-policy.ts` | **live, exact** — re-measured: 13 exports, exactly **11** with zero refs |
> | 2.3  | `skill-command.ts:57`               | **`:71-78`**                                  | **live, and sharper** — see below                                        |
> | 2.5  | `index.ts:100`                      | `:100`                                        | **live, exact**                                                          |
> | 2.4  | `src/services/release/`             | `release-state.ts:85-100`                     | **half falsified → narrowed**; see below                                 |
> | 2.6  | `vitest-concurrency-guard.test.ts`  | 95 lines                                      | file exists; §2.9's size for it was wrong                                |
>
> **Not re-verified**: 2.7, 2.8. Said plainly rather than left implied.
>
> **2.4 lost its second half.** It claimed `rollbackRelease` and siblings skip `isValidStageTransition`;
> they do not (`:160`, `:135`). The defect is the **reader** only, which makes it a contained fix rather
> than a release-safety hole. Details inline at 2.4.
>
> **2.3 is understated as written.** It says `auto-fire` "has no `action` equivalent". The actual
> code (`code-runtime-commands.ts:80`) is `kind === 'none' ? 'ok' : 'soft-warn'` — so `auto-fire`
> is **reported as `soft-warn`**, an actively wrong label, not a missing one. `skill-command.ts:78`
> publishes `action: trigger.kind` verbatim and so is correct. That matters because `auto-fire`
> (≥ 0.80) is the tier that mandates compaction, while the probe a reader trusts says everything is
> merely soft — a silent under-report the peaks-code skill itself acknowledges in prose.

### 2.1 `--from-dag` validates no role (found 2026-09-24; **FIXED 2026-10-19 — rid `rid-from-dag-role-validation`**)

- **Where**: `src/cli/commands/dispatch-commands.ts:262-264` — the `--from-dag` branch calls
  `runDispatchFromDag` and returns — **before** `validateRole` at `:266`, which is still its only call
  site repo-wide (defined at `sub-agent-shared.ts:185`, re-exported `sub-agent-commands.ts:34`). The
  path's only check remains `supportsRole: (role) => role.length > 0`
  (`src/services/dispatch/sub-agent-dispatcher.ts:169`). _Cited as `:196`/`:199` before 2026-09-24;
  those lines rotted in the reformat — see the §2 preamble._
- **Consequence**: the deprecated-reviewer policy F2 wired into the warm path is bypassed entirely by `--from-dag`.
  Same validator, one of two paths missing it.

**FIXED 2026-10-19 (rid `rid-from-dag-role-validation`).** `runDispatchFromDag` now calls the warm
path's `validateRole(role)` as its first statement and, on a non-null reason, emits `INVALID_ROLE`
through `emitDagFailure` BEFORE the DAG file is opened. Measured: `''`, `'a b'`, `'a\tb'`, a 257-char
string, and `'a\u0000b'` were `ok` exit 0 on the DAG path before (the empty string was
`IDE_NOT_SUPPORTED`) and are `INVALID_ROLE` exit 1 after; `'rd'` still dispatches; an invalid role plus
a nonexistent DAG path reports `INVALID_ROLE`, not `INVALID_DAG`/ENOENT. The injection control (stub
`validateRole` to null) reds 6 of the 8 arms. The warm path and `validateRole` are unchanged.

### 2.2 `reviewer-dispatch-policy` — 11 of 13 exports still unreferenced (found 2026-09-24; **CLOSED 2026-10-19 — re-measured, 3 dead type aliases removed, the 5→3 table pinned**)

- **Measured**: 13/13 exports had zero references across `src/`+`packages/`+`scripts/` (865 files scanned). F2 wired
  one call path; **11 remain unreferenced**, and **the 5→3 decision-table half is pinned by nothing** (the predicate
  half is covered by `reviewer-dispatch-policy.test.ts`, 6 cases, added `7191140f`).

**CLOSED 2026-10-19 (rid `rid-reviewer-policy-exports`).** Re-measured with `grep -rnw` across
`src/`+`packages/`+`scripts/`+`skills/`+`tests/`: the backlog's 11/13 was stale. Three type aliases
(`RdReviewRequestType`, `RdFanoutReviewer`, `RdFanoutRequestType`) had zero importers and no package
re-export, so they are now module-internal (13 exports → 10; declaration emit checked). The
decision-table half is pinned by `reviewer-dispatch-policy-decision-table.test.ts` (6 cases):
`RD_FANOUT_REQUEST_TYPES` is exactly the subset of `RD_REVIEW_REQUEST_TYPES` that
`isFanoutTriggerType` accepts; `reviewerListFor(fanout)` equals `RD_FANOUT_REVIEWERS` minus
`RD_DEPRECATED_REVIEWERS`; `karpathySlotIndex` indexes 2 and is -1 for config/docs/chore; the legacy
5-way order minus the two deprecated slots equals `RD_FANOUT_REVIEWERS`. Mutation controls (fanout-swap
3F/3P; deprecated-add 3F/3P) red the target arms. No dispatch behavior changed.

### 2.3 Two vocabularies over one threshold table (**CLOSED 2026-10-19 — the difference is intentional and test-pinned**)

- **Measured**: `peaks skill presence` (`core/skill-command.ts:57`) and `peaks code context-now`
  (`code-runtime-commands.ts`) **both** call `evaluateCompactTrigger` + `resolveAutoCompactProfile`, but publish
  **different vocabularies**: the former emits `trigger.kind` verbatim (`none|soft-warn|auto-fire|pre-compact|
red-line`), the latter maps to `action` (`ok|soft-warn|auto-compact-now|red-line`). `auto-fire` has no `action`
  equivalent. H4 aligned the two on behaviour but **did not unify the vocabularies**.

**CLOSED 2026-10-19 — the gap is documented as intentional and pinned by a test.** The mapping
`src/cli/commands/code-context-now-mapping.ts:11-22` states that `auto-fire` maps to `soft-warn` in
both modes because that tier belongs to `peaks skill presence`, the every-turn probe; reporting it as
`auto-compact-now` would change every non-24h session's output, which H4 forbids. The reconciliation
suite pins the whole mapping: every `CompactTrigger` kind maps to exactly one `action` identically in
both modes (`tests/unit/cli/commands/code-context-now-mode-reconciliation.test.ts:265-280`), and the
divergence arm proves the two probes differ **only** inside the auto-fire band
(`:240-256`). The vocabularies are two views of one table by design, not two tables.

### 2.4 `readReleaseState` trusts an unvalidated `currentStage` (found 2026-09-24; **FIXED 2026-10-19 — rid `rid-release-stage-validation`**)

- **Where**: `src/services/release/release-state.ts:85-100` — `readReleaseState` casts
  (`JSON.parse(raw) as Partial<ReleaseState>`, `:90`) and returns `parsed.active` verbatim (`:94`). It
  checks only `parsed.version !== 1`. The validator that would catch this **exists** —
  `isReleaseStage(value): value is ReleaseStage` at `:52` — and `readReleaseState` never calls it.
- **Consequence**: a state file with an unknown or retired stage (e.g. the dropped `hotfixed`) is read as-is.
  H2 hardened `isValidStageTransition` itself (`(VALID_TRANSITIONS[from] ?? [])`, `:49`) but not this reader.
- **CORRECTED 2026-09-24 — the second half of this item was wrong, and the correction narrows it.**
  It read "`rollbackRelease` and siblings do not pass through `isValidStageTransition`". They **do**:
  `rollbackRelease` calls it at `:160`, and the transition path calls it at `:135`. So the hole is
  **only the reader**, not the transitions.
  - **The real impact is therefore smaller than it looked**: an unknown stage is accepted on read and then
    surfaces in output/typing (a state file claiming a stage the table no longer has), but every
    _transition out of it_ is already refused — `VALID_TRANSITIONS[from] ?? []` yields `[]`, so
    `isValidStageTransition` returns `false`. It is a **display/typing lie, not a transition-safety hole.**
  - That matters for prioritisation: §2.4 is a small, contained fix (validate on read, e.g. via
    `isReleaseStage`, and decide what to do with a stage that fails), not a release-safety defect.

**FIXED 2026-10-19 (rid `rid-release-stage-validation`).** `readReleaseState` now fails closed to
`EMPTY_RELEASE_STATE` when `active` or ANY `history` record carries a stage `isReleaseStage` rejects
(`hasValidStage`), matching the reader's existing behavior for malformed JSON and a wrong version.
Measured: `hotfixed` / `bogus-stage` on active or in history → `EMPTY_RELEASE_STATE`; a legal stage
reads unchanged; a mixed valid-active/invalid-history file fails closed. Mutation controls (both
guards removed: 4/5 arms red; history guard only: 1/8) prove the arms discriminate. Untouched:
`isValidStageTransition`, `VALID_TRANSITIONS`, `transitionRelease`, `rollbackRelease` (byte-identical).
**New findings, measured and not fixed:** `transitionRelease`'s refusal message indexes
`VALID_TRANSITIONS[from]` and throws `TypeError: Cannot read properties of undefined (reading 'join')`
when `from` is unknown — in-repo unreachable (all three call sites pass `readReleaseState` output), but
reachable by a direct import with a hand-built state; `hotfixRelease` silently drops an unknown prior
record; `stageHistory[].stage` is not validated. The first is filed separately in §16.

### 2.5 `metadataKey` check is unreachable for object input (found 2026-09-24; **CLOSED 2026-10-19 — the branch stays and is now covered**)

- **Where**: `src/services/memory/project-memory-service/store/atomic-write.ts`
- **Measured**: `containsSensitiveConfigValue` **recurses into values**, so `{…body:{token:'x'}}` returns `true`;
  the branch is only unreachable for **string** input. `assertSafeMemory` is a **public export** (`index.ts:100`),
  so deleting the branch **would** weaken detection. Zero test coverage.
- **Corrected in-session**: the tech-doc's mechanism description was wrong and is now right; the branch itself stays.

**CLOSED 2026-10-19 (rid `rid-memory-sensitive-value-tests`).** The branch stays. The slice adds
`tests/unit/services/memory/memory-metadata-sensitive-value.test.ts` (9 arms) covering the three inputs
through the PUBLIC exports: a nested sensitive object → `containsSensitiveConfigValue` true and
`assertSafeMemory` refuses with the metadata-key check; a plain string → false (the non-object branch);
a clean object → false/accepted. Extras cover two-level nesting, a sensitive key behind an array,
null/scalar inputs, and `matchedTerm === null`. Red-side evidence was reproduced on a copy (no-recurse
predicate: 5 failed / 4 passed; branch deleted: 2 failed / 7 passed) after the safety classifier
refused the first in-place attempt. Coverage: `atomic-write.ts` 100 % statements / branches / lines;
the recursion at `config-validation.ts:143-154` is covered. **Production diff is empty.**

### 2.6 A guard whose two dimensions have no assertions (found 2026-09-25; **CLOSED 2026-10-19 — both dimensions now evaluate the policy module**)

- **Where**: `tests/unit/vitest-concurrency-guard.test.ts`
- **Measured**: the file's own header claims four dimensions; "cap within a sane bound" and "env override honored"
  have **zero assertions**. The negative arm was added in-session (it now catches the comment-out form), but those
  two dimensions are still empty.

**CLOSED 2026-10-19 (rid `rid-concurrency-guard-dimensions`).** The two dimensions now evaluate
`vitest.workers.ts` itself: a `behavior` arm asserts `DEFAULT_MAX_WORKERS` is an integer in [1,8] and that
`maxWorkers` equals it with no override; an `integration` arm re-evaluates the module under a positive
integer, a decimal (floored), `0`, `-2`, `abc`, `''`, and unset, asserting the documented answer each
time. The probes are derived from the resolved default (`default+1`, `+1.9`) so none can equal it; a
stubbed-but-ignored env, or rounding instead of flooring, reds. Three mutation controls on copies
(ignore-env, `default=12`, round-not-floor) red exactly their target arm; the other nine stay green.
Production is unchanged.

### 2.7 Two bounded blind spots, deliberately not widened

- `const maxWorkers = 1` still passes `vitest-concurrency-guard` — the added assertion targets the ACTIVE line, not
  the value.
- The upstream tag sanitiser `sed 's/[-+].*//'` still passes `publish-tag-strict` — the operand assertion is bounded.
- Both recorded; neither widened, because widening needs a reason and a red case.

### 2.8 Residual reach gaps in the citation guard

- `docs/nonexistent.md:42:43` (`path:line:col`) is **silent** — now in the `LINE_SUFFIX` comment and pinned by m4.
- Ranges `path.ts:14-17` remain **invisible**; the single corpus instance (`coding-style.md:39`) names a file that
  **exists**, so it is a live citation behind the blind spot.
- Backticked bare filenames (no `tests/` prefix, no slash) remain invisible; closing it is a resolution-contract
  change, not a candidate widening.
- **The guard admits a citation by EXCLUSION as well as by resolution** (found by QA in `rid-30cc31f7`'s
  cycle 2, 2026-09-25). `repo-citation-integrity.test.ts:1267` accepts a path that either `existsSync`es
  **or** `isGitIgnored`s. A cited `.peaks/_runtime/**` artifact therefore passes because **git never tracks
  it**, not because it resolves — prune the artifact and the citation dangles green. The distinction matters
  because "ignored" is a property of the git configuration, not of the file: a citation into a gitignored
  tree is unverifiable by this guard by construction, so a claim resting on one is only as durable as the
  gitignore rule that hides it. The `rid-30cc31f7` provenance happened to survive on a second, tracked leg
  (`backlog.md` §2.13), which is what made the gap visible rather than harmful there — a citation whose
  _only_ leg is gitignored would have none. Note this is a scope statement, not a proposed widening: the
  guard's own header argues the ignored-leg was deliberate, and closing it would mean deciding what a
  citation into a gitignored tree is even supposed to assert.

### 2.9 Coverage of the guard audit itself

- **Measured**: of the corrected **46 stations**, only **22** have had mutation runs.
- Guards in `scripts/**` / CI jobs / `packages/*/tests/**` **were never enumerated** — all five enumeration
  strategies keyed on `tests/**/*.test.ts`.
- The concurrency guard file is **95 lines** — corrected 2026-09-24; it is not 1292, and no larger
  file of that name exists. `tests/unit/vitest-concurrency-guard.test.ts` is the only match
  (95 lines / 4975 bytes). The 1292 in this bullet is the **citation** guard's number, carried over
  from §3. See §3 for the real cap — which is not 800 either.

### 2.10 The D5 no-touch-stockcode waiver is INERT on every checkout but one (found 2026-09-24; **FIXED 2026-09-25 — rid `rid-6f1df581`, repo-relative; residuals below still open**)

- **Where**: `.peaks/lint/baseline.json` — **tracked in git**. 192 violations, **53 distinct files**,
  22 distinct `ruleId`s. _(An earlier revision of this line read "29 distinct paths, 22 ruleIds
  (`max-lines` 5, `max-lines-per-function` 17)". The 29 never reproduced on any reading — current and
  `HEAD` both measure 53, and the five revisions are all 53 or 851. It was introduced by `1daa42e4`,
  the commit whose stated purpose was fixing falsified claims. The parenthesised pair are **entry**
  counts, not ruleIds; that 22 coincides with the distinct count is a coincidence. See the Outcome
  block.)_
- **Measured**: every `file` key is an **absolute** path rooted at
  `C:\Users\smallMark\Desktop\peaks-loop\`. `matchBaseline` (`src/services/lint/eslint-runner.ts:256`)
  compares `ruleId` + `file` + `line` by **exact string equality**, `finding.filePath` is ESLint's own
  absolute path (`:409-419`), and `loadBaseline` (`:220`) never normalizes. So on this checkout
  (`D:\peaks-loop`) nothing can ever match.
- **Measured, not inferred**: `peaks lint check --json` on the current tree returns
  **`baselineWaived: 0`**, and its `redLine` hot spots name `C:\Users\smallMark\Desktop\…` paths that do
  not exist here. This is not partial degradation — the waiver is null.
- **Why it stays invisible**: `peaks lint check` is **diff-scoped** (`inDiff`, `:453`), so an untouched
  file never surfaces anything. It bites the moment you edit a file that IS in the baseline — its
  pre-existing violations stop being waived and present as **new** findings. That is precisely the
  false-regression shape
  `.peaks/memory/comparing-counts-across-rounds-guarantees-a-false-regression-report.md` warns about.
- **Also stale**: `generatedAt: 2026-08-07`, `toolVersion: peaks-loop-4.0.16+` (current is 4.0.54).
- **Side effect**: a personal absolute path is committed to the repository.
- **Not fixed, and the fix is a decision**: regenerating is `peaks lint baseline`, but that re-roots the
  file at whichever machine ran it — the **format**, not just the contents, is the portability bug.
  Either normalize to repo-relative keys in `matchBaseline` (source change → RD), or untrack the file
  and keep it per-machine (policy change → you).

#### Outcome (rid-6f1df581, 2026-09-25) — FIXED, repo-relative

The user chose the normalize direction. **The waiver now waives, demonstrated through the command's own
path**: with a whitespace-only edit at an in-baseline line, the pre-fix logic reports `findings 0,
waived 0` and the shipped logic reports `findings 0, waived 1`. A clean tree reports `0 / 0` either way,
which is why a green run proves nothing here.

- **There was a SECOND, upstream cause, and this entry named only the first.** `inDiff` (`:453`)
  compared ESLint's **absolute** `filePath` against git diff's **relative** path with `!==` — dead on
  every machine — and it runs **before** the waiver at `:459`. So under `diffOnly: true` (this
  command's default) **nothing ever reached `matchBaseline`** at all. Reverting only the diff-gate call
  site on the real tree restores `waived 0` with the same edit. Both comparands are now normalized at
  the gate; `matchBaseline` was not papered over downstream.
- **Four things changed, not one**: the reader (`matchBaseline` / `loadBaseline`), the diff gate
  (`inDiff`), the generator (`writeBaselineJson`, now emitting relative keys with
  `toolVersion: peaks-loop-${CLI_VERSION}`), and the committed data.
- **The data was re-rooted IN PLACE, not regenerated, and the reason is measured.**
  `peaks lint baseline` writes `2881 = full scan MINUS what the existing baseline covers` — all 7
  reader-waived tuples are absent, `2881 + 7 = 2888` — so it is **not a snapshot**. Regenerating would
  have traded 192 reviewed waivers for 2881 unreviewed ones (53 files → 692). Fidelity of the
  transform was checked as a multiset: `ruleId|file|line|severity|message` identical before and after,
  0 added, 0 dropped. The `192 vs 185` gap is 6 tuple-collision groups contributing 7 extra entries —
  genuinely distinct violations that share a line.
- **A false comment in the same file, fixed**: `lint-commands.ts:8` called the baseline "project-level,
  gitignored by default". It is neither — `git ls-files` matches it and `git check-ignore` reports it is
  **not** ignored.
- **A residual defect, reported not closed**: the file's `generatedAt: 2026-08-07` and `toolVersion:
peaks-loop-4.0.16+` are byte-identical to `HEAD`, while its **keys** were rewritten 2026-09-25 by
  4.0.54. Nothing in the repository said so — the only explanation lived in a gitignored handoff, which
  is the same class as the comment above. `.peaks/lint/README.md` now carries the provenance.
- **Residual risk, named**: the mutation arm that guards the **baseline-side** normalization has exactly
  **one** killer fixture (`file: 'src\\foo.ts'`). On the real tree that mutant is a no-op — the baseline
  is already relative — so it is **not independently guarded** by the suite. Treat it as guarded by one
  case, not by the battery.
- **Not closed, and left as open items**: **CLOSED 2026-10-19 (rid `rid-lint-baseline-idempotent`)** —
  `peaks lint baseline --baseline-file` now passes the named file into `runEslint`, so the read
  subtracts the same file the write targets; a scratch baseline with one tuple went from
  `findings 1 / written 1` to `0 / 0`, and the absent-flag default is unchanged. **31 line-0 parsing
  errors can never be diff-scoped.** And `smallMark` remains in dozens of `.peaks/memory` prose files,
  left as history.
- **A caveat for anyone reading a future full-scan number**: `.peaks/` is **not** in ESLint's
  `ignorePatterns`, so agent-harness `.ts` files are linted (0 findings when measured here). Pre-fix
  full scans measured 2887 / 2890 / 2888 depending on which runner file was in place — a spread that is
  the runner's own findings, not an unreproduced number. Clean + fixed is **2888 = 2881 + 7**.

### 2.11 `pnpm test:unit` skips the build its own suite requires (found 2026-09-24) — **FIXED 2026-09-24 (rid `rid-muf2sasw`)**

- **Measured, on a fresh setup** (`node_modules` installed 02:36; `dist/` never built), on a host booted
  ten minutes earlier — so neither uptime nor load is in play:
  - `pnpm test:unit` → **166 of 312 files FAILED**, `Tests 13 failed | 1573 passed`. Dominant error:
    `Cannot find package 'peaks-loop-shared/result' imported from src/cli/cli-helpers.ts`.
  - `pnpm build` (exit 0) → `pnpm test:unit` again → **312 passed, 3476 passed / 3 skipped / 0 failed,
    210.85 s.** Identical source. The only difference is a built `dist/`.
- **Mechanism**: `package.json#scripts.pretest` exists and runs
  `sync-version.mjs && pnpm --filter peaks-loop-shared build && check-build-integrity.mjs`. That hook fires
  for **`test`** — not for **`test:unit`**, whose npm/pnpm pre-hook would have to be named `pretest:unit`,
  and no such script exists. So the one command everyone runs (and the one the handoff quotes as the
  full-suite record) is exactly the one that skips the build.
- **Why it matters — this is a SECOND, deterministic cause of a red full suite.** The handoff's
  "a red full-suite run here is NOT evidence of a regression" section names the host (uptime) as the cause
  and tells the reader to check wall clock first. This failure is the opposite: reproducible, fast (105 s),
  and deterministic — while wearing the same signal, a red test. An agent reaching for the uptime
  explanation here would be exactly as wrong as the three misattributions §6 records.
- **It is also the class the handoff declared closed.** That section states the principled fix: a test
  should **state its prerequisite** when the prerequisite is absent. Here the prerequisite (a built
  workspace) is absent and 166 files report it as a red test instead. The handoff found **one** surviving
  instance by reading source; this one is 166 files and was found by running the command the doc recommends.
- **FIXED 2026-09-24** (rid `rid-muf2sasw`). The decision the paragraph above called for was made by the
  user — a vitest `globalSetup` that **builds what is missing** and **refuses on what is stale** — and the
  tradeoff turned out smaller than the framing implied: `pnpm -r --filter "./packages/*" run build` costs
  **2170 ms** against a 177–210 s `test:unit`, ~1.1 %. Not a real tradeoff; the framing had assumed it was.
- **The defect was larger than this item recorded: `pretest` was broken TWICE.** Besides building 1 of the
  4 required packages, its `check-build-integrity.mjs` step **requires all four already built**, so on a
  clean checkout it failed outright. Measured, one unit file, three states: no `dist/` → fail (does not
  even collect); **`peaks-loop-shared` built only — i.e. exactly what `pretest` did — still fails**; all
  four built → passes. The error it produces blames the wrong thing:
  `Failed to resolve entry for package "peaks-loop-internal-runtime" … may have incorrect main/module/exports`.
  It is not configuration; it is an absent artifact.
- **What shipped**: `tests/_global-setup/packages-build.ts` (the `globalSetup`, wired into `vitest.config.ts`
  and `vitest.config.integration.ts`), `scripts/packages-build-prerequisite.mjs` (verdict + lock + build +
  refusal), `scripts/write-package-dist-stamps.mjs`; `pretest` now builds 4 of 4.
- **Staleness is content-derived, and on this axis that is forced, not preferred.** It reuses the existing
  `computeSourceDigest` — **no mtime comparison anywhere**, because `sync-version.mjs` rewrites
  `peaks-loop-shared/src/version.ts` on every `pretest`, so an mtime rule would report that package stale
  on every run. Stamps live in `packages/.dist-stamps.json`: **measured with `npm pack`**, a stamp placed
  inside a package's `dist/` **ships** (the three curated packages declare `files:["dist/**"]`), and
  `peaks-loop-internal-runtime` has no `files` field at all (70 files in its tarball, its whole `src/`).
- **The first implementation was WRONG, and independent QA caught it — recorded here because it is this
  document's own shape.** The guard digested `src/` only and never checked the **emit** was complete.
  `sync-version.mjs` **unlinks** `packages/peaks-loop-shared/dist/version.js` on every run, and `predev`
  runs it with **no following build**. So `pnpm dev` → guard reports **`fresh ×4`** → the next `test:unit`
  fails with `Cannot find package 'peaks-loop-shared/version' imported from src/cli/program.ts` — **a
  missing artifact read as a module-resolution error**, the exact shape this item exists to remove.
  Reproduced by the orchestrator on the real repo with the repo's own script, then fixed by adding an
  `emitIsComplete` conjunct (the rule `check-build-integrity.mjs` already encodes). The incomplete case is
  bucketed **`stale`, not `missing`**: QA's proposed alternative was measured, on the same input, to
  silently _rebuild_ — which would also swallow a package whose content had moved on.
- **Reproduce**: on an unbuilt tree, `pnpm test:unit`; then `pnpm build`; then `pnpm test:unit`. For the
  false-fresh: `node scripts/sync-version.mjs` then `node -e "import('./scripts/packages-build-prerequisite.mjs')\
.then(m=>console.log(m.evaluatePackages(process.cwd())))"` — it must report `stale`, not `fresh`.
- **Behaviour change worth a CHANGELOG line**: on a tree whose `dist/` predates the stamp step, the first
  test run **refuses once** and names the packages plus `pnpm build`. Deliberate: unstamped is reported
  stale rather than guessed fresh.
- **Related and confirmed clean — do not re-open**: `pretest` also runs `sync-version.mjs`, and S5a's fix
  (§6.2) holds. `git status` is unchanged after a full `pnpm build` **and** after a full `pnpm test:unit`:
  neither dirties a tracked file. Verified twice, in that order.

### 2.12 The emit check walks only the **top level** of `src/` — 19 of 37 sources it could not see (found 2026-09-24, **fixed 2026-09-25**)

- **Where**: `scripts/check-build-integrity.mjs` (the gate) **and** the emit conjunct of
  `scripts/packages-build-prerequisite.mjs` (the §2.11 guard). Both `readdirSync`ed the top level of each
  package's `src/`; **neither recursed**. Measured: of **37** `src/*.ts` across the four packages,
  **18 are top-level and 19 are nested** — 2 of 4 packages have nested `src/` (`internal-runtime` 9,
  `mut` 10) — so **51 % of the surface was invisible to the check**.
- **The honest statement of the defect.** It was **not** "19 sources have no emit" — that count is
  **0**, because `tsc` emits recursively and the digest walk is recursive too (a nested _source_ edit
  does produce `stale`). It was: **the check could not see 19 nested sources**, so a nested emit could
  vanish with both guards green. Both readings were live in the session that found it; only the second
  is true.
- **Pre-existing, and proven rather than assumed.** The top-level `readdirSync(srcDir)` was already there
  when the walk was added in **`bef907a4` (2026-07-30)**, and `git log -S listFiles` showed it was never
  recursive. This was **not** a regression of §2.11 and must not be attributed to that slice.
- **Measured consequence.** Delete the nested emit
  `packages/peaks-loop-mut/dist/services/mut/report-loader.js` → the §2.11 guard reported **`fresh`**,
  and the gate printed **`build-integrity: OK`** (exit 0). Two green gates over a tree missing an
  artifact.
- **It outranked §2.13 — for the reason §2.11 itself exists.** A nested emit **is imported**, so this was
  the §2.11 shape one directory down: a missing artifact that surfaces as a module-resolution error.
  §2.13's root-`dist/` axis is the weaker case.
- **It was not fixed in place, deliberately.** §2.11's guard states its scope as the gate's own top-level
  rule, and changing the walk touches the gate that every build consumer shares. **A recursive walk was
  the fix**; it went to its own slice — see the Outcome block.
- **And the doc defect that hid it**: the §2.11 module header called its check "complete" without ever
  sizing what it excludes. It glossed "complete" as the gate's top-level rule at `:73-75` and _does_
  record the nested case at `:102-109` — so it **bounded** the claim rather than falsifying it — but the
  isolated sentence at `:58-60` was false as written, and **51 %** is the number it should have carried.

#### Outcome (rid-5b6d975f, 2026-09-25) — FIXED, both sides recurse

Both walks now recurse on **relative paths**, in the gate and in `emitIsComplete`, and the guard got a
new throw-on-unreadable `listFiles` so it stays fail-closed. Reproduced on the real tree: with the nested
emit deleted, the **pre-fix** gate exited 0 while the guard said `fresh ×4`; the **shipped** gate exits 1
naming `missing dist/services/mut/report-loader.js (source: src/services/mut/report-loader.ts)` and the
guard says `stale: ['peaks-loop-mut']`. A test file (`packages-build-nested-emit.test.ts`) pins the
control + deletion pair.

**The risk that had to be answered first, and how.** `scripts/check-build-integrity.mjs` is shared by
every build consumer, so a recursive walk _widens_ what it can refuse — a legal tree could start failing.
Measured independently, applying **both** gate rules and `emitIsComplete` in **both** directions over
every `packages/*/src|dist`: **zero divergence**, gate errors 0 vs 0, **recursive-only refusals 0**,
`emitIsComplete` true ×4. The recursive source set equals tsc's input set (all four tsconfigs include
`src/**/*`). QA tried to falsify this and **failed**: its four synthetic arms that _do_ newly refuse each
need a config this repository does not have (no exclude reaches inside `src/`, `declaration: true`, no
`allowJs`, and `copy-templates` writes the **root** `dist`). **The scope of the widening is
configuration, not tree.**

**It also removed a false refusal.** The pre-fix gate rejected a legal nested _file-style_ sub-export as a
"phantom export". A widening that both finds more and refuses less is the shape to aim for; the pre-fix
behaviour was wrong in both directions at once.

**The one-sided revert is a trap, and the two halves are not symmetric.** Leaving only the `dist` side
top-level makes the gate print `OK` while the guard reads `stale` and the global setup refuses the
**entire** run. Leaving only the **`src`** side top-level is the **silent** half: the real tree reads
`fresh ×4`, the suite starts, and only the new test catches it (2 failed). A partial revert of this change
is worse than no change.

**`hasBuild` is the next blind spot, measured here and NOT fixed.** A legal **nested-only** package — one
whose top-level `src/` holds nothing — passes the gate, while `ensurePackagesBuilt` refuses it with _"no
dist/ at all"_ **although the build succeeded and the nested emit is on disk**: a false refusal no rebuild
clears. No live instance today (top-level `dist` js = 8 / 1 / 5 / 4), pre-existing, and **not** covered by
§2.14's "do not re-sweep" — that bullet is about `hasBuild`'s `.js` **filter**, not its walk's **reach**.
Recorded as §2.16.

**And one close from QA that the first repair did not cover**: no test executed or imported the gate, so
reverting the gate's walk alone left **60/60 green** — the rule **unasserted in the file that enforces
it**. QA also showed "hard to test" did not stand (a run-time copy of the gate into a temp root makes the
copy's own location the fixture root, and it ran 9 such arms with no production change). Armed in the
slice's repair 1, and the gate's own header — which still described the top-level reach — corrected with
it.

### 2.13 A second prerequisite on the **root** `dist/` axis — two unit files, one of them misleading (found 2026-09-24; **FIXED 2026-10-19 — rid `rid-root-dist-prereq`, the cheap arm**)

- **Where**: the repo-root `dist/`, **not** `packages/*/dist`. `src/` is tested as TS through the vitest
  alias, but the root `dist/cli/index.js` is spawned by exactly one unit file
  (`tests/unit/cli/_statusline-rpc-helper.mjs` → `../../../dist/cli/program.js`).
- **Measured 2026-09-24** with the root `dist/` moved aside — the state **before** the 2026-10-19 fix (see
  the FIXED block below): **`Test Files 2 failed (2)`**,
  `Tests 1 failed | 2 passed (3)`.
  - `tests/unit/cli/statusline-cli-integration.test.ts` — **loud and directed**; it throws
    `Run "pnpm build" in the repo root before running this test`.
  - `tests/unit/cli/verify-codegraph-tarball.test.ts:87` — **`AssertionError: expected 1 to be +0`
    with no remediation text at all.** That is the _misleading_ shape, not the loud one.
- **Deliberately NOT covered by the §2.11 fix, and the reason is cost.** Covering it means an implicit
  root `tsc` on every test run — full `pnpm build` at **≈9–14 s** (see the next bullet), against the
  2170 ms the package axis costs. The earlier justification for leaving it out — "exactly **one** file
  fails, and it fails loudly, so it is not this defect's shape" — was **falsified**: it is two files, and
  the second one _is_ the misleading shape. The scope call survives; the reason given for it did not.
- **A number four measurements disagreed about — recorded because it is this document's own disease.**
  Three agents measured the same command and got **8.89 s → 11 153 ms → 13 731 / 14 178 ms → 9277 /
  8909 / 8946 ms**. Three quiet runs at ≈8.9 s reproduce the _first_ figure, and no `tsbuildinfo` exists
  (and `clean-dist` wipes `dist/`), so all four measurements did the same work: this is **host variance
  of ~60 %, not error**. Two consequences. Quote a **range (≈9–14 s, load-dependent)**, never a single
  figure — and note that the intermediate "≈11–14 s" range was itself wrong, because it _excluded_ a
  value that reproduces 3 times out of 3. A single measurement of a host-sensitive command is not a
  fact about the command.
- **Open, two ways out**: accept the ~9–14 s, or give `verify-codegraph-tarball.test.ts` a stated
  prerequisite so its failure is directed rather than a bare `-0 +1` assertion diff. The second is
  cheaper and matches the pattern the handoff already ruled correct.

**FIXED 2026-10-19 (rid `rid-root-dist-prereq`) — the cheap arm.** `verify-codegraph-tarball.test.ts`
now calls `assertBuiltPath(projectRoot, 'dist/services/codegraph')` from
`tests/unit/_setup/root-dist-prerequisite.ts` before its AC1 arm, so a missing root build reads as
`Prerequisite missing: … Run "pnpm build" in the repo root before running this test.` instead of
`expected 1 to be +0`. Measured with the root `dist/` renamed aside: before — `Test Files 2 failed (2)`,
`Tests 1 failed | 2 passed (3)` with the bare assertion; after — the same two files fail with directed
messages, `Tests 1 failed | 4 passed (5)`, and `dist/` restores with no `dist.__moved*` residue.
**The ≈9–14 s cost call survives:** no implicit root build was added. Residuals: the helper's message is
a second copy of the statusline sentence; an empty-but-present `dist/services/codegraph` is not caught;
the reproduction renamed the real tree once.

### 2.14 Three more places the build guard returns green without establishing anything (rescued 2026-09-25)

- **Where**: `scripts/packages-build-prerequisite.mjs` (the §2.11 guard) and
  `scripts/write-package-dist-stamps.mjs` (its writer-side twin).
- **Source of record**: `rd/rid-muf2sasw-repair-5-handoff.md` §4 — a **gitignored** artifact from
  session `2026-09-24-session-b714c7`. Rescued 2026-09-25 because its home does not survive the
  session; **not re-measured**, so every claim below is that report's.
- **The three**, examined by that repair and deliberately left:

1. **`listPackageRoots`'s per-package drop criterion.** A package whose `src/` is empty — or
   unreadable, via the same `catch { return false }` — is dropped from the guard entirely: never
   `missing`, never `stale`, never vouched for either. **No live instance**: two existing cases pin
   the walk against git's index and against the `node_modules` links, and both agree on the real
   tree. The filter is now **load-bearing in the other direction** — without it a package with an
   empty `src/` would be `missing` forever (tsc emits nothing for it), so F1's post-build assertion
   would refuse a tree that `REBUILD_COMMAND` can never repair. The drop is what makes the assertion
   assertable; it is named here because it is the same "an entry can disappear from the guard
   silently" shape.
2. **`emitIsComplete` composed with `computeSourceDigest`.** `emitIsComplete` over an **absent**
   `src/` is `false` (its `catch` covers both `readdirSync`s), but over an **empty** `src/` dir it is
   `true` (`.every()` on no files) — and the digest of nothing is a constant that
   `writePackageDistStamps` would happily record, leaving a package reading `fresh` over a `dist/`
   built from deleted sources. Gated by the same empty-`src/` filter as (1), so no exported entry
   point reaches it. The same "two safe-looking helpers compose into a vouch" shape, **one predicate
   away from reachable**.
3. **`scripts/write-package-dist-stamps.mjs`'s `0 package(s) recorded` exit-0 path.** With
   `packages/` present but holding no src-bearing package it writes `{"packages":{}}`, prints
   `0 package(s) recorded` and exits 0 — the writer's version of F2b. (An _absent_ `packages/` fails
   loudly with ENOENT on the stamp path, so only the empty-but-present case is quiet.) Its output
   makes every real package `stale` in the guard, i.e. the safe direction, and the guard now refuses
   the empty case outright — so this is **reported, not fixed**; the repair belongs to whoever next
   owns that script.

- **Examined in the same sweep and judged fine — do not re-sweep**: `hasBuild`'s `.js` filter (a
  stray `.js` in `dist/` reads as "built"; the digest + emit pair then refuses rather than vouches);
  the globalSetup reading only `result.built` (sound _only because the module throws_ — the invariant
  is "returned ⇒ established"); and the battery-level lesson that a test pinning a collaborator's
  effect can stand in for the module's own contract and read as an arm that does not exist.
- **Not fixed, deliberately**: repair 5's scope was F1 / F2a / F2b, and no executable line near these
  three was changed.

### 2.15 Four `low` findings on the same guard — F3+F4 fixed, F5 closed, F6 dispositioned (rescued 2026-09-25)

**STATUS 2026-09-25, later the same day.** F3 and F4 were taken as job `pkg-build-guard-lows` slice 1
(rid `rid-30cc31f7`). Both are **fixed**, and a third defect the slice uncovered is fixed with them.
F5 and F6 were then taken as slice 2 of the same job: F5 is **closed**, and F6 is **closed as a claim**
— F6.4 accepted on the boundary, F6.5 **DOCUMENTABLE** (its premise was first measured false against the
wrong pnpm and holds at this repository's own — see repair 1 below), F6.6 closed by narrowing the text
rather than the defect. The paragraph below is the entry as rescued; the outcome blocks after it record
what changed.

- **Where**: `scripts/packages-build-prerequisite.mjs` (lock + stamp semantics).
- **Source of record**: `qa/security-rid-muf2sasw.md` — also a **gitignored** artifact. Rescued here
  2026-09-25; the numbers are that report's, **not re-measured**.
- **Disposition — decided 2026-09-25: these are work items, not accepted.** The decision was the
  user's, as the previous session left it; the answer is "queue them". They remain `low`, and each
  carries the reachability analysis that explains why — but "no reachable path on this host" is a
  measurement about _this host_, not a verdict that the shape is fine. Fixing any of them touches
  `scripts/`, so each is an RD slice, not an orchestrator edit.

#### Outcome (rid-30cc31f7)

- **F4 — closed.** The lock file now carries its holder's token, written by the same
  `O_CREAT|O_EXCL` create that makes the file, and `releaseLock(lock, token)` unlinks **only** a lock
  whose content is its own token. The `:182` killed-process property survives: a stale lock is still
  broken by a later run. Falsified by mutation, not by assertion — two independently written harnesses
  (RD's and QA's) killed 5/5 and 5/5, including QA's `q4` (token threading dropped) which the RD's
  harness did not contain, and `r4a` (a falsy token treated as ours).
- **F3 — closed, and its reachability corrected while closing it.** The review framed reachability
  around _another local user_ planting a lock and showed that on this host one cannot; but the guard's
  **own** process is a lock source, and a run killed between its `open` and its `finally` leaves one.
  That path needs no second user and no permissive platform. The `LOCK_WAIT_MS` / `LOCK_STALE_MS`
  ordering is kept, with the reason now written where the constant is.
- **D1 — a third defect, found by QA cycle 1 and fixed here with the user's explicit approval.**
  `unlinkSync` failing `EPERM` on a **directory** at the lock path was swallowed, and the `continue`
  then fired **before** the deadline check and before the `sleep` — a tight infinite loop. QA measured
  it spinning at 15 s; the orchestrator then found a **live instance on this host**, an empty
  directory at `%TEMP%/peaks-packages-build-a946aeb543aca482.lock` (not this repository's lock path).
  The check now precedes the stale break and the `continue` is gone. The A/B is the point: moving the
  check alone terminates but burns **~969 ms CPU** in the 1000 ms window; removing the `continue` as
  well gives **1025 ms wall / 0 ms CPU**. Pre-existing at `HEAD`, not a repair-0 regression.
- **The `LOCK_WAIT_MS` rider is done, and the number it carried was wrong twice over.** The retired
  sentence quoted "2.94 s … ~20x". Repair 1 first corrected the classification (2.94 s is **below** the
  8.89–14.2 s spread, not a member of it), then found the deeper error: those five values are
  **`pnpm build`** runs — the whole `package.json#scripts.build` chain, which _includes_ the packages
  build as one step — while the command this lock actually guards, `PACKAGES_BUILD_COMMAND`, measures
  **2.94 s** on a warm tree. QA then proved the classification harder than the RD had, by noticing each
  log line carries `build-integrity:OK=true`, a `scripts.build`/`pretest` step and not a step of the
  guarded command (`pretest` = 3.12 s). So the range is an **upper proxy** and the quoted margins are
  the conservative ones (6.7× fastest / 4.2× slowest; ~20× against the guarded command itself).
- **Two claims the repair wrote, and then had to make true.** Repair 1's handoff _said_ it had narrowed
  the window claim to "cannot be unlinked"; QA read the text and the narrowing was **not there** — two
  sentences still said every pass either acquires, refuses, or sleeps, which is false for the
  `statSync`-failure pass. Repair 2 scoped both and **named the exception beside the claim**. That
  sentence was previously an assertion; it is now a consequence.
- **Residual, disclosed and not fixed**: the `statSync`-failure `continue` still precedes both bounds
  and the sleep. QA could not route it on this host — a dangling symlink's create **succeeds through
  the link**, an absent target parent gives `ENOENT`, and a symlink loop gives `ELOOP`, each a directed
  refusal. The POSIX route is **reasoned, not measured**. This entry owns that routing. Closing it
  would need a refusal for a lock of unknown age, which is a design change, not a repair.
- **A limitation that must not be over-read**: the shipped `unbroke` case reddens the **pre-fix**
  route (unbounded spin) but stays **green** under the half-fix (bound moved, `continue` kept) — a
  bounded-but-busy spin. The test falsifies the defect, not every partial fix; the header ledger says
  so, and the CPU figure is pinned by the A/B probe rather than by a timing assertion in the suite.

#### Outcome — slice 2: F5 + F6 (rid-30cc31f7)

Taken 2026-09-25 as slice 2 of `pkg-build-guard-lows`. The sort of each sub-item, with its evidence, is
`rd/rid-30cc31f7-slice2-plan.md`; the deltas and the sha256 of every file are
`rd/rid-30cc31f7-slice2-handoff.md`. The mutation battery is `rd/slice2-mutations.mjs`.

- **F5.1 (non-atomic write) — closed.** `writePackageDistStamps` writes a process-unique temp name in
  the stamp's own directory and `renameSync`s it over the target, unlinking the temp if the rename
  fails. Falsified by mutation, not by assertion: a hard link made to the old stamp keeps the old bytes
  across a rewrite, and M1 (the pre-fix line, writing the target in place) reddens that case.
  **The trade it made, disclosed in repair 1 (it was undisclosed in the slice-2 handoff).** A rename
  needs DELETE access to the directory entry, so this write now fails `EPERM` whenever another handle
  holds the stamp open — measured `rd/repair2-probes/probe-v2-f64-and-open-handle.mjs`: **20 of 20**
  writes threw with one reader holding it open, against **0 of 20** for the in-place `writeFileSync` it
  replaced and **0 of 20** for the new writer with nothing holding it (control). No pnpm participates in
  that arm, so no pnpm version qualifies the figure — the axis that matters here is the filesystem, not
  the toolchain. In-module exposure is nil (both `readStamps` and `stampPathBlocked` open and close,
  5 000 read+write pairs, 0 throws); the exposure is **external** holders — an AV scanner mid-scan, an
  indexer, an editor. It is loud (`FAILED`, exit 1) and a retry clears it, and it is accepted rather
  than reverted because the tear it removed was **silent** and made every package read `stale`.
- **F5.2 (no lock on the writer) — closed by F5.1, and deliberately NOT by a lock.** Atomicity is what
  the race needed: no reader can observe a partial stamp, and two writers are last-rename-wins over two
  COMPLETE files. Adding the lock would have been a net regression — this writer records `src/`
  digests, so taking the builder's lock would make a 215-byte write queue up to `LOCK_WAIT_MS` (60 s)
  behind an unrelated build, or refuse. The reason is in the function's own doc comment, where the next
  editor of the write reads it.
- **F5.3 (misdiagnosis and its failing remedy) — closed, both halves.** `stampPathBlocked` separates
  "nothing recorded yet" (`ENOENT`, the ordinary tree) from "something in the way", and
  `refuseUnvouchable` — the single choke point both refusal sites already passed through — picks
  `stampBlockedMessage` for the second. That refusal names the stamp path, says the `dist/` may be
  current, and does NOT name a rebuild, because a rebuild cannot clear it
  (`scripts/write-package-dist-stamps.mjs` is **step 4 of the 8** `&&`-joined steps of
  `package.json#scripts.build` — index 3, after sync-version, `clean-dist.mjs` and the packages build —
  so step 2 `rmSync`s the root `dist` and every package `dist/` under `packages/`, step 3 remakes the
  packages' dists only, and the root `dist` is **not remade at all** (the step that would, `tsc`, is
  later and is never reached), and only then does the write hit the same obstacle, exit 1, and leave the
  chain short of `tsc`). `staleMessage`'s own text is untouched — that was a non-goal. **Repair 1
  the mechanism sentence here**: slice 2 and three other places said the write was the _first_ step,
  which is false, and the truth is the stronger argument for the remedy the message names, because a
  rebuild destroys the artifacts that were fine before it stops.
- **F6.4 (a symlink at the stamp path) — ACCEPT, on the boundary; the reason was wrong in BOTH
  directions and repair 1 restates it per half.** What the finding claimed was **real, not
  hypothetical**: pre-fix the write followed the link and **clobbered a file outside the tree** (the
  victim held the stamp JSON; the path stayed a symlink — measured, `probe-v2`). The **write half is
  closed**, and not by design — `renameSync` replaces the directory entry rather than writing through
  it, so post-fix the victim is untouched and the stamp path becomes a **207-byte regular file**. The
  slice-2 handoff's residual ("the write still follows a symlink at the stamp path") was therefore
  false as of the fix. The **read half is open and accepted**: with the stamp path symlinked to a stamp
  file outside the tree, `evaluatePackages` returns `{"missing":[],"stale":[],"fresh":["a"]}` — an
  out-of-tree file is honoured as the stamp. Accepted on the boundary: the writer runs as the
  developer, in a checkout the developer owns, on a gitignored path that cannot be committed, and an
  actor who can plant that symlink has write access to `packages/` and can write the artifacts
  directly — strictly stronger than redirecting one generated file, so a check here would only fail
  louder for the same principal. **The read side therefore needs no disposition of its own**: it is a
  strict subset of F6.6 below, where the same actor who can plant that link can forge the stamp or the
  artifacts outright. No code change.
- **F6.5 (the guard is blind to a package the build produces) — DOCUMENTABLE, and the premise HOLDS.
  The slice-2 version of this bullet said the opposite; it was wrong, and the error was the pnpm
  version.** Slice 2 measured on pnpm **12.6.0** — the global binary, reached because the probe root
  carried no `packageManager` field — and concluded the guard's set and the build's set AGREE. At
  **10.11.0**, which is what this repository runs, they do **not**. `listPackageRoots` is a
  directory-entry walk whose rule is _a directory entry with a non-empty `src/`_; pnpm's rule is _a
  workspace project with a `package.json`_. The rules are **not nested**, so neither set contains the
  other and no single rule change makes them agree. Measured 2026-09-25,
  `rd/repair2-probes/probe-v1-pnpm-version-and-sets.mjs`, two probe roots identical but for the
  `packageManager` field, one arm each (guard set from the shipped module; build set read off marker
  files each package's `build` writes):

  | pnpm                          | guard `listPackageRoots`     | `pnpm -r --filter "./packages/*" run build` ran in | built, guard-blind           |
  | ----------------------------- | ---------------------------- | -------------------------------------------------- | ---------------------------- |
  | **10.11.0** (this repo's pin) | `real-pkg`, `real-src-nopkg` | `link-pkg`, `real-nosrc`, `real-pkg`               | **`link-pkg`, `real-nosrc`** |
  | 12.6.0 (no `packageManager`)  | same                         | `real-nosrc`, `real-pkg`                           | **`real-nosrc`**             |

  Three consequences, and the third is why the slice-2 conclusion was wrong twice over: (a) a
  **symlinked** `packages/<dir>` with a manifest is BUILT at 10.11.0 and never walked — `withFileTypes`
  reports a symlink as a symlink, so `entry.isDirectory()` is false; (b) a **real** `packages/<dir>`
  with a manifest and no `src/` is BUILT at BOTH versions and never walked — so the divergence is not
  symlink-shaped at all; (c) the other direction, a real dir with `src/` and no manifest, is walked and
  NOT built, which is the loud "the build reports success while building nothing" refusal — that
  direction is by design, and it is why the rule is `src/` and not `package.json`. **The consequence
  named, not hidden**: for the entries in the right-hand column, a `dist/` that disagrees with its
  `src/` is never freshness-checked, and nothing warns. **DOCUMENTABLE rather than CLOSEABLE — and the
  two halves are blocked by DIFFERENT mechanisms, so the reason is stated per half (repair 2; QA
  measured them apart).** The **(a) symlink half is version-bound**: closing it means following the
  link, and QA's FIX-2 measured what that buys — the patched walk then demands a `dist/` for the link,
  which pnpm never builds at 12.6.0 (`missing:["link-pkg"]`), where the same root without the pin builds
  neither the link nor lists it. So any alignment the guard implements is alignment with ONE pnpm
  version, silently, and the mismatch moves rather than closes. The **(b) `real-nosrc` half is NOT
  version-related**: QA's FIX-3 aligned for it and measured guard set == build set at **BOTH** pins, so
  the version is not its blocker — `emitIsComplete` is, because it reads completeness off `src/` and a
  package with no `src/` can therefore never read `fresh` (measured, FIX-1: `stale` forever with a
  `dist/`, `missing` forever without one). Adopting pnpm's manifest rule without deciding what
  "complete" means for a package with no `src/` turns the blind spot into a permanent refusal — a design
  decision this entry does not name, not a version bind. `listPackageRoots`'s doc now states the
  two rules, both directions, this table's finding and the corrected **re-measure trigger: a change to
  the `packageManager` PIN (and the pnpm it resolves to), not a pnpm major — a probe root without that
  field does not measure this repository's pnpm at all.**

- **F6.6 (forged staleness) — DOCUMENTABLE, closed as a claim rather than as a defect.** Authenticating
  the stamp needs a verification input the forger lacks, and at this boundary there is none: the
  writer, the verifier and any key between them are files in one checkout written by one principal, so
  an actor who can forge the stamp can forge the artifacts or replace the module instead. It is
  **unclosable in principle, not merely expensive**, which is why no code change answers it. What
  shipped is the narrowed claim: the header's new "WHAT `fresh` VOUCHES FOR, AND WHAT IT CANNOT" says
  `fresh` means the RECORDED digest matches the disk, that the stamp is unauthenticated and gitignored
  (so a forged or hand-edited one is invisible to `git status` and to review), and that the guard
  reports the records it read rather than vouching for who wrote them.
- **A claim that was already in the text, and is now true.** The header's stale bullet said "'We cannot
  prove this was built from these sources' and 'it is stale' are not the same sentence, so the message
  below says which one it means." It did not — one message covered both — and closing F5.3 is what
  makes it true. The bullet now names which case each message covers.
- **Residual, disclosed and not fixed.** When the stamp path is blocked AND the package has no `dist/`,
  the verdict is `missing`, so the guard builds and then surfaces the filesystem error raw rather than
  through the new refusal. No reachable path to that state was found in slice 1's survey, and this
  slice added none.

#### Outcome — slice 2, repair 1: the falsification measured the wrong pnpm (rid-30cc31f7)

QA cycle 1 on slice 2 returned **FAIL — repair required**. The suite was green and the pre-fix 2-of-5,
M1–M4, the atomicity result (4 532 torn / 35 all-stale pre-fix vs **0 / 0**), the no-lock conclusion
**measured as forced** (the writer is called at `:974`, inside the lock `ensurePackagesBuilt` takes at
`:916`, i.e. from `buildInsideLock`, which that lock wraps — so a lock-taking writer would contend with
its own holder. Those are **this repair's** line numbers: slice 2 quoted `:930`/`:872` and repair 1's own
edits moved them by 44 lines, which is why the durable form here is the FUNCTION names and the numbers
are a convenience) and F6.6's narrowing in the shipped text all
reproduced. What failed was the headline claim and some of the text around it. Measurements:
`rd/repair2-probes/probe-v1-pnpm-version-and-sets.mjs` and `…-v2-f64-and-open-handle.mjs`; deltas and
sha256: `rd/rid-30cc31f7-slice2-repair-1-handoff.md`.

- **The trap, named.** `pnpm -v` is **10.11.0** in this repository (`packageManager`) and **12.6.0**
  anywhere else (the global binary). Slice 2's probe root carried no `packageManager` field, so it
  measured a pnpm this repository never runs — and its conclusion reversed at the one this repository
  does. **Every measurement about pnpm must name the version it was taken under**; a number about a
  tool whose version varies by directory is not a fact about the tool.
- **The four corrections.** F6.5 re-dispositioned above, with the corrected table; `listPackageRoots`'s
  doc sentence rewritten to the real claim (two rules, neither nested in the other, both directions);
  the F6.5 bullet above rewritten; and the re-measure trigger re-axised from "a pnpm major" to the
  **`packageManager` pin** — the axis that actually fired.
- **The mechanism sentence was false in SIX shipped places, not four.** The review named four ("the
  FIRST step of `scripts.build`"): the refusal message, `stampBlockedMessage`'s doc comment, the
  backlog bullet and the test header. Two more carried it — `stampPathBlocked`'s doc comment and an
  inline comment in the a11y case. All six now say **step 4 of the 8** and state the `dist/` sequence
  that runs first: step 2, `clean-dist.mjs`, `rmSync`s the root `dist` and every `packages/*/dist`;
  step 3 rebuilds the packages' dists only, and the root `dist` is not rebuilt at all (step 5's `tsc`
  would, and the chain stops before reaching it); step 4 is the write that stops on the obstacle.
- **F6.4 restated per half** — the write half is closed by the rename (and the slice-2 handoff's
  "the write still follows a symlink" was false), the read half is open and accepted. See its bullet.
- **The battery now checks what it claims.** `rd/slice2-mutations.mjs` compares the SET of reddened case
  names against the mutant's declared aim and exits non-zero on any mismatch; before repair 1 it
  compared nothing but a failure count, so a mis-aimed mutant was reported exactly like a clean one.
  M5 is kept and **relabelled BLUNT** — it deletes the refusal path, three cases redden, and that set is
  now predicted and verified rather than unnoticed. A mutant aimed at `integration` **alone** cannot
  exist: the `integration` and `a11y` cases assert one scenario at two layers (verdict, then message).

**Knowingly not done in repair 1.** No new test case. A case pinning "a symlinked entry is not a
package" would pin a _deliberate, documented_ limitation as a contract and would make a future close of
the gap look like a regression; and a case for the divergence itself would have to depend on a pnpm
binary _and its version_, which a unit test must not do. The claim is carried by the two probes and by
the corrected text, both named here.

#### Outcome — slice 2, repair 2: four text corrections after a PASS (rid-30cc31f7)

QA cycle 2 on slice 2 returned **PASS** with F1–F4 recommended before merge. All four are taken; two of
them reach further than the review's count, and the count is recorded rather than the claim widened
quietly. **Nothing executable changed** except the wording of one operator-facing string literal.

- **F1 — the reason is now stated per half, in TWO places.** The bullet below gave one reason ("the
  reason is the version") for a two-part finding. QA measured the halves apart: the **symlink** half is
  version-bound (following the link makes the walk demand a `dist/` pnpm never builds at 12.6.0 —
  FIX-2), while the **`real-nosrc`** half is version-INDEPENDENT (alignment measured to agree with the
  build set at BOTH pins — FIX-3), and its real blocker is `emitIsComplete`, which reads completeness off
  `src/` so a package with no `src/` can never read `fresh` (FIX-1: `stale` forever with a `dist/`,
  `missing` without one). The review named the backlog bullet; `listPackageRoots`'s own doc comment
  carried the same one-reason-for-two-halves defect and is corrected with it.
- **F2 — the exclusion is now PINNED as a labelled scope disclosure**, rather than deliberately omitted.
  One case in `packages-build-stamp-write.test.ts` holds a real manifest-only `packages/<dir>` beside an
  ordinary package and pins that the walk drops it, labelled the way the citation guard's two residual
  cases are: a scope disclosure, not a satisfied goal. It needs no pnpm, and it reddens the moment
  anyone aligns the rule.
- **F3 — the `dist/` sequence corrected everywhere it is stated, not only in the four named places.**
  The claim "the two steps before it wipe … and then rebuild them" is true of `packages/*/dist` and
  false of the root `dist`. Corrected in the module's two doc comments, its operator message, the test
  file's header, the a11y case's inline comment, the `F5.3` bullet below and the repair-1 record bullet
  above. The true sequence: step 2 wipes both the root `dist` and every `packages/*/dist`; step 3 remakes
  **only the packages' dists**; the root `dist` would be remade by step 5's `tsc`, which this chain never
  reaches. The old wording erred in the safe direction — it understated the harm — and the corrected
  wording is the stronger argument for the remedy the message withholds.
- **F4 — one sentence**, connecting F6.4's read side to F6.6 as the source of its argument, so a reader
  meets one reasoning rather than two.

**Knowingly not changed.** The four `:182`/`:206`-class line citations and the backlog's pre-existing
prettier redness are out of scope: no guard reads line numbers (`LINE_SUFFIX` is stripped), and the
redness is pre-existing at `HEAD`. Repair 1's "no new test case" holds for the _divergence_; repair 2
pins the DISCLOSURE, which is a different claim and does not pin the limitation as a contract.

**F3 — the pre-created-lock wedge is real but narrower than its header implies, and platform-gated.**
Measured: a lock file this process did not create, with a fresh mtime, is waited out and then refused —

```
THREW after 8111ms
  msg: Another peaks-loop process holds the packages build lock (age 8s), so this run gave up after 8s.
```

— and it is **never broken**, because `LOCK_STALE_MS` (10 min) exceeds `LOCK_WAIT_MS` (60 s), so a
repeated pre-create wedges every clean-checkout run at the full 60 s bound each time. Two corrections
to the header's implication: the lock is taken **only when something is `missing`**, so a `fresh`
tree never touches it (the wedge hits clean checkouts and CI, not warm trees); and on this platform
another local user **cannot** create that file (`icacls %TEMP%` names only SYSTEM, Administrators,
SMALL\small). The wedge _would_ be reachable on a POSIX host with a shared `/tmp` (the sticky bit
prevents deleting others' files, not creating one). **Not determinable on this host.** Collision
(`LOCK_KEY_HEX_CHARS = 16` = 64 bits, `peaks-packages-build-…-8.lock` measured) is ~2^64 by accident;
a _deliberate_ targeted collision is ~2^32 and needs the same platform gate. Worst reached:
serialization, plus a misleading message.

**F4 — a lock broken as stale lets a non-holder delete the new holder's lock.** `acquireLock` unlinks
a lock older than `LOCK_STALE_MS` and then loops to `openSync(…, 'wx')`; `releaseLock` unconditionally
unlinks inside a `finally`; and there is no owner token (the file is empty). So A holds the lock for

> 10 min → B breaks it as stale and acquires → A's `finally` unlinks **B's** lock → C may then acquire
> concurrently with B. Same ABA with no collision at all. Reachable only if `PACKAGES_BUILD_COMMAND`
> exceeds 10 minutes, and **no reachable path was found on this host** — the repository's own
> `qa/cycle3/build-timings.log` records 9277 / 8909 / 8946 ms, all `exit=0`.

**F5 — the stamp write is non-atomic and unlocked; the refusal misdiagnoses an unreadable stamp, and
its named remedy fails.** `writeFileSync` (open-TRUNC + write) is not atomic, and `readStamps` maps
any read or parse failure to `null`, which makes **every** package `stale`. **Recovery is real: this
is NOT a permanent wedge** — both `build` and `pretest` run `write-package-dist-stamps.mjs`, which
rewrites the file (measured: healthy → truncated → recovered by one `writePackageDistStamps`), and
the refusal names `pnpm build`, so a torn stamp costs one refusal and one rebuild. Two things are
still wrong at the edge. **No lock on the writer**: `write-package-dist-stamps.mjs` takes no lock
while `ensurePackagesBuilt` does, so `pretest`'s stamp write can race a concurrent globalSetup write
on the same 215-byte file — reachable with terminal A `pnpm test` and terminal B `pnpm test:unit`;
the interleaved truncate is readable as an empty file, which parses to `null` and produces a spurious
refusal that goes away on re-run. **And the message is false when the stamp path is unreadable as a
file**: with the stamp path a directory and `dist/` present, the verdict is `stale` and the text
blames `dist/` ("not built from their current src/") — which is false, the stamps are unreadable and
the `dist/` is fine — while the remedy it names does not clear it (`Q3a writePackageDistStamps =>
THREW EISDIR`, caught into `… FAILED` + `process.exit(1)`, so the `&&` chain in `build` never reaches
`tsc`; read-only gives `EPERM` the same shape). **No reachable path was found** that puts a directory
or a read-only file at `packages/.dist-stamps.json` — nothing in the repository does — which is why
this is `low` and not the "un-clearable refusal" class cycle 2 found.

**F6 — the stamp is followed out of the repository, and the guard's trust in it is unverifiable.**
`packages/.dist-stamps.json` being a symlink makes `writeFileSync` overwrite the link **target**,
outside the repository (measured: the target is no longer original), so a symlink there is a write
primitive to any path the invoking user can write. **No reachable path was found that crosses a trust
boundary** — the module runs as the developer, and an actor who can plant that symlink already has
write access to `packages/` and can write `packages/*/dist` directly. The read side is read-only. One
asymmetry: `listPackageRoots` uses `readdirSync(…, {withFileTypes:true})` + `entry.isDirectory()`,
which does **not** follow symlinks, so a symlinked package directory is silently invisible to the
guard — the safe direction for the guard, but it means the guard's package set can differ from pnpm's
`--filter "./packages/*"` glob. **Forged staleness**: the stamp is content-derived but
unauthenticated, and nothing links it to the `dist/` it describes (`emitIsComplete` checks existence
only) — a hand-written stamp makes a `dist/` built from **old** `src/` read `fresh`, and the suite
would then test code that is not the current `src/`, which is the exact failure the guard refuses in
the `stale` direction. The stamp is **gitignored**, so a forged or hand-edited stamp is invisible to
`git status` and to review. A repo-write attacker can forge the artifacts outright, so this is a
**guard-integrity observation, not an escalation**: `info`.

**And the comment defect that rides on F4** — the module's own `LOCK_WAIT_MS` comment (`:206`)
justifies the 60 s bound as "measured at 2.94 s on a warm tree … ~20x that". This repository's own
`qa/cycle3/build-timings.log` says **8.9–9.3 s**, and §2.13 records 8.89 s–14.2 s across four
measurements. The bound is still adequate (~6.6× headroom, not 20×), so this is **comment accuracy,
not behaviour** — but the comment presents a low outlier as the fact, inside the module that was
built to stop numbers being carried forward. Untouched by request.

### 2.16 `hasBuild` is blind to a nested-only package — a false refusal no rebuild clears (found 2026-09-25; **CLOSED 2026-10-19 — the walk is already recursive**)

- **Where**: `scripts/packages-build-prerequisite.mjs` — `hasBuild`, which asks only
  `readdirSync(join(pkgRoot, 'dist')).some((name) => name.endsWith('.js'))`. **Top level only.**
- **Measured by QA in `rid-5b6d975f`**: a legal **nested-only** package — one whose top-level `src/` holds
  nothing, so its every emit is nested — passes the **gate**, while `ensurePackagesBuilt` refuses it with
  _"no dist/ at all: packages/a/dist"_ **although the build succeeded and the nested emit is on disk**.
  That is a **false refusal that no rebuild clears**: the remedy the message implies cannot change the
  condition, because the condition is a walk that does not look where the artifact is.
- **No live instance**: top-level `dist` `.js` counts across the four packages are 8 / 1 / 5 / 4, so every
  package has at least one top-level emit today. Pre-existing.
- **It is NOT covered by §2.14's "do not re-sweep".** That bullet is about `hasBuild`'s **`.js` filter** —
  a stray `.js` in `dist/` reading as "built". This is about the walk's **reach**. Same function, different
  property; the earlier clearance does not extend to it.
- **Not fixed.** Named here so a future slice finds it; §2.12 fixed the sibling reach (the emit walk) and
  deliberately left this one, which is a **refusal** rather than a blind spot, so its fix has a different
  shape — the guard must decide what a nested-only package _should_ be.

**CLOSED 2026-10-19 — the fix is already in the tree.** `hasBuild` now walks recursively
(`listFiles(join(pkgRoot, 'dist'))`); its comment in `scripts/packages-build-freshness.mjs:82-118` cites
this item by name, keeps the `.js` filter untouched per §2.14's clearance, and names the remaining
`catch`-maps-unreadable-to-false residual as a different axis. The function moved out of
`packages-build-prerequisite.mjs` in `1e2d098a`; this heading was never updated.
`tests/unit/scripts/packages-build-nested-emit.test.ts` covers the nested-only tree (the file plus its
sibling suite pass 6/6). **No code change was made by the 2026-10-19 run.**

### 2.17 `verifyBddStyle` counts LINES where its contract says COMMENTS — and it refuses inputs the contract permits (found 2026-09-25; **FIXED 2026-10-19 — rid `rid-bdd-style-unit`**)

- **Where**: `src/services/qa/bdd-test-style-verifier.ts` — the `missing-given-when-then` check.
- **Measured by QA in `rid-5b6d975f`**: the checker's unit is the **line slot**, not the comment. Its case
  matrix shows it is wrong in **both** directions: **5** leading comment lines **pass**, **4** **fail**.
  A `given:` wrapped onto a second line therefore shifts `when:` into slot 3 and the case is refused —
  even though `contracts/test-style-contract.md:41` says the body must start with "exactly these 3 leading
  **comments**", and TS returns **4 ranges** for a wrapped two-line `given:`. The contract's own docblock
  says "ranges"; the code counts lines. Three artefacts, three different units.
- **Scale, measured over 319 files**: **42** ok, **96** description-only, **181**
  `missing-given-when-then` — of which **7 are false refusals**, **103 are keywords split by code** (the
  `given:` followed by statements before `when:`), and 71 genuinely lack the triple. **A checker that
  refuses 57 % of the suite is not a style gate; it is noise.**
- **It has no production caller.** The rule reaches tests only as an **LLM mandate** in
  `skills/bee/peaks-qa/references/qa-sub-agent-dispatch.md`, and that mandate's own recipe —
  `git diff --name-only HEAD~1` — **cannot see untracked files**, which is exactly how a slice's own new
  test escapes the check. So the one place the rule is applied is the one place it cannot look.
- **Its reported line is off by one** — it points at the `it(` line rather than at the body.
- **Not fixed.** This is a refusal-side defect of the same family as §2.12/§2.16, one layer up: a checker
  that rejects inputs its contract permits. Fixing it means deciding the unit (comments, not lines) and
  giving it a caller that can see untracked files; both are a slice of their own. Two files were flagged by
  it during `rid-5b6d975f`: `packages-build-lock.test.ts:140` (**merged**, `given:` one line followed by six
  statements, `when:` ~10 lines later — a true positive under the line reading) and
  `packages-build-nested-emit.test.ts:55` (**this slice's own untracked file**, wrapped `given:`/`when:` with
  the triple present in order — a **false refusal**). The second is being collapsed to one line as a rider
  so both readings are satisfied; the checker stays wrong.

**FIXED 2026-10-19 (rid `rid-bdd-style-unit`).** The unit is now the leading COMMENT, quoted from
`contracts/test-style-contract.md:41-42` ("MUST be exactly three leading comments"):
`leadingBddComments` folds a hanging-indented untagged continuation into its keyword comment, stops at
the first executable line, and treats a same-column comment as a separate leading comment, so
"exactly three" is enforceable. Measured: a wrapped `given:` / `when:` now passes (was refused); five
leading comments now fails (was accepted); missing and reordered triples still fail; the failure line
points at the first body line, not the `it(` line. Mutation controls restore the old line-slot logic
(the wrapped arm reds) and drop the exactly-three check (the five-comment arm reds). **The production
caller / untracked-file gap above is NOT part of this fix** — it remains a separate slice.

### 2.18 The gate skips a package with no `.ts` source, so a sourceless tree prints `OK` (found 2026-09-25)

- **Where**: `scripts/check-build-integrity.mjs:119` — the gate **skips a package with no `.ts` source**,
  so a tree of zero source-bearing packages prints **`build-integrity: OK`** and exits 0.
- **What covers it, and how far.** The S3 refusal added in `rid-4134eb10` closes the **empty-record** case:
  `write-package-dist-stamps.mjs` now refuses a `{"packages":{}}` write instead of exiting 0, and both
  `build` and `pretest` put that writer **first under `&&`**, so the chain stops before the gate runs.
  **QA measured that this masking is real for the empty set but NOT complete**: a package that is
  **sourceless but not empty** — `src/` holding entries and no `.ts`, e.g. `src/services/` left behind
  after its sources were deleted — was, at the time QA measured it, still walked, still recorded
  (`1 package(s) recorded`, `fileCount: 0`), and the gate still printed `OK`.

  **That middle half is no longer true.** `rid-4134eb10`'s repair 1 aligned the guard's drop criterion
  with the gate's rule — `readdirSync(src).length > 0` became `listFiles(src).some(n => n.endsWith('.ts')
&& !n.endsWith('.d.ts'))`, which is `listTsSources` verbatim — so such a package is now **dropped by the
  guard and skipped by the gate together**, and a `.d.ts`-only `src/` was a second instance of the same
  thing, also closed. What **remains** here is only the last clause: **a tree of zero source-bearing
  packages still prints `OK`**.

- **Why it went unnoticed for so long**: the two guards answer different questions and neither is the
  other's superset. The gate's rule is a **recursive `.ts`** test; the guard's drop criterion was a
  **top-level listing** — a mismatch `rid-4134eb10`'s first docblock asserted was an "alignment" and QA
  refuted with zero edits.
- **Not fixed here.** It is the residual of a residual: the alignment closes the _reachable_ path, and this
  records that a zero-package tree can still print `OK`. Fixing it means deciding what a gate with nothing
  to check should say — which is a policy question about the gate, not a predicate in a walk.

---
