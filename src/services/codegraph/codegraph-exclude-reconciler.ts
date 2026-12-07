// src/services/codegraph/codegraph-exclude-reconciler.ts
//
// The pure reconciliation core. It answers one question:
//
//   "Which git-tracked source files does the codegraph `exclude` list
//    silently block, and which rules must be removed to unblock them?"
//
// Why this exists (the real defect): upstream `@colbymchenry/codegraph`
// ships a 99-entry default `exclude` template matched by *directory
// name* via `picomatch.isMatch(path, pattern, { dot: true })`. Upstream
// `mergeConfig` has no separate override channel — `config.json`'s
// `exclude` array replaces the defaults wholesale — so any default rule
// whose directory name collides with real source silently drops tracked
// files from the index while `peaks codegraph status` still reports
// `[OK] Index is up to date`. This repo has five such rules:
// `**` + `/artifacts/**`, `**` + `/release/**`, `**` + `/vendor/**`,
// `**` + `/bin/**`, `**` + `/publish/**`.
//
// Scope of this module:
//   - PURE: `reconcileCodegraphExclude` takes already-resolved data and
//     computes violations + the rules to remove. No fs, no spawn.
//   - The glob matcher lives in `codegraph-exclude-glob.ts`; the
//     boundary-reading helpers live in `codegraph-exclude-config-read.ts`.
//     Both are re-exported here, so importers that name this module keep
//     resolving unchanged.
//
// It is deliberately generic: no hardcoded rule list. Any rule that
// blocks a tracked source file is caught by the same logic, in this
// repo or any other.

import { normalizePath } from '../../shared/path-utils.js';
import { compileRules } from './codegraph-exclude-glob.js';
import { readCodegraphExcludeConfig, readTrackedFiles } from './codegraph-exclude-config-read.js';
import type { CodegraphConfigModel } from './codegraph-project-config.js';

export {
  compileCodegraphGlobs,
  matchesCodegraphGlob,
  type CompiledCodegraphGlobs
} from './codegraph-exclude-glob.js';
export {
  assertStringArray,
  optionalStringArray,
  readCodegraphConfigFrom,
  readCodegraphExcludeConfig,
  readCodegraphProjectInputs,
  readTrackedFiles,
  resolveSharedConfig,
  resolveSharedTrackedFiles,
  type CodegraphExcludeConfig,
  type CodegraphProjectInputs,
  type ReadCodegraphExcludeConfig,
  type ReadTrackedFiles
} from './codegraph-exclude-config-read.js';

// ─────────────────────────────────────────────────────────────────────
// Pure reconciliation
// ─────────────────────────────────────────────────────────────────────

export type CodegraphExcludeReconcileInput = {
  // Project-relative paths of git-tracked files (`git ls-files`), in
  // any order. Windows separators are tolerated and normalized.
  readonly trackedFiles: readonly string[];
  // The codegraph config's `include` globs.
  readonly include: readonly string[];
  // The codegraph config's `exclude` globs.
  readonly exclude: readonly string[];
  // How this upstream's `include` list relates to being indexed — the
  // SAME model the index axis uses (`codegraph-project-config.ts`).
  // REQUIRED rather than defaulted: defaulting to the whitelist model
  // would reproduce, silently, the defect this parameter exists to
  // remove — an exclude gate that admits no candidate at all.
  readonly admissionModel: CodegraphConfigModel;
  // "Would upstream's extractor ingest this path". Consulted only under
  // `force-include`, where `include` cannot decide admission and the
  // extractor's own extension decision is the only remaining answer to
  // "could this rule cost the index a file". Injected rather than
  // imported so this module does not depend on the index axis that
  // already depends on IT.
  readonly supportsPath?: ((filePath: string) => boolean) | undefined;
};

// The tracked files an `exclude` rule can actually cost the index, per model.
//
// WHY THIS IS MODEL-DEPENDENT (the 1.6.2 defect). A rule that only blocks files
// upstream would not ingest is harmless, so the reconciler always pre-filtered
// the tracked list — with the config's `include` globs, which is right only
// when `include` IS the whitelist (0.7.x). Under 1.6.x selection is
// `.gitignore`-driven and `include` can only force files IN, so an absent
// list admits NOTHING: the candidate set came out empty, no rule could ever be
// a violation, and the gate reported clean on every 1.6.x project while its own
// `exclude` rules silently dropped tracked source. `force-include` answers
// the same question with upstream's own extractor decision — the oracle the
// index axis uses — so both axes agree on what upstream would ingest.
//
// `supportsPath` omitted keeps every tracked file: a caller with no oracle
// reports MORE, never less, so the failure direction is a reviewable false
// positive rather than a silent pass.
function excludeCandidates(input: CodegraphExcludeReconcileInput): readonly string[] {
  if (input.admissionModel !== 'force-include') {
    return filterAdmittedTrackedFiles(input.trackedFiles, input.include);
  }

  const supportsPath = input.supportsPath;
  if (supportsPath === undefined) {
    return input.trackedFiles.map((file) => normalizePath(file));
  }

  return input.trackedFiles.map((file) => normalizePath(file)).filter((file) => supportsPath(file));
}

export type CodegraphExcludeViolation = {
  // Normalized project-relative path of the blocked tracked file.
  readonly path: string;
  // The single `exclude` rule that matched `path`.
  readonly matchedRule: string;
};

export type CodegraphExcludeReconcileResult = {
  // One entry per (file, rule) pair, in `trackedFiles` order with rules
  // in `exclude` order. A file blocked by two rules produces two
  // entries — `excludedTrackedCount` is the count of DISTINCT files.
  readonly violations: readonly CodegraphExcludeViolation[];
  // Rules to drop from `exclude`, in their original config order. A
  // rule is listed ONLY when it actually blocks at least one tracked
  // source file, so blanket-but-harmless rules (`node_modules`, `dist`)
  // are never touched. Applying the removal makes a re-run return an
  // empty list — the operation is idempotent.
  readonly rulesToRemove: readonly string[];
  // Tracked files that pass the `include` filter at all.
  readonly trackedSourceCount: number;
  // Distinct tracked source files blocked by at least one rule.
  readonly excludedTrackedCount: number;
};

// The project-relative paths of the tracked files the config's `include`
// globs admit, normalized. This is the ONE place the "would the index
// ingest this path" question is answered, so this reconciler and the
// index-integrity inspector cannot drift apart on glob semantics: the
// `include`-axis gap is computed as a set difference against exactly the
// set this function returns.
//
// Pure: no fs, no spawn, no clock. Compiling per rule (not per file x
// rule) keeps it linear in the number of tracked files.
//
// Unmatchable `include` entries are dropped before compiling (see
// `isUnmatchableRule`). An empty `include` entry admits nothing, which is
// the same verdict as an explicitly empty `include` list.
export function filterAdmittedTrackedFiles(
  trackedFiles: readonly string[],
  include: readonly string[]
): readonly string[] {
  const includeRules = compileRules(include);
  const admitted: string[] = [];

  for (const candidate of trackedFiles) {
    const normalizedPath = normalizePath(candidate);

    if (includeRules.some((rule) => rule.match(normalizedPath))) {
      admitted.push(normalizedPath);
    }
  }

  return admitted;
}

// Reconcile the codegraph `exclude` list against the set of git-tracked
// source files. Pure: no fs, no spawn, no clock.
//
// The `include` filter runs first: a rule that only blocks files the
// index would not ingest anyway (e.g. a markdown-only rule) is not a
// violation and is not removed.
export function reconcileCodegraphExclude(
  input: CodegraphExcludeReconcileInput
): CodegraphExcludeReconcileResult {
  // Unmatchable rules are dropped from BOTH lists before compiling — see
  // `isUnmatchableRule`. An empty `include` entry admits nothing, which
  // is the same verdict as an explicitly empty `include` list, so it
  // needs no special case here.
  const excludeRules = compileRules(input.exclude);
  const trackedSourceFiles = excludeCandidates(input);

  const violations: CodegraphExcludeViolation[] = [];
  const offendingRules = new Set<string>();
  const blockedFiles = new Set<string>();

  for (const path of trackedSourceFiles) {
    for (const rule of excludeRules) {
      if (!rule.match(path)) {
        continue;
      }

      violations.push({ path, matchedRule: rule.pattern });
      offendingRules.add(rule.pattern);
      blockedFiles.add(path);
    }
  }

  return {
    violations,
    rulesToRemove: input.exclude.filter((pattern) => offendingRules.has(pattern)),
    trackedSourceCount: trackedSourceFiles.length,
    excludedTrackedCount: blockedFiles.size
  };
}

// Read-only entry point: resolve the project's tracked files + codegraph
// config from disk and reconcile them. S2's repair path consumes this
// result and writes the reduced `exclude` list back; S1 only computes.
export function reconcileCodegraphExcludeFromProject(
  projectRoot: string,
  supportsPath?: (filePath: string) => boolean
): CodegraphExcludeReconcileResult {
  const trackedFiles = readTrackedFiles(projectRoot);
  const config = readCodegraphExcludeConfig(projectRoot);

  return reconcileCodegraphExclude({
    trackedFiles,
    include: config.include,
    exclude: config.exclude,
    admissionModel: config.model,
    supportsPath
  });
}
