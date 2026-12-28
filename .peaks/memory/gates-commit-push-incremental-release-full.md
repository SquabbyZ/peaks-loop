---
name: gates-commit-push-incremental-release-full
description: Commit/push gates check the diff only; full baseline + full suite run once at release
metadata:
  type: decision
  sourceArtifact: .peaks/_runtime/2026-12-28-session-969edb/dispatch/handoff-v03-spec.md
---

Owner decision 2026-12-28: commit and push gates do diff-related incremental checks only; the full check runs once at release.

- **commit**: `.husky/pre-commit` runs `peaks-gate.mjs staged` — staged files only (new file must be clean; touched file may not get worse).
- **push**: `.husky/pre-push` runs the format set ratchet, the `changed`-mode per-file lint ratchet, and `pnpm test:changed`. Since slice v0.3, `test:changed` no longer unions the whole-tree guard tier (`tests/unit/standards/`, `tests/unit/lint/`, root `tests/unit/*.test.ts`) into every subset: the guards run only when the diff triggers R1 (baseline content moved → lint + standards), R2 (A/D/R/C file-set change → standards), R3 (`src/services/scan/file-size-policy.ts` → standards), or the unmapped/config full-suite fallback.
- **new tracked files during development**: run `node .husky/peaks-gate-baseline.mjs --add-new-files` (v0.3 fast path: measures only files missing from the artifact; measured ~14 s vs ~11 min for the full regeneration). It appends rows/counts, never raises a ceiling (a new gated file with any finding, narrative comment, swallow, or over-cap size is refused), and refuses deletions — deletions need the full regeneration. After it runs, `scope-shadow-coverage` / `file-size-cap` census guards stay green.
- **release only**: `pnpm release:full` = full baseline regeneration → whole-repo lint ratchet (`peaks-gate.mjs repo`) → full test suite (`pnpm test:full`). `pnpm release:preflight` blocks a release when a tracked in-scope file has no baseline row. On a 12-core host use `PEAKS_BASELINE_ESLINT_CONCURRENCY=4` for the full regeneration.

Do NOT run the full baseline regeneration or the whole-tree tier per slice; use `peaks-gate.mjs staged` + the changed tests + targeted suites.
