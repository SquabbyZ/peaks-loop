---
name: 2026-11-28-four-optimization-directions
description: Four user-chosen directions shipped in 24h mode (design fidelity, stack-aware gates, race-lane parallelism, repo-aware slicing), released as v4.3.7 on 2026-11-28 (21 commits, registry 6/6 verified); records the two invisible defects they exposed (reviewer policy 'feat' vs 'feature'; the scheduler dropping every bare specifier), the two long-standing defects fixed with them (api-surface Windows zero-scan + Linux maxBuffer; mutation kill rate 56.2%→84.3%), the node:http/readonly-proof regression CI caught, and the residuals deliberately left.
kind: project
---

Session `2026-11-28-session-8bdf67`, job `peaks-optimizations-2026-11-28`. Every direction ran a
grilling pass first (user pre-authorized "all recommendations"), then slices were implemented by RD
sub-agents and verified by the orchestrator before each commit.

## What shipped

- **Design fidelity** (`6d5d114a`, `03692353`, `f02e134c`, `0a345928`, `03eaebb9`): component
  capability inventory; component-native prototypes with `data-peaks-object` identity and
  `rejected-<direction>.html` for directions the library cannot express; captures now record
  four-sided margin/padding, four-sided spacing, peak markers, `captureVersion: "2"` and wait for
  `document.fonts.ready`; `peaks design fidelity <route>` scores prototype vs implementation per
  viewport (zero missing/extra + anchors ≥95% + tokens ≥95%); `DESIGN_FIDELITY` gates
  `rd:qa-handoff`, not-applicable without a design contract, MISSING refuses.
- **Stack-aware gates** (`26972493`, `bd30f9f6`): `reviewPlan` in the dispatch envelope; `auditPlan`
  adds dimensions per detected stack and **cannot remove** any (`AUDIT_PLAN_REMOVAL_NOT_PERMITTED`,
  `AUDIT_PLAN_BASE_NOT_COVERED`); applies only when the session's dispatch record carries a plan.
- **Race-lane parallelism** (`eb62e745`, `52ebf29a`, `5ddae75f`): read-only parallel diagnosis in
  race-code/race-design/design; `orchestrator-can-do --lane race` hands off at ≥3 subtasks, ≥8 files
  or any risk surface; `--lane fast` refuses overlapping `files[]` and `verify-files` refuses
  actual changes outside the declared union; the main window commits once.
- **Repo-aware slicing** (`0f467968`, `04402c74`): measured gap fixture; bare specifiers resolve
  against the workspace, static/`export … from`/dynamic `import()` all emit edges, and a
  package.json-only coupling gets a named `package-dependency` edge.

## Two invisible defects the work exposed

1. **`reviewerListFor` used the domain `'feat'` while the canonical request type is `'feature'`**,
   so every feature slice selected zero reviewers. It was invisible because the policy was dead code
   — only `isDeprecatedReviewer` was imported at runtime.
2. **The scheduler's import-edge runner dropped every non-relative specifier**
   (`slice-decompose-runners.ts`), and parsed only static imports, so five coupled package pairs all
   landed in one `parallelizableWithinBatch: true` batch with zero DAG edges — even though codegraph
   itself knew the plain-import edge.

## Released as v4.3.7 (2026-11-28)

Commit `06859e47 chore(release): v4.3.7`, tag `v4.3.7`, `publish.yml` run 46147439457 success.
Every exact-version URL was polled until 200 — the registry lagged ~3 minutes and one sub-package
answered before the root did, so a single early check would have read as a failed release:

```
peaks-loop 4.3.7 · shared 0.0.130 · mut 0.1.95 · shared-channel 0.0.98
workspace-runtime 0.0.15 · internal-runtime 0.0.81 · dist-tags.latest = 4.3.7
```

The four-layer `release precheck` was ok on all layers before tagging (rootVsShared, tagCollision,
changesetStaged, workspaceLockstep). Root was bumped **with** all five publishable packages by
`scripts/bump-version.mjs --to 4.3.7` — the 4.3.6 release failed precisely because only the root
was bumped.

## Two long-standing defects fixed in the same release

- **`scan api-surface`**: two bugs. On Windows `path.relative` returns backslashes while the scanner
  filters with `startsWith('src/...')`, so every count was 0 — and the integration test only
  asserted "the counts are integers", which 0 is, so it was fake-green locally. On Linux the scan
  did find files and the pretty-printed envelope (1,101,280 bytes) exceeded `execFileSync`'s default
  1 MiB maxBuffer; ENOBUFS has no numeric status and the harness mapped it to exit 1. Fixed by
  normalising to POSIX separators (the precedent in `orphan-service.ts`), raising the buffer,
  asserting `cli > 0 && service > 0`, and putting stderr into the failure message.
- **Mutation kill rate** 56.2% → 84.3% (threshold 80%): boundary assertions instead of weak
  `toBeDefined`/`toBeTruthy` — epsilon equality, touching/side-by-side/reversed/overlapping pairs,
  whitespace collapse, empty-string/empty-object defaults; 24 remaining mutants are equivalent or
  unreachable and each is named.

## The regression this work introduced, and how CI caught it

`fidelity-static-server` imports `node:http` at module top level and was reached statically from
`_register.ts`, so every command loaded it at startup. The read-only proof replaces `node:http`'s
namespace with a loader hook to prove "no network", so under that proof **every** command died with
`does not provide an export named 'createServer'`. Fixed by dynamic-importing the server only on the
file-prototype branch, with a comment explaining why it must stay lazy. This is the argument for
keeping the readonly proof green: it is the only check that would notice.

## 4.3.8 — the capture-timing defect a real project exposed (2026-11-28)

The user ran `peaks design fidelity` on a real React app: `fail / paired=0 / missing=1`,
`missing-object chunk-workbench actual=absent`, while the attribute was demonstrably in the DOM.
Root cause was not the marker but the **clock**: the capture measured at `load` + webfonts + one
frame, which on any client-rendered app is the empty shell before hydration. `design layout build`
had the same defect on CSR apps and reported no error at all.

Fixed in `0a2a5879` with a bounded readiness gate between navigation and measurement —
`networkidle` (≤5s, timeout continues) → fonts + one frame → (fidelity only) first
`[data-peaks-object]` (≤15s) → mute window (300ms, bound 5s). The marker wait runs **before** the
quiet window on purpose: an unrendered shell is already quiet. Observations are recorded as
`settledMs / markersFound / timedOut` and never hashed, so two reads of one document still
fingerprint the same. A page that never renders a marker still fails, and the failure names how long
it waited.

Released as **v4.3.8** (`618083cd`), publish run 46161753469 success; all six exact-version URLs
verified 200 (`peaks-loop 4.3.8`, shared 0.0.131, mut 0.1.96, shared-channel 0.0.99,
workspace-runtime 0.0.16, internal-runtime 0.0.82), `dist-tags.latest = 4.3.8`.

## Verified at close

Whole-repo gate held with lower ceilings than at start (eslint findings 1663→1658, files over cap
77→76, excess lines 21461→21157); `tests/unit` 829 files / 9264 pass; affected integration suites
green; CI on the release commit success; red-rule and BDD ratchet green.

## Deliberately not done

- Runtime-contract coupling (two packages reading one JSON schema) is not inferable from source; the
  test asserts the residual instead of inventing an edge.
- Fidelity measures geometry and spacing only — color/typography/motion are out of scope and the
  artifact says so; the role assertion is reported but does not gate.
- The real-project calibration of the 95% threshold needs the user's own repository; only the fixture
  has been measured.
- `polyrepo` (true multi-repo) was not touched: this repository has neither `.peaks/polyrepo.json`
  nor submodules, so there is nothing real to test it against.
