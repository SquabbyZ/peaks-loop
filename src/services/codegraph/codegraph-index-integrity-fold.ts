// src/services/codegraph/codegraph-index-integrity-fold.ts
//
// The pure fold over already-resolved data for the codegraph index-integrity
// axis: both axes are set differences, so neither can be satisfied by a
// self-consistency assertion. Split out of `codegraph-index-integrity.ts` so the
// entry point stays under the raw-line cap; no input, output or ordering moved.
import { normalizePath } from '../../shared/path-utils.js';
import { filterAdmittedTrackedFiles } from './codegraph-exclude-reconciler.js';
import type {
  CodegraphIndexIntegrityInput,
  CodegraphIndexIntegrityReport
} from './codegraph-index-integrity-types.js';

/**
 * Pure fold over already-resolved data. Both axes are set differences, so
 * neither can be satisfied by a self-consistency assertion: axis ① compares
 * git's tracked set against the `include` matcher, axis ② compares the
 * index's own rows against the filesystem.
 */
export function inspectCodegraphIndexIntegrityFrom(
  input: CodegraphIndexIntegrityInput
): CodegraphIndexIntegrityReport {
  // The `include` filter is a path test, not an extension test, so a file
  // it drops could be dropped for a directory reason rather than an
  // extension reason. Only the extension axis is this gate's business:
  // upstream would not ingest a markdown file either way, and reporting it
  // as a gap would be a false positive.
  const supportedTracked = input.trackedFiles
    .map((file) => normalizePath(file))
    .filter((file) => input.supportsPath(file));

  const includeGap = includeAxisGap(input, supportedTracked);

  const deadRows = input.indexedPaths
    .map((indexedPath) => normalizePath(indexedPath))
    .filter((indexedPath) => !input.pathExists(indexedPath));

  return {
    configPath: input.configPath,
    databasePath: input.databasePath,
    admissionModel: input.admissionModel,
    gap: includeGap.length > 0 || deadRows.length > 0,
    trackedSourceCount: supportedTracked.length,
    admittedTrackedCount: supportedTracked.length - includeGap.length,
    includeGap,
    indexedFileCount: input.indexedPaths.length,
    deadRows
  };
}

// Axis ① — supported tracked files the config's `include` globs do not admit,
// or an empty list when this upstream's `include` CANNOT withhold one.
//
// WHY THE MODEL DECIDES THIS (the 1.6.2 upgrade). 0.7.x's `include` was the
// whitelist that chose what got indexed, so a supported tracked file missing
// from it was a real omission. 1.6.x's `include` is upstream's own "force INTO
// the index even when `.gitignore` would drop it" list, with selection driven
// by `.gitignore` — so an absent list withholds NOTHING. Running the whitelist
// difference against it does not weaken the gate, it INVERTS it: a freshly
// initialised project, with no `codegraph.json` at all, would report every
// supported tracked file as withheld.
//
// The set is emptied rather than the axis deleted, and `admissionModel` rides
// on the report, so "nothing was withheld" and "this list cannot withhold"
// stay told apart — the rule this module already applies to `clean` vs
// `not-applicable` vs `not-evaluated`. The matcher is reused from the exclude
// reconciler (AC6), and is only reached under the model that has a withholding
// list to test.
function includeAxisGap(
  input: CodegraphIndexIntegrityInput,
  supportedTracked: readonly string[]
): readonly string[] {
  if (input.admissionModel === 'force-include') {
    return [];
  }

  const admittedSet = new Set(filterAdmittedTrackedFiles(input.trackedFiles, input.include));

  return supportedTracked.filter((file) => !admittedSet.has(file));
}
