/**
 * Reconciliation and repair-report builders for `codegraph-exclude-repair.ts`.
 * Extracted so that module stays under the 300 raw-line cap; every report
 * shape and warning string is unchanged.
 */

import {
  readCodegraphProjectInputs,
  reconcileCodegraphExclude,
  type CodegraphExcludeReconcileResult
} from './codegraph-exclude-reconciler.js';
import { upstreamSupportsPath } from './codegraph-index-integrity.js';
import { resolveCodegraphConfigSource } from './codegraph-project-config.js';
import type { CodegraphConfigRepairOutcome } from './codegraph-config-repair-writer.js';
import type { CodegraphExcludeRepairReport } from './codegraph-exclude-repair-types.js';

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// The config this seam reads and writes is the one the installed upstream
// consults, so the path comes from that one resolver rather than being spelled
// here — see `codegraph-project-config.ts`. Called on failure paths too, which
// is safe: resolving is a probe, not a read, so it names the file even when
// opening it is what failed.
export function configPathOf(projectRoot: string): string {
  return resolveCodegraphConfigSource(projectRoot).configPath;
}

export function emptyRepairReport(warning: string): CodegraphExcludeRepairReport {
  return {
    applied: false,
    rulesRemoved: [],
    filesRecovered: 0,
    configPath: '',
    backupPath: null,
    reindexed: false,
    forcedRebuild: false,
    warning
  };
}

/**
 * Read the project's tracked files + config once and reconcile them. On a read
 * failure returns the warning text instead of throwing (this seam never throws).
 */
export function reconcileProjectInputs(
  projectRoot: string
): { ok: true; reconcile: CodegraphExcludeReconcileResult } | { ok: false; warning: string } {
  try {
    // Read once, in the one place that owns the readers. The config this
    // returns is the one the installed upstream consults, and `exclude` is
    // reconciled against the on-disk list exactly as upstream would apply it.
    const { trackedFiles, config } = readCodegraphProjectInputs(projectRoot);
    return {
      ok: true,
      reconcile: reconcileCodegraphExclude({
        trackedFiles,
        include: config.include,
        exclude: config.exclude,
        admissionModel: config.model,
        // Same oracle as the index axis — see `excludeCandidates`.
        supportsPath: upstreamSupportsPath
      })
    };
  } catch (error) {
    return { ok: false, warning: `codegraph exclude reconcile skipped: ${errorMessage(error)}` };
  }
}

export type RepairBase = Omit<
  CodegraphExcludeRepairReport,
  'reindexed' | 'forcedRebuild' | 'warning'
>;

/** The "nothing written, nothing rebuilt" report. */
export function unchangedRepairReport(projectRoot: string): CodegraphExcludeRepairReport {
  return {
    applied: false,
    rulesRemoved: [],
    filesRecovered: 0,
    configPath: configPathOf(projectRoot),
    backupPath: null,
    reindexed: false,
    forcedRebuild: false,
    warning: null
  };
}

// "2 exclude rule(s) removed" — the trailing half of every degraded-path
// warning above. Written once so the four warnings cannot drift from each
// other.
export function describeRepair(outcome: CodegraphConfigRepairOutcome | null): string {
  if (outcome === null || !outcome.applied) {
    return 'nothing written';
  }

  return `${outcome.removedRules.length} exclude rule(s) removed`;
}
