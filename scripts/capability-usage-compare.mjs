#!/usr/bin/env node
/**
 * scripts/capability-usage-compare.mjs — the pure comparison behind the capability-usage ratchet.
 *
 * WHY A SEPARATE MODULE: `scripts/audit-capability-usage.mjs` runs its whole scan at import, so
 * no test can read a rule out of it — importing the script walks the tree, prints the report and
 * exits. Everything here is pure in / pure out: no fs, no process, no clock. The script owns the
 * I/O, the baseline file and the exit codes.
 *
 * SET SEMANTICS, NOT MULTISET ARITHMETIC: a name is compared by identity, so a duplicate in
 * either input collapses to one. `added` is the regression — unreferenced now and absent from
 * the baseline. `removed` is informational — present in the baseline and no longer unreferenced
 * (wired, or the command is gone). Both lists are sorted, so a run's output does not depend on
 * input order.
 */

/**
 * Compare two sets of unreferenced command names.
 *
 * @param {readonly string[]} baselineNames the committed baseline's unreferenced names
 * @param {readonly string[]} currentNames the names the audit measured now
 * @returns {{ added: string[], removed: string[] }}
 */
export function compareUnreferenced(baselineNames, currentNames) {
  const baseline = new Set(baselineNames);
  const current = new Set(currentNames);
  const added = [...current].filter((name) => !baseline.has(name)).sort();
  const removed = [...baseline].filter((name) => !current.has(name)).sort();
  return { added, removed };
}
