// scripts/lint/lint-ratchet.mjs
//
// The ONE decision `pnpm lint` makes in its default mode: judge the measured
// eslint verdicts against the same per-file baseline table `.husky/gate` uses,
// and turn the verdict into an exit code.
//
// THERE IS NO SECOND COMPARATOR HERE. `judgeFindingsTable` is the gate's own
// rule (".husky/gate/findings-table.mjs"): a named file may hold at most what
// its row names, a file the table does not name may hold none, and a row may
// only shrink. `pnpm lint` reusing it is what makes "the number I see is the
// number the gate sees" true by construction; a local comparison would drift
// the first time the gate's rule changed.
//
// Split out of `run-lint.mjs` so `tests/unit/lint/` can drive the decision with
// a synthetic measurement — no eslint run, no injected file in the real tree —
// and still exercise the exact function the entry point calls.

import { findingsTableLines, judgeFindingsTable } from '../../.husky/gate/findings-table.mjs';

/**
 * Evaluate a measured file map against the baseline's per-file rows.
 *
 * `measured` is a `Map<repoRelativePath, verdict>` in the shape `runEslint`
 * produces; `table` is `baseline.files`. Returns the exit code the entry point
 * should use, the failures (already sentence-shaped by the gate), the gate's
 * own informational lines, and the derived totals.
 */
export function evaluateRatchet({ measured, table }) {
  const result = judgeFindingsTable({ measured, table });
  return {
    exitCode: result.failures.length === 0 ? 0 : 1,
    failures: result.failures,
    lines: findingsTableLines(result),
    totals: result.totals
  };
}
