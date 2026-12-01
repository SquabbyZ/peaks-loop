#!/usr/bin/env node
/**
 * scripts/integration-surface-select.mjs — the pure rule behind the push gate's
 * CLI-surface integration smoke leg (rid-544).
 *
 * WHY THIS EXISTS. Four consecutive main pushes went red in CI because
 * `tests/integration/adapter-dispatch-capability-e2e.test.ts` asserted the CLI
 * usage string `peaks sub-agent dispatch [options] <role>` after rid-509 made the
 * role optional. The pre-push gate ran the unit suite only; the integration job
 * lives in CI, so 16 hours of green local gates hid a red remote.
 *
 * The leg is CONDITIONAL by design: running the integration suite on every push
 * would make the gate expensive enough to be skipped. Exactly two integration
 * files assert a CLI-surface string (the literal `Usage: peaks`), so the rule is
 * "if the diff touches the CLI surface, run the surface-asserting subset".
 *
 * PURE IN / PURE OUT: no `fs`, no `spawn`, no `process`. The runner owns every fs
 * and git fact (it reads the integration files' text and computes the diff), so
 * the rule stays testable and a change to it is an arm rather than a comment.
 *
 * INPUT PATHS ARE GIT-STYLE POSIX PATHS. `git diff --name-only` emits forward
 * slashes on every platform; this module does not normalize separators, and it
 * does not restate the repo's path canonicalizers (`src/shared/path-utils.ts` is
 * TypeScript and is not importable from a plain-node script).
 */

/** A changed file under either prefix means the CLI surface may have moved. */
export const SURFACE_CHANGE_PREFIXES = Object.freeze(['src/cli/', 'tests/integration/']);

/** The literal every surface-asserting integration file contains. */
export const SURFACE_ASSERTION = 'Usage: peaks';

/** Reason codes the runner prints; the tests pin them because they are the log contract. */
export const REASON_NO_SURFACE_CHANGE = 'no-surface-change';
export const REASON_SURFACE_CHANGE = 'surface-change';
export const REASON_NO_SURFACE_ASSERTING_FILE = 'no-surface-asserting-file';

/**
 * Does one git-relative path sit on the CLI surface?
 *
 * @param {string} file
 * @returns {boolean}
 */
export function isSurfaceChange(file) {
  if (typeof file !== 'string') return false;
  return SURFACE_CHANGE_PREFIXES.some((prefix) => file.startsWith(prefix));
}

/**
 * Select the integration files to run for one push.
 *
 * @param {readonly string[]} changedFiles git-relative paths from the pushed diff
 * @param {readonly { path: string, text: string }[]} allIntegrationFiles every
 *   integration test file with its text (the runner reads the text; this rule
 *   must not)
 * @returns {{ selected: string[], reason: string }}
 */
export function selectSurfaceTests(changedFiles, allIntegrationFiles) {
  const changed = Array.isArray(changedFiles) ? changedFiles : [];
  const integration = Array.isArray(allIntegrationFiles) ? allIntegrationFiles : [];

  if (!changed.some(isSurfaceChange)) {
    return { selected: [], reason: REASON_NO_SURFACE_CHANGE };
  }

  const selected = integration
    .filter(
      (file) =>
        file !== null &&
        typeof file === 'object' &&
        typeof file.path === 'string' &&
        typeof file.text === 'string' &&
        file.text.includes(SURFACE_ASSERTION)
    )
    .map((file) => file.path)
    .sort();

  return {
    selected,
    reason: selected.length === 0 ? REASON_NO_SURFACE_ASSERTING_FILE : REASON_SURFACE_CHANGE
  };
}
