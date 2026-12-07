// src/services/codegraph/codegraph-index-integrity.ts
//
// integrity report for the two index defects the exclude gate cannot see.
// Shared by `peaks codegraph status` and the
// `capability:codegraph-index-integrity` doctor check.
//
// The exclude gate (`codegraph-exclude-integrity.ts`) answers "do the
// config's `exclude` rules block a tracked source file". It runs the
// `include` filter FIRST and only reconciles `exclude` against the
// survivors, and it never looks at the index contents. So two classes of
// defect are structurally invisible to it:
//
//   ① INCLUDE-AXIS GAP — a git-tracked file whose extension the upstream
//     extractor supports, but which the config's `include` globs do not
//     admit, is silently absent from the index. Upstream's default
//     `include` template has no `**/*.mjs` / `**/*.cjs`, so every `.mjs`
//     in a repo is dropped while `status` still says the index is fine.
//
//     THIS AXIS IS MODEL-DEPENDENT (1.6.2 upgrade). The paragraph above is the
//     0.7.x config model, where `include` was the whitelist that chose what
//     got indexed. 1.6.x inverted it — see `codegraph-project-config.ts` — and
//     there the axis has no set difference to compute. Which of the two is in
//     force is probed from the installed upstream and reported as
//     `admissionModel`, never assumed.
//
//   ② STALENESS — the index holds `files` rows for paths that no longer
//     exist on disk (deleted or renamed upstream). Incremental `index`
//     never deletes them, so the graph keeps answering about files that
//     are gone.
//
// Both are DETECTION ONLY here. Repair is slice-002; this module NEVER
// writes `.codegraph/config.json` and never invokes the upstream binary.
// Its only IO is: read git's tracked-file list, read the config, read the
// index's `files` table, and probe path existence.
//
// "Read-only" is exact, not approximate: the index db is opened
// `readonly: true` and its bytes/mtime are never written, but a read-only
// open of a WAL database still creates/updates SQLite's own
// `codegraph.db-shm` / `codegraph.db-wal` sidecars in `.codegraph/`
// (gitignored, untracked, and required by SQLite itself). See
// `readIndexedFilePaths`.
//
// SEVERITY (user decision 2026-09-16, option C): a detected gap is
// ADVISORY by default — it reports as a warning and the command exits 0,
// so upgrading peaks-loop cannot red-light a downstream project's CI. A
// project may opt in to blocking with `PEAKS_CODEGRAPH_INDEX_STRICT=1`.
// "Could not evaluate" is NOT advisory: it has its own exit code, because
// a gate that cannot read its input must never report "fine".
//
// Genericity (binding): no hardcoded extension list, no hardcoded rule
// names, no project-specific paths. "Which files would upstream ingest" is
// answered by calling upstream's OWN `detectLanguage` + `isLanguageSupported`
// — the same two functions `extraction/index.js` calls — so this gate
// tracks upstream instead of drifting from a list we would have to maintain.

import { join } from 'node:path';

import { CODEGRAPH_DB_NAME, CODEGRAPH_DIR_NAME } from './codegraph-service.js';
import {
  resolveSharedConfig,
  resolveSharedTrackedFiles,
  type ReadCodegraphExcludeConfig,
  type ReadTrackedFiles
} from './codegraph-exclude-reconciler.js';
import { inspectCodegraphIndexIntegrityFrom } from './codegraph-index-integrity-fold.js';
import {
  createCodegraphIndexPathExists,
  readIndexedFilePaths
} from './codegraph-index-integrity-io.js';
import { upstreamSupportsPath } from './codegraph-index-integrity-oracle.js';
import type {
  CodegraphIndexIntegrityInput,
  CodegraphIndexIntegrityReport
} from './codegraph-index-integrity-types.js';

// Every existing export stays resolvable from THIS module, so no importer
// outside the file changes: the constants and verdict live in `-verdict.ts`,
// the fold in `-fold.ts`, the oracle in `-oracle.ts`, the adapters in `-io.ts`
// and the renderer in `-render.ts`.
export {
  CODEGRAPH_INDEX_INTEGRITY_EXIT_CODE,
  CODEGRAPH_INDEX_UNEVALUABLE_EXIT_CODE,
  CODEGRAPH_REPAIR_INDEX_COMMAND,
  CODEGRAPH_INDEX_STRICT_ENV_VAR,
  isCodegraphIndexStrictMode,
  resolveCodegraphIndexIntegrityVerdict,
  codegraphIndexIntegrityExitCode
} from './codegraph-index-integrity-verdict.js';
export type { CodegraphIndexIntegrityVerdict } from './codegraph-index-integrity-verdict.js';
export type { CodegraphIndexIntegrityInput, CodegraphIndexIntegrityReport };
export { inspectCodegraphIndexIntegrityFrom, upstreamSupportsPath, createCodegraphIndexPathExists };
export { renderCodegraphIndexIntegrityLines } from './codegraph-index-integrity-render.js';

/**
 * Injection seam for `inspectCodegraphIndexIntegrity`.
 *
 * `trackedFiles` / `config` are the ALREADY-READ shared inputs (perf audit
 * F1) — the CLI reads them once and hands the same values to both codegraph
 * axes, so the `git ls-files` spawn, the config read and the `include`
 * glob compilation happen once per command instead of twice. They are
 * values, not reader functions, because that is what the caller has: the
 * read has already happened by the time either axis runs.
 *
 * Both are READ-MARKED (code review R4-1): only a value returned by the
 * readers is admissible. An explicit `[]` — which the seam used to accept
 * and which silently meant "nothing is tracked", erasing every include-gap
 * — is now a compile error and a run-time throw. `undefined`/omitted still
 * means "read it yourself", exactly as before.
 *
 * The three remaining fields are genuine per-call adapters, used by tests
 * to drive the fold without touching a real db or the real oracle.
 */
export type CodegraphIndexIntegrityDeps = {
  readonly trackedFiles?: ReadTrackedFiles | undefined;
  readonly config?: ReadCodegraphExcludeConfig | undefined;
  readonly readIndexedPaths?: (projectRoot: string) => readonly string[];
  readonly supportsPath?: (filePath: string) => boolean;
  readonly pathExists?: (projectRoot: string, projectRelativePath: string) => boolean;
};

/**
 * Read-only entry point: resolve git's tracked files, the config's
 * `include` globs and the index's own rows from disk, then fold them into
 * one report. Throws (never silently degrades) when the project is not a
 * git work tree, the config is missing/malformed, or the index is absent —
 * callers that must stay alive (`status`, doctor) catch and surface it.
 */
export function inspectCodegraphIndexIntegrity(
  projectRoot: string,
  deps: CodegraphIndexIntegrityDeps = {}
): CodegraphIndexIntegrityReport {
  const readIndexed = deps.readIndexedPaths ?? readIndexedFilePaths;
  const supports = deps.supportsPath ?? upstreamSupportsPath;
  // Perf audit F1/D2: one bounded resolver per call, so the directory
  // listings are shared by every row of THIS inspection and are re-read by
  // the next one. A caller that injects `pathExists` keeps its own.
  const exists = deps.pathExists ?? createCodegraphIndexPathExists();

  // Already-read inputs win; otherwise read them here exactly as before.
  // (A caller that also runs the exclude axis should pass
  // `readCodegraphProjectInputs(projectRoot)` to both — see the deps type.)
  // Only a read-marked value can win: an unmarked one throws here rather
  // than being mistaken for a real read (code review R4-1).
  const config = resolveSharedConfig(deps.config, projectRoot);
  const trackedFiles = resolveSharedTrackedFiles(deps.trackedFiles, projectRoot);

  return inspectCodegraphIndexIntegrityFrom({
    // Both come off the config value, so the file this report NAMES is the
    // file that was READ and the model that judgement used is the model that
    // resolved it — no consumer re-derives either.
    configPath: config.configPath,
    databasePath: join(projectRoot, CODEGRAPH_DIR_NAME, CODEGRAPH_DB_NAME),
    trackedFiles,
    include: config.include,
    admissionModel: config.model,
    indexedPaths: readIndexed(projectRoot),
    supportsPath: supports,
    pathExists: (projectRelativePath) => exists(projectRoot, projectRelativePath)
  });
}
