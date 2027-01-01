/**
 * Coverage Evidence reader for the istanbul `coverage-summary.json` shape (Fix-6B).
 *
 *   - pure helper module, no side effects beyond FS reads
 *   - reads the istanbul-reporter JSON shape a `--reporter=json-summary` run emits
 *     (the project's instrument is `.husky/coverage-ratchet.mjs`, which emits it)
 *   - resolves a `coverage-summary.json` from a fixed discovery order
 *   - validates per-capability coverage against a `## Capability Mapping` block
 *
 * The module is hermetic: every function takes its inputs explicitly and returns
 * either a typed success result or a typed error code. There is no global state.
 * Throws only when the input shape is structurally malformed (the caller cannot
 * recover by branching on a Result variant); otherwise returns Result<T, Code>.
 *
 * Conventions:
 *   - All paths are POSIX-normalized for JSON safety.
 *   - The summary's per-file keys are project-root-relative POSIX paths
 *     (e.g. `src/services/openspec/openspec-archive-service.ts`).
 *   - Capability mapping `source` field is also project-root-relative, may be
 *     a file (`foo.ts`) or a directory (`src/services/openspec/`).
 *
 * The parser, capability validator and freshness check live in
 * `./coverage-evidence-capability` and `./coverage-evidence-freshness`; their
 * public functions and all types are re-exported here.
 */

import { posix, resolve } from 'node:path';
import { readFile, stat } from 'node:fs/promises';

import { ok, err, type Result } from './artifact-boundary.js';
import type {
  CoverageFileEntry,
  CoverageSummary,
  CoverageSummaryPathError
} from './coverage-evidence-types.js';
import { normalizePath } from '../../shared/path-utils.js';

export type {
  CapabilityCoverageMismatch,
  CapabilityMappingRow,
  CoverageFileEntry,
  CoverageSummary,
  CoverageSummaryPathError,
  CoverageValidation
} from './coverage-evidence-types.js';
export { parseCapabilityMapping } from './coverage-evidence-capability.js';
export {
  resolveCapabilityFiles,
  validateCapabilityCoverage
} from './coverage-evidence-capability.js';
export { findStaleChangeFiles } from './coverage-evidence-freshness.js';

const DEFAULT_DISCOVERY = [
  (root: string) => `${root}/coverage/coverage-summary.json`,
  (root: string) => `${root}/openspec/coverage-summary.json`
];

/**
 * Resolve the path to a coverage-summary.json.
 *
 * Discovery order (per Fix-6B AC1):
 *   1. `explicitPath` (passed via `--coverage-summary`)
 *   2. `<projectRoot>/coverage/coverage-summary.json` (the coverage run's default)
 *   3. `<projectRoot>/openspec/coverage-summary.json` (per-project override)
 *
 * Returns:
 *   - `{ ok: true, value: path }` when the file exists.
 *   - `{ ok: false, error: { code: 'missing', triedPaths } }` otherwise.
 */
export async function resolveCoverageSummaryPath(input: {
  projectRoot: string;
  explicitPath?: string;
}): Promise<Result<string, CoverageSummaryPathError>> {
  const triedPaths: string[] = [];

  if (input.explicitPath !== undefined) {
    const abs = resolve(input.explicitPath);
    triedPaths.push(abs);
    if (await isReadable(abs)) {
      return ok(abs);
    }
    return err({
      code: 'not-readable',
      path: abs,
      message: `Cannot read coverage summary at ${abs}`
    });
  }

  for (const factory of DEFAULT_DISCOVERY) {
    const candidate = factory(toPosix(input.projectRoot));
    triedPaths.push(candidate);
    if (await isReadable(candidate)) {
      return ok(candidate);
    }
  }

  return err({ code: 'missing', triedPaths });
}

function toPosix(p: string): string {
  return normalizePath(p).replace(/\/$/, '');
}

async function isReadable(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Read and parse a coverage-summary.json into a typed `CoverageSummary`.
 *
 * Expected istanbul-reporter shape:
 *
 *     {
 *       "total": { "lines": { "pct": 100, ... }, ... },
 *       "src/foo.ts": { "lines": { "pct": 100, ... }, ... },
 *       ...
 *     }
 *
 * Throws only on structural malformation (caller cannot branch on a Result).
 * The fix-6B gate handles a missing summary via the discovery layer, not here.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asFileEntry(key: string, value: unknown): CoverageFileEntry | null {
  if (!isPlainObject(value)) return null;
  const lines = asMetric(value['lines']);
  const statements = asMetric(value['statements']);
  const functions = asMetric(value['functions']);
  const branches = asMetric(value['branches']);
  if (lines === null || statements === null || functions === null || branches === null) return null;
  const normalizedKey = posix.normalize(normalizePath(key));
  return {
    path: normalizePathSep(normalizedKey),
    relativePath: normalizedKey,
    statements,
    branches,
    functions,
    lines
  };
}

export async function readC8Summary(path: string): Promise<CoverageSummary> {
  const raw = await readFile(path, 'utf8');
  const parsed: unknown = JSON.parse(raw);

  if (!isPlainObject(parsed)) {
    throw new Error(`coverage summary at ${path} is not a JSON object`);
  }

  const files = new Map<string, CoverageFileEntry>();
  for (const [key, value] of Object.entries(parsed)) {
    if (key === 'total') continue;
    const entry = asFileEntry(key, value);
    if (entry !== null) files.set(entry.relativePath, entry);
  }

  const stat_ = await stat(path);
  return {
    path,
    capturedAt: stat_.mtime.toISOString(),
    files
  };
}

function asMetric(input: unknown): { pct: number; covered: number; total: number } | null {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return null;
  const obj = input as Record<string, unknown>;
  const pct = obj['pct'];
  const covered = obj['covered'];
  const total = obj['total'];
  if (typeof pct !== 'number' || typeof covered !== 'number' || typeof total !== 'number')
    return null;
  return { pct, covered, total };
}

function normalizePathSep(p: string): string {
  return normalizePath(p);
}
