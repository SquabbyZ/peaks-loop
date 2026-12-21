## 18. The race batch mode (2026-10-21/22) — three findings from the 4.1.13/4.1.14/4.1.15 releases

**Source of record**: session `2026-10-20-session-f7f45b`, rid `2026-10-21-code-gate-path-and-package-layout`
and `2026-10-21-code-gate-residual-spellings`. The gate's three defects were found by the **release
acceptance** — an installed artifact exercised in a consumer project — and **not** by any failing test.
All three are now fixed and shipped (4.1.14, 4.1.15). What is left is here.

### 18.1 The gate judges a relative path against the wrong base when the tool call's cwd is not the project root

**RULED 2026-10-22 (owner) — the tool call's cwd is the base of a relative path.** The deny
families stay relative to the NAMED project root; only the *base a relative path is resolved
against* changes.

- **The ruling**: a relative path is resolved against the directory the tool call actually runs
  in, not against the project root the caller named. Source, in order: the hook payload's
  top-level `cwd` when the IDE provides one, otherwise the gate process's own working
  directory. An ABSOLUTE path is unchanged: it is still judged by where it lands relative to the
  named root.
- **What it does not change**: the deny families (`src/`, `tests/unit/`, `tests/integration/`,
  `config/`, `bin/`, `scripts/`) remain project-relative prefixes, and a project nested inside a
  git repository is still judged against ITSELF, not the git root above it.
- **Why this base**: it is the only one of the three candidates under which this entry's own
  invariant — *the verdict depends on which directory the file is in, not on how the path is
  written* — can hold. The named root disagrees with it exactly when the tool call's cwd is not
  the project root, which is the case the QA measurement reproduced. The canonical (git) root was
  already excluded by the two-roots rule in `code-gate-command.ts`.
- **Measured consequence**: root `<root>`, tool call cwd `<root>/src`, payload
  `file_path: "deep/x.ts"` → the file is `<root>/src/deep/x.ts` → `src/deep/x.ts` → **DENY**
  (`src/`). Before the ruling it resolved to `<root>/deep/x.ts` → `deep/x.ts` → allow.
- **Scope this ruling widens, and which this entry did not name**: the bash sibling
  `src/services/hooks/pre-tool-code-gate.sh` judges the path as SPELLED and states in its own
  comment that it has no way to learn the project root, so it carries the same escape. Both
  implementations must reach the same verdict, so the slice covers both.
- **Unverified dependency, to be established by the slice rather than assumed**: whether the hook
  payload's top-level `cwd` is actually delivered by this repository's IDEs. Nothing in this tree
  reads it today — the vendored hook protocol documents only `{tool_name, tool_input}` — so the
  fallback path must be safe on its own, and the slice must MEASURE which source is in play
  instead of asserting it.

**Status: IMPLEMENTED 2026-10-22 — rid `2026-10-22-code-gate-relative-base`, shipped unreleased in the
working tree.** The ruling was implemented, tested, and reviewed through two RD rounds and two QA
rounds; QA round 2 returned `pass` over eight criteria. The bullets below are the pre-ruling
record and are kept as the measurement.

- **What shipped**: `src/services/hooks/gate-path-normalize.ts` (new — the path arithmetic, split
  out because the decision's file was at its size cap), `src/services/hooks/hook-payload-cwd.ts`
  (new — the one reader for the payload's top-level `cwd`), `src/services/hooks/pre-tool-code-gate.ts`
  (277 -> 197 lines; the decision now takes the roots as one pair, so every earlier caller that
  passed a bare project root is unchanged), `src/cli/commands/code-gate-command.ts` (278 -> 294),
  and `src/services/hooks/pre-tool-code-gate.sh` — the bash sibling, which judges the path as
  SPELLED and therefore carried the same escape.
- **The escape, and the two spellings that opened it**: a relative path was read against the
  NAMED PROJECT ROOT. The sibling's leading-`./` strip turned `.//deep/x.ts` into a leading `/`,
  so it was read as ABSOLUTE, never relativized, and ALLOWED — 6 of 10 spellings of one file
  diverged between the two implementations, while every individual test of either was green.
  The Node command also trusted a payload `cwd` that did not name an existing directory, so the
  path resolved outside the project and the escape re-opened.
- **Measured after the repair**: 0 differences against the pre-change code across 72 action+reason
  rows; 29/29 spelling agreement between the two implementations; 65/65 family rows denying in
  both; the six unusable-`cwd` shapes all deny, so the fix does not depend on the payload `cwd`
  being present and correct.
- **What this left open** is in **§19** — the owner-level decision, the residual configuration, the
  one unmeasured fact, and the doc sentence that is accurate only for the scenario it names.


- **Where**: `src/services/batch/batch-active-batch.ts` / the project-root resolution that
  `src/cli/commands/code-gate-command.ts` hands to `decideGateAction`.
- **Measured** by QA on the installed 4.1.14: with the tool call's working directory at
  `<root>/src` and the payload naming `deep/x.ts`, the gate **allows** the edit — but that path is
  `<root>/src/deep/x.ts`, which is **inside** `src/` and must be denied.
- **Pre-existing, not a regression.** The 4.1.15 release did not introduce it: the same measurement
  against the **extracted pre-fix source** allows it too.
- **Why it is still open.** 4.1.15 fixed the *spelling* of a path. It did not fix **which directory a
  relative path is relative to**. The slice's own invariant — *the verdict depends on which directory
  the file is in, not on how the path is written* — therefore **does not yet hold**: the `..` fix
  anchored relative paths to the **caller-named project root**, which equals the tool call's own
  working directory only when the cwd **is** the project root.
- **Why it was left.** Fixing it needs a **decision**, not an implementation: *which base does a
  relative path belong to?* The three candidates — the tool call's cwd, the caller-named project root,
  the canonical root — disagree exactly when the cwd is not the project root. The gate is invoked by
  the IDE with `--project "${CLAUDE_PROJECT_DIR}"` and the tool call's cwd is the project directory,
  so in the **normal** invocation they are the same; the divergence needs a deliberate choice for the
  abnormal one.
- **The shape to watch for**: a gate that takes a *path* as input and resolves it against a base it
  does not own. The same shape is §2.13's root-`dist/` axis (a prerequisite resolved against the wrong
  root) and is why "it works on this host" was not the question to ask.

### 18.2 The plan's Step 7 A-1 acceptance cannot be run in this repository — it needs a project with `peaks hooks install`

- **Where**: `docs/superpowers/plans/2026-10-21-peaks-race-batch-mode.md`, Task 2 Step 7.
- **What it asks**: re-run the A-1 probe in a project that has `peaks hooks install` (and therefore
  the `code-gate` entry), dispatch one Task sub-agent that edits a `src/` file, and assert it is
  **not** denied.
- **Measured / why it is not done here**: this repository has **no** `code-gate` entry — only
  `gate-step-08`, `gate enforce` and `auto-compact`. The probe therefore only measures **identity
  resolution**, not an installed refusal. A consumer project that installs the package and runs
  `peaks hooks install` is the environment the acceptance needs; it does not exist in this session.
- **What *was* done instead, and it is not the same thing**: the acceptance was re-run in a consumer
  project built from the packed tarball, with the presence lease set to `peaks-race-code` and
  `peaks hooks install` run there. The `code-gate` entry **did** appear in that consumer's
  `.claude/settings.json` (`PreToolUse` → `peaks code-gate --project "${CLAUDE_PROJECT_DIR}"`), and the
  allow/deny verdicts were measured through the **installed** CLI. That covers the gate's **behaviour**
  end to end; it does **not** cover the IDE **hook wiring** in a project that installed the package
  from the registry with `--allow-scripts`, where the canonical store and the hook entry are created by
  the package's own `postinstall`.
- **Why it was still open**: the registry-installed path and the tarball-installed path are different
  installations, and only the second was exercised.

**VERIFIED 2026-10-22 — the registry-installed path was exercised, on `peaks-loop@4.1.16` (published
from this repository's own release).** Consumer: a fresh directory **outside** this repository, with a
`src/` in it, installing **from the npm registry** (`npm i peaks-loop@4.1.16`). Measured, in order:

- **The four internal dependencies resolved from the registry to exact pins** — `peaks-loop-shared`
  0.0.105, `peaks-loop-shared-channel` 0.0.73, `peaks-loop-internal-runtime` 0.0.56,
  `peaks-loop-mut` 0.1.70 — **no `workspace:*` spec reached the consumer**. That leak is the reason
  `scripts/release-pack.mjs` exists, and this is the first end-to-end check of it through a REGISTRY
  install rather than a tarball.
- **The package's own postinstall created the canonical store**: `~/.peaks/skills/*.peaks-managed`,
  `~/.peaks/agents/` and `~/.peaks/output-styles/` all carry the install's own timestamp. The
  "CLI installed, skills did not" shape of §2.52a did **not** reproduce here.
- **The IDE hook wiring exists** in the consumer's `.claude/settings.json`:
  `PreToolUse` / matcher `Edit|Write|MultiEdit` → `peaks code-gate --project "${CLAUDE_PROJECT_DIR}"
  --json`, alongside the SessionStart and PostCompact entries and 5 `permissions.deny` rows.
- **The A-1 probe re-run through the consumer's OWN installed CLI: 12 cases, 12 pass, 0 mismatch** —
  the six recorded cases (lease owner edits `src/` ⇒ allow; unknown caller ⇒ deny; no caller id ⇒
  deny; lease owner edits `tests/unit/` ⇒ allow; allow-listed `docs/` ⇒ allow; non-Edit tool ⇒
  allow), plus the spellings that **bypassed the gate in the 4.1.13 tarball probe** — `./src/`, an
  absolute `src/` path, `SRC/`, a backslash spelling, and the `.//src/` spelling this repository's
  §18.1 slice found — **all now deny**. The fast lane's allow path is real, and the refusal path is
  real, in a **registry-installed** project.

**What this does NOT cover, stated plainly:**

- **The `--allow-scripts` half cannot be exercised on this host.** §18.2's wording names the npm 12
  flag, and **this machine runs npm 11.6.2, which has no such flag** (it is npm 12+). npm 11 runs
  install scripts by default, so the postinstall ran — but **the npm 12 `allowScripts` cliff itself is
  still unmeasured**. §2.52a's "CLI installed, skills did not" is **not** closed by this run; what is
  closed is the **registry-install path**.
- The probe drives the consumer's CLI **directly with a payload**, the way the IDE's hook does. It is
  **not** a live IDE refusal — no IDE was launched, and the hook's own runtime working directory is
  still unmeasured (see §19.5).

### 18.3 A claim this session carried into its notes **without measuring** — and it was false (measured and guarded 2026-10-23 — rid `rid-t1-doc-claim-corrections`)

- **The claim — HISTORICAL, and measured false on 2026-10-23**: that in a unit suite,
  `tests/unit/cli/verify-codegraph-tarball.test.ts` "fails as a bare assertion with no remediation text" when
  the root `dist/` is missing. It is recorded here as the claim that was carried, not as the state of the tree.
- **Where it came from**: §2.13's own description of the state **before** its 2026-10-19 fix
  (`rid-root-dist-prereq`). The fix is in place: `verify-codegraph-tarball.test.ts:96` calls
  `assertBuiltPath(projectRoot, CODEGRAPH_BUILD_DIR)` from
  `tests/unit/_setup/root-dist-prerequisite.ts`, and line 161 has a test that **asserts** the message
  contains `Prerequisite missing:`. So the failure is **directed**, and the claim was stale.
- **MEASURED 2026-10-23** — the measurement this entry was missing, taken with the root `dist/` renamed aside
  (`dist` → `dist.__moved_rdt1`, restored in the same command, no residue):
  `node node_modules/vitest/vitest.mjs run tests/unit/cli/verify-codegraph-tarball.test.ts
  tests/unit/cli/statusline-cli-integration.test.ts` → **`Test Files 2 failed (2)`**, `Tests 1 failed | 4 passed (5)`,
  exit 1. The tarball file's failure is
  `Error: Prerequisite missing: <repo>\dist\services\codegraph does not exist. This test reads the repo-root build
  output, not `src/`. Run "pnpm build" in the repo root before running this test.` (`<repo>` is the absolute
  repository root on the measuring host) — a **directed** message naming the missing path and the build command.
  **No `AssertionError: expected 1 to be +0` appears anywhere in the run.** The statusline file still fails at
  collection with its own directed sentence (`Could not resolve dist/cli/index.js from …`). Baseline with `dist/`
  present: `Test Files 2 passed (2)`, `Tests 29 passed (29)`, exit 0. This matches §2.13's own post-fix
  measurement, so the claim was stale in exactly the way §2.13 said it was.
- **Where the claim was repeated, and what changed (2026-10-23)**: it was repeated as a CURRENT fact in
  `tests/_global-setup/packages-build.ts` (a code comment asserting the bare assertion) and in this document's
  2026-09-24 preamble (a summary line saying one of the two files "fails _without_ any remediation text"). All
  three now carry the measurement above rather than the stale claim: the code comment states the pre-fix shape as
  history and the current directed failure, the preamble line is marked as that pass's measurement, and §2.13's
  own bullet is dated.
- **Why it matters here, more than the claim itself**: it was carried into a session note and into
  conversation **as if it had been measured**, when it had not been. §2.13's *own* residue list is
  where the live state is recorded. This is the defect shape this document exists to prevent — "a
  claim whose evidence was never gathered" — and it appeared in the place least expected.
- **The rule that follows**: before writing down a behavioural claim about a test, **run it**. If the
  claim is a *description of someone else's* measurement, **cite the source and its date**, and say
  whether it was re-measured. §2.13 already did this, and this session did not.

**GUARDED 2026-10-23 (rid `rid-t1-doc-claim-corrections`).** The measurement recorded above is now pinned by
a test — `tests/unit/standards/doc-claim-corrections.test.ts` (8 arms) — so the two code-side claims (the
directed missing-build failure and the scoped `cwd` sentence) go **red** when they drift. The suite was
proved real by restoring each pre-change shape: it goes red on each (`Tests 2 failed | 6 passed (8)`) and
green again after a byte-identical restore (`Tests 8 passed (8)`). Residuals: the guard pins the **code-side**
claims only; the four **prose** sites in this document are not pinned by any test, so a prose regression here
would not turn the suite red.

---
