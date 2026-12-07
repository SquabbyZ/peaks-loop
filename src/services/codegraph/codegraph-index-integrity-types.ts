// src/services/codegraph/codegraph-index-integrity-types.ts
//
// The report and input shapes of the codegraph index-integrity axis. They left
// `codegraph-index-integrity.ts` so the pure fold, the read-only entry point and
// the human renderer can share one declaration without living in a module that
// is past the raw-line cap. Nothing here reads a file or spawns a process.
import type { CodegraphConfigModel } from './codegraph-project-config.js';

export type CodegraphIndexIntegrityReport = {
  /** Absolute path of the inspected config file — see `codegraph-project-config.ts`. */
  readonly configPath: string;
  /** Absolute path of the inspected index database. */
  readonly databasePath: string;
  /**
   * Which config model the include axis was evaluated under. Reported rather
   * than implied, because it decides whether an empty `includeGap` means
   * "measured, nothing withheld" or "this upstream's include list cannot
   * withhold anything" — two different claims that must not read alike.
   */
  readonly admissionModel: CodegraphConfigModel;
  /** True when either axis is non-empty. `[OK]` must not be printed then. */
  readonly gap: boolean;
  /** Git-tracked files upstream's extractor would ingest (any extension). */
  readonly trackedSourceCount: number;
  /** Of those, the ones the config's `include` globs admit. */
  readonly admittedTrackedCount: number;
  /** Class ① — supported tracked files `include` does not admit. */
  readonly includeGap: readonly string[];
  /** Rows in the index's `files` table. */
  readonly indexedFileCount: number;
  readonly deadRows: readonly string[];
};

/**
 * Everything `inspectCodegraphIndexIntegrityFrom` needs, already resolved.
 * Pure input: no fs, no spawn, no clock — the adapters below supply it.
 */
export type CodegraphIndexIntegrityInput = {
  readonly configPath: string;
  readonly databasePath: string;
  readonly trackedFiles: readonly string[];
  /** The config's `include` globs. Only consulted under `include-whitelist`. */
  readonly include: readonly string[];
  /** How this upstream's config treats `include` — see `codegraph-project-config.ts`. */
  readonly admissionModel: CodegraphConfigModel;
  /** Project-relative paths carried by the index's `files` table. */
  readonly indexedPaths: readonly string[];
  /** True when upstream's extractor supports `filePath`'s language. */
  readonly supportsPath: (filePath: string) => boolean;
  /** True when a project-relative index path still exists on disk. */
  readonly pathExists: (projectRelativePath: string) => boolean;
};
