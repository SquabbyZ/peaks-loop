/**
 * Typed shapes for the istanbul `coverage-summary.json` reader and its
 * capability-mapping validation.
 */

export type CoverageSummaryPathError =
  | { code: 'missing'; triedPaths: ReadonlyArray<string> }
  | { code: 'not-readable'; path: string; message: string };

export type CoverageSummary = {
  /** Resolved absolute path to the summary file. */
  path: string;
  /** ISO timestamp of the summary file's mtime. */
  capturedAt: string;
  /** Project-root-relative per-file coverage entries. */
  files: ReadonlyMap<string, CoverageFileEntry>;
};

export type CoverageFileEntry = {
  /** Absolute path the summary entry covers (POSIX). */
  path: string;
  /** Project-root-relative POSIX path (the key the summary uses). */
  relativePath: string;
  statements: { pct: number; covered: number; total: number };
  branches: { pct: number; covered: number; total: number };
  functions: { pct: number; covered: number; total: number };
  lines: { pct: number; covered: number; total: number };
};

/**
 * A single row from the proposal.md `## Capability Mapping` table.
 * Mirror shape of CoverageRequirementRow (Fix-6A) for symmetry.
 */
export type CapabilityMappingRow = {
  /** Capability name (e.g. `quality-gates`). */
  capability: string;
  /** Project-root-relative source path — file or directory. */
  source: string;
  /** Optional test anchor (informational; Fix-6B does not validate). */
  testAnchor?: string;
  /** Source line for diagnostics. */
  line: number;
};

export type CapabilityCoverageMismatch = {
  capability: string;
  source: string;
  failingFiles: ReadonlyArray<{
    path: string;
    actual: {
      statements: number;
      branches: number;
      functions: number;
      lines: number;
    };
    reason: 'below-threshold' | 'missing-from-summary';
  }>;
};

export type CoverageValidation =
  { ok: true } | { ok: false; mismatches: ReadonlyArray<CapabilityCoverageMismatch> };
