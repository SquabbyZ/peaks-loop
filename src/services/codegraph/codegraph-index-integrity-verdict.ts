// src/services/codegraph/codegraph-index-integrity-verdict.ts
//
// The exit codes, strict-mode switch and four-outcome verdict of the codegraph
// index-integrity axis. They left `codegraph-index-integrity.ts` so the
// constants and the single place the outcomes are folded can be imported by the
// renderer and the entry point without a second spelling. Read-only: nothing
// here touches the filesystem.
import type { CodegraphIndexIntegrityReport } from './codegraph-index-integrity-types.js';

/**
 * Exit code `peaks codegraph status` uses when the index itself is
 * incomplete or stale — distinct from `CODEGRAPH_INTEGRITY_EXIT_CODE` (74,
 * the exclude-rule gate) and from `CODEGRAPH_INIT_CONFLICT_EXIT_CODE` (73).
 *
 * Why distinct rather than reusing 74: the two gates have different
 * REMEDIATIONS. 74 means "these `exclude` rules must be dropped", and a CI
 * job keyed on 74 already knows to run `repair-exclude`. 75 means "the
 * index content does not match the repository — a supported tracked file
 * is missing from it, or it holds rows for files that are gone". Folding
 * that into 74 would silently re-point an existing consumer at a different
 * fix. When BOTH gates fire, 74 wins (the exclude gap is the upstream
 * cause; repairing it and rebuilding also clears staleness).
 *
 * NOTE (2026-09-16 policy change): 75 is only reachable in STRICT mode.
 * See `isCodegraphIndexStrictMode`.
 */
export const CODEGRAPH_INDEX_INTEGRITY_EXIT_CODE = 75;

/**
 * Exit code for "the index axis could not be measured at all" — the db is
 * present but unreadable, or its schema no longer has the `files` table
 * (an upstream bump), or `git ls-files` / the config read failed.
 *
 * Distinct from BOTH 0 and 75 on purpose, and it applies in every mode
 * including the advisory default:
 *
 *   - 0 would say "I checked and it is fine". It does not.
 *   - 75 would say "I checked and the index does not cover the
 *     repository", which asserts a measurement that never happened.
 *
 * Why it is not merely advisory (the user's option C covers `gap`, not
 * this): option C exists so that upgrading peaks-loop cannot turn a
 * *healthy* project red — the three downstream triggers it names (a
 * tracked `.mjs`, an un-purged dead row, a deliberately narrowed
 * `include`) are all `gap`-class. "Could not read my own input" is never a
 * healthy-project condition: it requires `.codegraph/codegraph.db` to be
 * present but unreadable, and `.codegraph/` is gitignored, so a downstream
 * CI checkout normally has no index at all and reports `not-applicable`
 * (exit 0, no output). This is the exact failure class
 * `codegraph-exclude-reconciler.ts:76-82` documents as the reason that
 * module exists.
 */
export const CODEGRAPH_INDEX_UNEVALUABLE_EXIT_CODE = 76;

/**
 * The one command that repairs what this axis detects. Exported as a constant
 * rather than spelled out at each site so the human line, the doctor message
 * and the JSON `nextActions` cannot name three different things: the renderer
 * below, the doctor check and the CLI envelope all interpolate this value.
 *
 * It repairs BOTH axes in one run — `include` normalization, `exclude` rule
 * drops against the normalized include, then a FORCED index rebuild (the
 * only upstream path that drops rows for files deleted in an earlier
 * commit; see `CodegraphExcludeRepairOptions.reindex`).
 */
export const CODEGRAPH_REPAIR_INDEX_COMMAND = 'peaks codegraph repair-index --project <root>';

/**
 * Opt-in switch for the user's option C decision (advisory by default,
 * blocking on request). Set `PEAKS_CODEGRAPH_INDEX_STRICT=1` (or `true`)
 * to make a detected index gap block: `status` exits 75 and the doctor
 * check loses its `severity: 'warning'` tag and flips the doctor exit code.
 *
 * Why an environment variable rather than a config key or a CLI flag:
 *
 *   - ONE mechanism covers both consumers. `peaks codegraph status` and
 *     `peaks doctor` are separate command surfaces; a CLI flag would have
 *     to be threaded through the doctor's option plumbing as well, and the
 *     default doctor probe takes no arguments.
 *   - CI is where the need lives, and CI sets environment variables.
 *   - A config key would have to live in the gitignored
 *     `.codegraph/config.json` (upstream's file, which this slice must
 *     never write) — so it would not survive a clone and could not
 *     configure a CI job at all.
 *   - It writes no state, so it does not weaken the read-only contract.
 *
 * Discoverability: the advisory warning text names this variable
 * verbatim, so an operator who wants blocking is told how to get it at
 * the moment they see the finding.
 */
export const CODEGRAPH_INDEX_STRICT_ENV_VAR = 'PEAKS_CODEGRAPH_INDEX_STRICT';

/** True when the project opted in to blocking index-gap verdicts. */
export function isCodegraphIndexStrictMode(
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  return (
    env[CODEGRAPH_INDEX_STRICT_ENV_VAR] === '1' || env[CODEGRAPH_INDEX_STRICT_ENV_VAR] === 'true'
  );
}

/**
 * The four outcomes of the index axis, kept apart so that no consumer
 * that CAN carry four outcomes collapses two:
 *
 *   - `clean`         — measured, nothing wrong.
 *   - `gap`           — measured, the index does not cover the repository.
 *   - `not-evaluated` — the axis was attempted and FAILED (unreadable db,
 *                       schema drift, no git work tree, malformed/missing
 *                       config). The index is NOT known to be fine.
 *   - `not-applicable`— there is no index here at all (no `codegraph.db`):
 *                       the pre-init / dangling state, which is not a defect.
 *
 * `not-evaluated` and `not-applicable` both used to be `null` in the
 * machine envelope, which is how "I could not check" came to be reported
 * identically to "there is nothing to check".
 *
 * SCOPE OF THE CLAIM (narrowed under R12-2 — the earlier wording, "no
 * consumer can collapse two of them", was overbroad). This module keeps
 * all four apart, and so do `peaks codegraph status`'s two channels (the
 * `[FAIL]`/`[WARN]` tags and `indexIntegrityVerdict` + the exit codes 0 /
 * 75 / 76). The DOCTOR does not: its check shape is `{ok, severity?}`
 * (legacy `DoctorCheck`, kept back-compatible on purpose), so
 * `not-evaluated` and an advisory `gap` are BOTH `ok:false,
 * severity:'warning'` and are told apart by message text alone — see
 * `doctor-service/checks/codegraph-index-integrity.ts`. That collapse is
 * recorded, not fixed: neither state reads as `ok:true`, so the invariant
 * this axis exists for ("could not evaluate" must never pass as "verified
 * clean") still holds there, and in the advisory default neither state
 * moves the doctor exit code — so no exit-code consumer is misled by it.
 * Under `PEAKS_CODEGRAPH_INDEX_STRICT=1` the two ARE separated in the
 * machine fields (`severity` survives on `not-evaluated`, is dropped from
 * `gap`), which is pinned by a test.
 */
export type CodegraphIndexIntegrityVerdict = 'clean' | 'gap' | 'not-evaluated' | 'not-applicable';

/**
 * Fold the inspected report (null when there is no index to inspect) and
 * the caught failure (null when nothing threw) into one verdict. This is
 * the single place the four outcomes are distinguished, so a caller
 * cannot re-derive them differently.
 */
export function resolveCodegraphIndexIntegrityVerdict(
  report: CodegraphIndexIntegrityReport | null,
  warning: string | null
): CodegraphIndexIntegrityVerdict {
  if (warning !== null) {
    return 'not-evaluated';
  }
  if (report === null) {
    return 'not-applicable';
  }

  return report.gap ? 'gap' : 'clean';
}

/**
 * The exit code the index axis contributes, or `null` when it
 * contributes none (clean / not-applicable → the caller's exit code is
 * left alone).
 */
export function codegraphIndexIntegrityExitCode(
  verdict: CodegraphIndexIntegrityVerdict,
  strict: boolean
): number | null {
  if (verdict === 'not-evaluated') {
    return CODEGRAPH_INDEX_UNEVALUABLE_EXIT_CODE;
  }
  if (verdict === 'gap' && strict) {
    return CODEGRAPH_INDEX_INTEGRITY_EXIT_CODE;
  }

  return null;
}
