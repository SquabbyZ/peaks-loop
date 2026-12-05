#!/usr/bin/env node
/**
 * `pnpm release:preflight` census leg (F40 / G31).
 *
 * THE DEFECT THIS MOVES EARLIER. The husky gate's per-file ratchet compares a
 * tracked file's FINDINGS against `.peaks/lint/gate-baseline.json`, and its
 * worktree-census leg only sees files the index cannot carry. A source file
 * that is TRACKED but has no baseline row is therefore invisible to both: the
 * baseline was regenerated before the file was staged, so the whole-repo gate
 * goes red from that commit — discovered at push, or worse after the tag.
 *
 * This leg compares the two populations and nothing else: `git ls-files`
 * filtered by the baseline's own `scope.dirs` / `scope.extensions` against the
 * `files` row keys. It runs no test and writes nothing. A new tracked file that
 * no row names (or a row whose file left the tree) is a mismatch and exits 1
 * with both counts and the offending paths; an agree population exits 0.
 *
 * The scope rule is READ from the baseline, not restated here, so this leg
 * cannot measure a different population than the gate it is front-running.
 *
 * SCOPE OF JUDGEMENT: only a repository that carries the baseline is judged.
 * `--project` may name an unrelated project — or the F39 tests a synthetic git
 * fixture — and a baseline it never had must not fail the version check. An
 * ABSENT baseline is a named skip (`skipped: true`, `ok: true`): the
 * population was never measured, so it is not a pass either. A baseline that
 * exists but cannot be read or parsed is still a fail-closed refusal.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type CensusComparison = {
  readonly ok: boolean;
  readonly trackedCount: number;
  readonly baselineCount: number;
  /** Tracked in-scope files the baseline names no row for. */
  readonly entered: readonly string[];
  /** Baseline rows whose file is not in the tracked in-scope population. */
  readonly left: readonly string[];
  /** The population the baseline claim of record names (`scope.silentWarning.scannedFiles`), or null. */
  readonly scannedFiles: number | null;
};

export type CensusVerdict = CensusComparison & {
  /**
   * True when the target repository carries no `.peaks/lint/gate-baseline.json`
   * at all. The census judges a repository that HAS a ratchet; an unrelated
   * project (or a synthetic fixture repository) has nothing to compare, so the
   * leg says so by name and does not block the version check. A SKIP is not a
   * pass claim: `message` names what was not measured.
   */
  readonly skipped: boolean;
  /** Human-readable refusal or skip note (empty when `ok` and not skipped). */
  readonly message: string;
};

type BaselineShape = {
  readonly scope?: { readonly dirs?: unknown; readonly extensions?: unknown };
  readonly files?: unknown;
  readonly scopeClaim?: unknown;
};

const BASELINE_REL = join('.peaks', 'lint', 'gate-baseline.json');
/** The same path with forward slashes, for messages a human reads. */
const BASELINE_LABEL = '.peaks/lint/gate-baseline.json';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function scopeDirsOf(baseline: BaselineShape): string[] {
  const dirs = baseline.scope?.dirs;
  return Array.isArray(dirs) ? dirs.filter((dir): dir is string => typeof dir === 'string') : [];
}

function scopeExtensionsOf(baseline: BaselineShape): string[] {
  const extensions = baseline.scope?.extensions;
  return typeof extensions === 'string'
    ? extensions
        .split(',')
        .map((extension) => extension.trim())
        .filter((extension) => extension.length > 0)
    : [];
}

function scannedFilesOf(baseline: BaselineShape): number | null {
  const scope = baseline.scope as { silentWarning?: unknown } | undefined;
  const record = isRecord(scope?.silentWarning) ? scope.silentWarning : null;
  const scanned = record?.['scannedFiles'];
  return typeof scanned === 'number' && Number.isInteger(scanned) ? scanned : null;
}

/** Every tracked file under the baseline's own scope dirs, as forward-slash relative paths. */
export function readTrackedInScope(projectRoot: string): string[] {
  const baseline = JSON.parse(
    readFileSync(join(projectRoot, BASELINE_REL), 'utf8')
  ) as BaselineShape;
  const dirs = scopeDirsOf(baseline);
  const extensions = scopeExtensionsOf(baseline);
  const codeExt = new RegExp(`\\.(${extensions.join('|')})$`);
  const tracked = execFileSync('git', ['-C', projectRoot, 'ls-files'], {
    encoding: 'utf8',
    windowsHide: true
  })
    .trim()
    .split('\n')
    .filter((file) => file !== '');
  return tracked
    .filter((file) => codeExt.test(file) && dirs.some((dir) => file.startsWith(`${dir}/`)))
    .sort();
}

/**
 * The population comparison, pure. `baseline` is the parsed artifact; a shape
 * with no `files` map cannot answer the question and is refused, never read as
 * "nothing is missing".
 */
export function compareCensus(
  tracked: readonly string[],
  baseline: BaselineShape
): CensusComparison {
  if (!isRecord(baseline.files)) {
    return {
      ok: false,
      trackedCount: tracked.length,
      baselineCount: 0,
      entered: [...tracked].sort(),
      left: [],
      scannedFiles: scannedFilesOf(baseline)
    };
  }
  const baselineFiles = Object.keys(baseline.files).sort();
  const trackedSet = new Set(tracked);
  const baselineSet = new Set(baselineFiles);
  const entered = tracked.filter((file) => !baselineSet.has(file));
  const left = baselineFiles.filter((file) => !trackedSet.has(file));
  return {
    ok: entered.length === 0 && left.length === 0,
    trackedCount: tracked.length,
    baselineCount: baselineFiles.length,
    entered,
    left,
    scannedFiles: scannedFilesOf(baseline)
  };
}

function describeMismatch(result: CensusComparison): string {
  const parts = [`tracked in-scope ${result.trackedCount}, baseline rows ${result.baselineCount}`];
  if (result.entered.length > 0) {
    parts.push(
      `${result.entered.length} tracked file(s) have no baseline row: ${result.entered
        .slice(0, 20)
        .join(', ')}${result.entered.length > 20 ? ` (+${result.entered.length - 20} more)` : ''}`
    );
  }
  if (result.left.length > 0) {
    parts.push(
      `${result.left.length} baseline row(s) name no tracked file: ${result.left
        .slice(0, 20)
        .join(', ')}${result.left.length > 20 ? ` (+${result.left.length - 20} more)` : ''}`
    );
  }
  if (result.scannedFiles !== null && result.scannedFiles !== result.baselineCount) {
    parts.push(
      `the baseline's own scannedFiles claim (${result.scannedFiles}) disagrees with its rows (${result.baselineCount})`
    );
  }
  return parts.join('; ');
}

/**
 * Run the census leg. `tracked` is injectable so a test can drive both states
 * without a repository; production omits it and reads `git ls-files`.
 */
export function runCensusCheck(options: {
  readonly projectRoot: string;
  readonly tracked?: readonly string[];
}): CensusVerdict {
  let baseline: BaselineShape;
  try {
    baseline = JSON.parse(
      readFileSync(join(options.projectRoot, BASELINE_REL), 'utf8')
    ) as BaselineShape;
  } catch (error: unknown) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      // No ratchet in this repository: there is nothing to compare. This is a
      // named SKIP, not a pass (the population was never measured) and not a
      // failure (an unrelated project or a synthetic fixture repository must
      // not be blocked by a baseline it never claimed to have).
      return {
        ok: true,
        skipped: true,
        trackedCount: 0,
        baselineCount: 0,
        entered: [],
        left: [],
        scannedFiles: null,
        message: `no baseline at ${BASELINE_LABEL}; the census was skipped, not measured`
      };
    }
    const reason = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      skipped: false,
      trackedCount: 0,
      baselineCount: 0,
      entered: [],
      left: [],
      scannedFiles: null,
      message: `the baseline at ${BASELINE_LABEL} could not be read (${reason})`
    };
  }
  let tracked: readonly string[];
  if (options.tracked !== undefined) {
    tracked = options.tracked;
  } else {
    try {
      tracked = readTrackedInScope(options.projectRoot);
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        skipped: false,
        trackedCount: 0,
        baselineCount: 0,
        entered: [],
        left: [],
        scannedFiles: scannedFilesOf(baseline),
        message: `git could not enumerate the tracked files (${reason})`
      };
    }
  }
  const comparison = compareCensus(tracked, baseline);
  return {
    ...comparison,
    skipped: false,
    message: comparison.ok ? '' : describeMismatch(comparison)
  };
}
