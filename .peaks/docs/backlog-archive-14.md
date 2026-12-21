## 11. Drained from the 2026-10-15 session, second slice — a 1,593-line deletion that the *process* fought harder than the code (2026-10-15)

The slice removed the VM isolation surface: 8 files, 979 lines of `src/`, plus two test files whose only subject was the deleted code. **The code change was uneventful — `tsc` clean on the first run, four independent reviews clean, QA PASSES.** Everything below is a finding about the *workflow* that carried it, which is where the friction actually was. Same frame as §10: the process cost is proportional to the ceremony, not to the diff.

**Heading discipline (§9.40 applies here too).** Every disposition is the one actually reached. Nothing is marked closed that was not closed.

### 11.1 A hand-authored audit satisfies every content marker and still fails the gate, with an error that names a file that exists (found 2026-10-15; **CLOSED 2026-10-19 — the second remedy was chosen and is now the measured message**)

The security role wrote a thorough 14.9 KB audit to `audit/security-<rid>.md` — `## Verdict` present, findings, an explicit PASS-WITH-FINDINGS. The `rd:qa-handoff` transition refused it with:

> `audit/security-<rid>.md` — **Judged declaration declaration-missing**

The gate does not read that Markdown as the audit. It reads a **judged declaration** that `peaks security-audit run --judged <paths…>` writes *into* the artifact, rendered from a schema-validated envelope (`isSecurityAuditEnvelope`, `src/services/audit-independent/security-audit-service.ts:94-121`). An audit authored directly has no envelope behind it and no `## Judged content` block, so it fails a gate whose message says a *file is missing* when the file is present and complete. This is §10.3's class again — an existing artifact reported as missing — one role over.

Worth a ruling: either the SKILL should make the envelope the only production path (so the failure is "you skipped the pipeline", not "file missing"), or the refusal should name the unmet **declaration** rather than the absent path.

**CLOSED 2026-10-19 — the second remedy is the one in force, and it is measured.** The
`absent`/`body` discriminator added by `rid-prereq-unmet-discriminator` (`4f15ccaf`, §10.3) splits
"the file is missing" from "the file is present but its body does not carry what the gate reads".
The refusal for a hand-authored audit now reads:

> `rd/security-review-<rid>.md` — **Judged declaration declaration-missing**: the artifact is
> present; what is unmet is its `## Judged content` block, absent or not one this check can accept

That names the unmet declaration, not a missing file. Observed live on `rid-ci-job-timeouts`, whose
hand-authored `rd/security-review-<rid>.md` was refused exactly this way until the CLI-produced
`audit/security-<rid>.md` supplied the declaration. The first remedy (making the envelope the only
production path) remains a possible future tightening; the SKILL's §10.6 termination discipline now
records that the declaration must come from `security-audit run`.

### 11.2 `peaks request init --role qa` writes a template that nothing fills, and the transition refuses on it two steps later (found 2026-10-15; **FIXED 2026-10-19 — rid `rid-qa-template-openspec`, commit `41073d7a`**)

`request init` produces a template containing `<id>` placeholders. §10.4 established that the QA role has no in-order way to create `qa/.initiated` once its artifact exists, so this session ran `request init --role qa` to get the carrier. That created `qa/requests/<rid>.md` **as an unfilled template**, and `qa:running` then refused with `LINT_GATE_FAILED` on two `<id>` tokens in the OpenSpec section — a section that cannot be filled at all, because this repository's `openspec/` holds only `baselines/` and no `changes/`. The producer is handed a template whose sections are unfillable and then blocked for not filling them.

**FIXED 2026-10-19 (rid `rid-qa-template-openspec`).** The fix is at the producer, not the
checker: `renderQaTemplateBody(hasOpenspecChanges)` renders one attributable line —
`- N/A — openspec/changes/ is absent; no validate run` — when the directory is absent, and keeps
the prompt form (`- change-id: <id>`, `- peaks openspec validate <id> data.valid: true | false`)
when it exists. `renderTemplate` resolves the flag once from an explicit
`RenderTemplateContext { requestType, projectRoot }` (exported; the other four roles ignore it).
Measured on the real CLI in this repository: pristine `request init --role qa` + `request lint` →
`ok: true`, `findings: []`; `qa:running` → exit 0. With `openspec/changes/` created, the prompt
form is byte-identical to HEAD. The QA injection control — flag forced true with the directory
absent — still produces 2 findings and `qa:running` still refuses with `LINT_GATE_FAILED`, so the
gate can still fail. 4 new BDD tests; tier 63 files / 648 tests; `tsc` exit 0; the placeholder
lint rule and the transition are untouched.

**Residuals, recorded not changed:** (a) `existsSync` tests *existence*, not "a non-empty
directory", so an existing-but-empty `openspec/changes/` (or a regular file of that name) selects
the prompt form and would recreate the unfillable section; (b) the flag is repo-global, not
request-scoped, so a repository that has the directory but not a change id for this request still
renders the prompt form; (c) two adjacent doc comments still describe the bodies as "hoisted
VERBATIM" / `renderTemplate` as a "pure function", which the functional QA body and the new
filesystem probe make stale. None of the three blocks the transition, and (a)/(b) need a
definition of "fillable" that the current AC does not have.

### 11.3 A date-shaped request id collides with the numeric filename prefix, and it **blocks the commit** (found 2026-10-15; **CLOSED 2026-10-19 — already fixed by the `NUMBERED_PREFIX_RE` family; re-verified**)

`getNextNumber` (`src/shared/incrementing-number.ts:17-31`) scans a directory for `/^(\d+)-/` and returns `max + 1`. Every rid in this repository begins with a date, so a request whose file carries no prefix contributes its **year** to that scan: `2026-10-15-macos-ledger-reaper.md` reads as file number **2026**, and the next request in that directory is stamped **`2027-…`**.

It was first called cosmetic on the strength of this module's own comment (`:42-52`, *"readers strip the prefix"*). **That comment is false for this case**, and QA measured the consequence: `requestIdFromFileName` (`:97-100`) strips only `/^0\d{2}-/`, so a **three-digit** prefix (`002-`) is discarded and a **four-digit** one (`2027-`) is not. The derived rid becomes `2027-2026-10-15-remove-isolation-vm-surface`, and `.husky/peaks-gate-pipeline.mjs` then looks for `prd/handoff-2027-…`, `rd/code-review-2027-…` and refuses the commit:

> `peaks-gate-pipeline: <rid> (type refactor) fails the artifact contract: RD evidence missing …`

The unblock used here was to **rename the two affected request artifacts** to their bare-rid form. That is a workaround, not a repair: any fresh request directory whose first file lacks a prefix reproduces it. Worth a ruling: `requestIdFromFileName` should strip any leading digit run that cannot be part of a date-shaped rid, or `getNextNumber` should not read a leading year as a sequence number.

**CLOSED 2026-10-19 — the fix is already in the tree.** `getNextNumber` counts only the
`NUMBERED_PREFIX_RE = /^(\d{3})-/` family, so a bare date-shaped name contributes nothing and the
answer is 1, not 2027; `requestIdFromFileName` strips the same family, so `001-<date-shaped-rid>.md`
reads back as the rid. `tests/unit/shared/incrementing-number-prefix-family.test.ts` pins both
(`getNextNumber` on date-shaped names, the `001-` round trip, and the four-digit year not being
stripped) and passes 12/12. **No code change was made by the 2026-10-19 run.**

### 11.4 `dispatch --isolation container` exits **0** having dispatched nothing (found 2026-10-15; **FIXED 2026-10-19 — rid `rid-container-lease-envelope`, uncommitted at the time of writing**)

Measured three times by the code review and again by QA, on a host and project where `--isolation worktree` and no-isolation both emit full envelopes:

- `… sub-agent dispatch rd … --isolation container --json` → **exit 0, 0 stdout bytes**, no lease, no session directory.
- A direct `peaks container spawn` **does** emit `DOCKER_RUN_FAILED` (1,116 B), so the failure is swallowed in the dispatch layer rather than absent at the source.

The mechanism, isolated past the first reviewer's reading by QA: `src/services/dispatch/isolation-lease.ts:191` calls `child.unref()` **synchronously**, where the worktree path at `:104-105` defers it with `setImmediate` — and the worktree path's own comment states the consequence (*"the unref races the buffered stdout close and the test receives an empty JSON envelope"*). The container path's comment reads *"See spawnWorktreeLease above for the rationale"*: it cites the rationale and does not apply it. QA narrowed it further — the sync unref is **necessary but conditional**, in that deferring it, or running it with other pending work in the loop, both receive the envelope.

**Why this matters beyond the bug:** a `--isolation container` dispatch that silently does nothing while reporting success is worse than one that fails, and it has **zero test coverage** — which is why the slice that deleted the *advertised* surface is the one that surfaced it. It is out of scope for §11's slice (the PRD put the container surface out of bounds) and needs its own.

**FIXED 2026-10-19 (rid `rid-container-lease-envelope`).** The container path now defers
`child.unref()` with `setImmediate` in the `close` handler, mirroring the worktree path. Measured with a
fake Docker on PATH: before — exit 0, **0 stdout bytes**; after — exit 1, **1695 stdout bytes**,
`ISOLATION_CONTAINER_SPAWN_FAILED` (742 bytes under tsx). A new `isolation-lease.test.ts` covers both
spawners; the seam-preserving pre-fix mutant gives 1 failed / 5 passed (the literal HEAD gives 5 / 1
because the seam did not exist there). QA caught one regression the RD's own tier run missed: the
`spawnImpl` parameter was invisible to `spawn-windows-hide-guard`, whose AST resolves a same-file
`const` alias but not a parameter; the fix uses
`const spawnImpl = spawnImplOverride ?? childProcessSpawn`. The RD's green tier used a **quoted**
`"tests/unit/*.test.ts"`, which matches nothing (§14.9), so the root tier containing the guard never
ran — the same trap the QA then avoided by running it unquoted. **Residual:** the nonzero branch
reports stderr only, so a `DOCKER_RUN_FAILED` written to stdout is omitted from the refusal; the
worktree spawner has the identical shape. Recorded, not changed.

### 11.5 The `--rescope` waiver is weaker than its own comment claims (found 2026-10-15 by the security audit; **open, latent**)

`.husky/baseline/decide.mjs:220-233` waives a raised ceiling row when `rescopeApplied !== null && raiseIsBoundary(…)`; `raiseIsBoundary` (`.husky/baseline/leg-scope.mjs:169-172`) returns true for a row owned by no leg whenever the gate population moved in **either** direction. `eslintFindings` and `eslintErrors` are not in `SW_CEILING_KEYS`, so both are waivable. Against that, `.husky/baseline/rescope.mjs:23` claims *"the monotonicity guard refuses any raised ceiling regardless of the flag"* and `decide.mjs:212` says *"`--rescope` is NOT a licence to raise a ceiling."*

**Not realised in §11's slice** — no ceiling rose, verified structurally by three independent readers. Recorded because the comment-versus-code gap is this repository's most-repeated defect class, and because the guard was exercised for real here: `node .husky/peaks-gate-baseline.mjs` **refuses without `--rescope`** on a shrinking file set (`SCOPE CHANGE without --rescope … FILES LEFT THE SCOPE (8) … 1289→1281`), so the flag had to be passed knowingly.

### 11.6 This session produced four more "claim stronger than measurement" defects, two of them the orchestrator's (measured 2026-10-15; **recorded so the class is not read as closed**)

§10.8 recorded five in the preceding slice and concluded that *a comment asserting a property is a claim, and a claim needs the same measurement a behaviour does.* It recurred, four times, in the slice that followed it:

| # | The claim | Who found it | What measurement showed |
| --- | --- | --- | --- |
| 1 | The orphan baseline rows are *"inert — nothing refuses them"* (orchestrator, passed into the PRD as a correction) | the RD, measuring | The generator **refuses** without `--rescope`. The gate-level reading was right; the generator-level one was not, and the orchestrator had resolved the PRD's honest `UNMEASURED` into a confident wrong answer. |
| 2 | AC-6's exception blames `.peaks/**` scratch files for the coverage denominator | the perf audit **and** the karpathy review, independently | **Zero** `.peaks` rows in either saved summary. The exception survives on different ground; its stated reason did not. |
| 3 | AC-3(ii) "container unchanged — PASS" | the code review | The capture was **empty versus empty**, which proves nothing. Correct status: NOT MEASURED. |
| 4 | The `2027-` prefix is cosmetic because *"readers strip it"* (the orchestrator, repeating the module's own comment) | QA | Only three-digit prefixes are stripped; four-digit ones become the rid. It **blocked the commit** (§11.3). |

Two of the four were the orchestrator's, and one of those was introduced *inside the correction round whose purpose was to fix an earlier unmeasured claim* — the same shape §10.8 named. **The reusable reading is unchanged and now has a second data point: the class does not close by being named. What closes it is a reader who measures instead of agreeing** — in this session every one of the four was caught by a role that checked, and none by a role that reviewed.

Two smaller reporting defects of the same family, both **open**: `peaks workflow verify-pipeline` reports `requestType: feature` for a request created and declared as `refactor` (harmless here only because `REFACTOR_TABLE = FEATURE_TABLE` is the same object, so the tables coincide and the misreport is silent); and AC-4's stated command cannot fail as written, because `passWithNoTests: true` makes `vitest run <deleted-file>` exit 0 — QA recorded that instead of citing it as evidence.

### 11.7 `staged-size-leg.test.ts`'s integration arm passes or fails on what happens to be uncommitted, and its comment disclaims the assertion it makes (found 2026-10-15; **FIXED 2026-10-19 — rid `rid-test-stability`, commit `b6174b8c`**)

Found by pushing, not by reading. The push gate's full-suite fallback (§10.7) reported **8** failed files where §10.1 documents **7**. The eighth was `tests/unit/lint/staged-size-leg.test.ts`, the only failure in that run that was not a web-daemon loopback failure — so the first question was whether the slice caused it. It did not, and the reason it did not is the finding.

The arm reads `changedPathsInRepo()` (`tests/unit/lint/staged-size-leg.test.ts:378-394`), which is `git diff --name-status HEAD` plus untracked files — **the working tree, not the commit**. On this run the working tree held exactly one modification, `.peaks/docs/backlog.md` (this section, appended while the suite ran). The size leg's population is `FILE_SIZE_SCOPE_DIRS = ['src','tests','packages','scripts']` × `FILE_SIZE_SCOPE_EXTENSIONS = ['ts','tsx','mts','cts','mjs','cjs','js']` (`src/services/scan/file-size-policy.ts:53,56`), so that change is out of scope on both counts:

```
changed      = ['.peaks/docs/backlog.md']   length 1
countedFiles = 1                            → toBe(changed.length)  PASSES
checkedFiles = 0                            → toBeGreaterThan(0)    FAILS
```

**The arm contradicts its own comment.** It reads: *"An empty change set is a legitimate answer here (a clean tree passes the gate too), so the arm asserts the number of refusals rather than the number of files."* The code handles `changed.length === 0` with an early return, then — for every non-empty set — asserts `checkedFiles > 0`, which is precisely the file-count assertion the comment says it avoids. A change set that is non-empty **and** entirely out of scope falls between the two branches and fails.

**Consequence:** the arm's verdict depends on what a developer happens to have uncommitted. A clean tree takes the early return; a tree holding only out-of-scope edits fails; a tree holding an in-scope edit passes. That is why §10.1 measured 7 failing files and this push measured 8 from the same tree state plus one uncommitted `.md`. It is a test whose result is not a property of the code, which is the §10.1 discriminator (*"does it pass alone?"*) applied to a file that is not a load flake and not the host.

**Recorded, not fixed** — outside §11's slice, which touched no `tests/unit/lint/` file and no file in this arm's population. The repair is small and named: either assert the refusals only (as the comment intends) or assert `checkedFiles > 0` **only when the change set contains an in-scope path**.

**FIXED 2026-10-19 (rid `rid-test-stability`, `b6174b8c`).** The second direction was
chosen: the rule is now `judgeChangeSet`, which asserts `checkedFiles > 0` only when the change set
contains a file the size policy measures; an all-out-of-scope set is the same legitimate answer as a
clean tree, and the unconditional `expect(envelope.violations).toEqual([])` still fails a genuinely
over-cap in-scope change. The arm is a property of the change set, not of the tree's cleanliness:
measured before — HEAD's arm with only `.peaks/docs/backlog.md` modified is 1 failed / 11 passed
(`expected 0 to be greater than 0`); after — 14/14. The rule has both a synthetic arm
(`checkedFiles: 0`, `exemptFiles: ['.peaks/docs/backlog.md']`) and a throwing CONTROL, so reverting
the repair reds even on a clean checkout (mutation: unconditional assertion → 1 failed / 13 passed).

### 11.A Recorded, not fixed — this slice's accepted residues

| # | Item | Where | Disposition |
| --- | --- | --- | --- |
| — | The `refactor` coverage bar (≥ 95 %) is **unmet**, and the slice proceeds on a stated exception. Measured `src`-only 47.78 % → 47.98 %; the bar is unmet at HEAD too. The surviving ground is that only `tests/unit` runs, against a `--src`-wide denominator where every under-loaded module scores 0 % — **not** the `.peaks`/`dist` claim the RD first gave (§11.6 #2). | slice RD artifact + `rd/coverage-report.md` | **Accepted exception**, reasoning corrected on measurement. |
| — | Branch coverage moved **against** the change (75.26 % → 73.71 %). Attributed by the perf audit to **denominator churn**, not the diff: 120 of 1,066 common `src` rows changed their branch denominator (1,294 absolute churn against a net +60), and 119 of the 120 moved files are untouched. The RD could not reproduce the audit's percentage decomposition and recorded its own with its script rather than repeating one it could not verify. | `coverage/coverage-summary.json` | **Recorded as a measurement defect.** The instrument is unreliable at this granularity; the AC-6 exception does not rest on it. |
| — | The inverted `rid-VM-001` arm is a **real** control — verified by running HEAD's resolver blob out-of-tree, not by reading: HEAD yields `ISOLATION_VM_NOT_YET_IMPLEMENTED`, so the inverted assertion fails under HEAD and passes now for the stated reason. The `vm-leases` absence assertion beside it was **deleted** as a control that could no longer fail. | `tests/integration/dispatch-isolation-lifecycle.test.ts` | **Closed**, with the falsification executed. |
| — | `.peaks/lint/baseline.json` still carries two rows for the deleted `vm-lease.ts` (`:1268`, `:1275`). They waive nothing today; a rescan would churn 192 unrelated rows. Narrow latent hazard: re-creating that path with a violation at exactly those lines would be silently pre-waived. | `.peaks/lint/baseline.json` | **Accepted residual** (parent's call, on the RD's measurement). |
| — | 92 of 94 tracked `tests/integration/**` files were not executed locally — twice mis-stated as 67 during this session, in the RD artifact *and* in the orchestrator's shared review brief, understating the residual by ~37 %. | session artifacts | **Recorded as unrun.** CI's `integration suite` job is the only closure. |
| — | `.peaks/docs/backlog.md` fails `prettier --check` at HEAD too (§10.A), and a `.peaks/**` change trips the full-suite fallback in the push gate, which on this host cannot pass (§10.1). **Measured on the first push attempt: refused, `8 failed | 474 passed (482)` — the seven web files of §10.1 plus §11.7, and zero failures traceable to this slice.** The backlog entry for this section therefore lands in **its own commit**, deliberately outside the code commit. | `.peaks/docs/backlog.md` | **Recorded** — the §10.7 cost, paid knowingly. |
