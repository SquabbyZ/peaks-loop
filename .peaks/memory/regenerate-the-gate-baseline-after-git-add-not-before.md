---
name: regenerate-the-gate-baseline-after-git-add-not-before
description: Regenerate the gate baseline AFTER git add, not before
metadata:
  type: lesson
  sourceArtifact: .peaks/_runtime/2026-11-29-session-5c8e65/txt/handoff.md
---

`.husky/peaks-gate-baseline.mjs` counts the tree through `git ls-files`, so a new file that exists only in the working tree is invisible to it.

**Why:** generating the baseline before staging under-counts `shadow.measuredFiles`, the commit then makes the file tracked, and the whole-tree tests (`file-size-cap.test.ts`, `scope-shadow-coverage.test.ts`) fail AFTER the commit with "N counted file(s) have no row" — requiring a second baseline commit.

**How to apply:** `git add` every changed/new file first, then run the generator, then run the tier suite (`tests/unit/standards tests/unit/lint tests/unit/publish-tag-strict.test.ts tests/unit/spawn-windows-hide-guard.test.ts tests/unit/vitest-concurrency-guard.test.ts`). A baseline diff of only `generatedAt` + `measuredFiles` and no ceiling movement is the expected shape.
