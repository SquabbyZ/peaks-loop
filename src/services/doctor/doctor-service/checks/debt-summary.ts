/**
 * Check: the pre-existing debt budget (`build:debt-summary`).
 *
 * Read-only. The numbers come off the artifact the gate already ratchets
 * (`.peaks/lint/gate-baseline.json`), so `peaks doctor` never runs a second
 * lint. File-size totals re-sum the artifact's own `ceilings` (enforced scope)
 * and `shadow` (the remainder); the ESLint numbers are `ceilings`, the tolerated
 * budget. The top over-cap paths and the live gated count are a read-only scope
 * walk that reads and counts files the way `file-size-policy` says, and report
 * `unmeasured` when it cannot finish — a number nobody read is never 0.
 *
 * WHY A WARNING, NOT A FAILURE. The repository carries a large accepted debt
 * (over-cap files and tolerated findings). This check makes that budget
 * visible and ratchets it: a measured count above its published ceiling fails;
 * everything within the ceiling reports as a warning and leaves the doctor
 * exit code alone. Refactoring the accepted debt is a separate, deliberate
 * slice, not something `peaks doctor` triggers.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { getErrorMessage } from 'peaks-loop-shared/result';

import {
  FILE_SIZE_SCOPE_DIRS,
  countRawLines,
  fileSizeCapFor,
  isPolicyMeasuredFile
} from '../../../scan/file-size-policy.js';
import type {
  DebtMetric,
  DebtSummaryReading,
  DoctorCheck,
  DoctorCheckPlugin,
  DoctorContext,
  OverCapPath
} from '../types.js';

export const DEBT_SUMMARY_ID = 'build:debt-summary';

/** The artifact the push gate ratchets; the only input this check reads for the counts. */
export const DEBT_ARTIFACT_REL = '.peaks/lint/gate-baseline.json';

const TOP_LIMIT = 5;
/** Build output and dependencies are not the measured tree. */
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'coverage']);

/** A JSON object field, or an empty object when the field is missing or not an object. */
function objectField(value: unknown, key: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return {};
  const field = (value as Record<string, unknown>)[key];
  return typeof field === 'object' && field !== null ? (field as Record<string, unknown>) : {};
}

/** An integer metric, or the literal `'unmeasured'` — never a coerced 0. */
function metric(value: unknown): DebtMetric {
  return typeof value === 'number' && Number.isInteger(value) ? value : 'unmeasured';
}

/**
 * The over-cap files in the policy scope, read from disk. A failed read
 * propagates: the caller turns it into `unmeasured` rather than a partial
 * list that would read as the whole census.
 */
function measureOverCap(projectRoot: string, dir = '', out: OverCapPath[] = []): OverCapPath[] {
  for (const entry of readdirSync(join(projectRoot, dir), { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const rel = dir === '' ? entry.name : `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) measureOverCap(projectRoot, rel, out);
      continue;
    }
    if (!entry.isFile() || !isPolicyMeasuredFile(rel)) continue;
    const lines = countRawLines(readFileSync(join(projectRoot, rel), 'utf8'));
    const cap = fileSizeCapFor(rel);
    if (lines > cap) out.push({ path: rel, excessLines: lines - cap });
  }
  return out;
}

/** The enforced scope the artifact's ceiling describes: `src/**` and `packages/<name>/src/**`. */
const isGatedPath = (path: string): boolean =>
  path.startsWith('src/') || /^packages\/[^/]+\/src\//.test(path);

type ScopeMeasurement = {
  readonly top: ReadonlyArray<OverCapPath>;
  readonly gatedOverCap: number;
};

function measureScope(projectRoot: string): ScopeMeasurement | 'unmeasured' {
  try {
    const entries: OverCapPath[] = [];
    for (const dir of FILE_SIZE_SCOPE_DIRS) {
      // A project that simply has no `scripts/` (or `packages/`) is empty here, not unmeasured.
      if (existsSync(join(projectRoot, dir))) measureOverCap(projectRoot, dir, entries);
    }
    return {
      top: entries.sort((a, b) => b.excessLines - a.excessLines).slice(0, TOP_LIMIT),
      gatedOverCap: entries.filter((entry) => isGatedPath(entry.path)).length
    };
  } catch {
    return 'unmeasured';
  }
}

/** The artifact's counts, or a reading that names every unread number. */
export function readDebtSummary(projectRoot: string): DebtSummaryReading {
  const unmeasured: DebtSummaryReading = {
    artifact: DEBT_ARTIFACT_REL,
    readable: false,
    fileSizeOverCap: 'unmeasured',
    fileSizeExcessLines: 'unmeasured',
    eslintFindings: 'unmeasured',
    eslintErrors: 'unmeasured',
    measuredFileSizeOverCap: 'unmeasured',
    topOverCapPaths: 'unmeasured',
    ceilings: {
      fileSizeOverCap: 'unmeasured',
      fileSizeExcessLines: 'unmeasured',
      eslintFindings: 'unmeasured',
      eslintErrors: 'unmeasured'
    }
  };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(join(projectRoot, DEBT_ARTIFACT_REL), 'utf8'));
  } catch {
    return unmeasured;
  }
  const shadow = objectField(parsed, 'shadow');
  const ceilings = objectField(parsed, 'ceilings');
  const scope = measureScope(projectRoot);
  return {
    artifact: DEBT_ARTIFACT_REL,
    readable: true,
    fileSizeOverCap: add(metric(ceilings.fileSizeOverCap), metric(shadow.fileSizeOverCap)),
    fileSizeExcessLines: add(
      metric(ceilings.fileSizeExcessLines),
      metric(shadow.fileSizeExcessLines)
    ),
    eslintFindings: metric(ceilings.eslintFindings),
    eslintErrors: metric(ceilings.eslintErrors),
    measuredFileSizeOverCap: scope === 'unmeasured' ? 'unmeasured' : scope.gatedOverCap,
    topOverCapPaths: scope === 'unmeasured' ? 'unmeasured' : scope.top,
    ceilings: {
      fileSizeOverCap: metric(ceilings.fileSizeOverCap),
      fileSizeExcessLines: metric(ceilings.fileSizeExcessLines),
      eslintFindings: metric(ceilings.eslintFindings),
      eslintErrors: metric(ceilings.eslintErrors)
    }
  };
}

/** Two counts summed, or `unmeasured` when either side was not read. */
function add(left: DebtMetric, right: DebtMetric): DebtMetric {
  return typeof left === 'number' && typeof right === 'number' ? left + right : 'unmeasured';
}

/**
 * The live gated count above the published ceiling. This is the no-new-debt
 * ratchet: a new over-cap file in the enforced scope fails the check. ESLint
 * has no live count here because that would be a second lint run; its numbers
 * are the artifact's tolerated budget.
 */
function raisedCeilings(reading: DebtSummaryReading): string[] {
  const current = reading.measuredFileSizeOverCap;
  const ceiling = reading.ceilings.fileSizeOverCap;
  if (typeof current === 'number' && typeof ceiling === 'number' && current > ceiling) {
    return [`file-size over-cap ${current} > ceiling ${ceiling}`];
  }
  return [];
}

const show = (value: DebtMetric, label: string): string =>
  value === 'unmeasured' ? `${label} unmeasured` : String(value);

function describe(reading: DebtSummaryReading): string {
  const top =
    reading.topOverCapPaths === 'unmeasured'
      ? 'top over-cap paths unmeasured'
      : reading.topOverCapPaths.length === 0
        ? 'no over-cap paths measured'
        : `top over-cap: ${reading.topOverCapPaths
            .slice(0, TOP_LIMIT)
            .map((entry) => `${entry.path} (+${entry.excessLines})`)
            .join(', ')}`;
  return (
    `Debt budget from ${reading.artifact}: ` +
    `${show(reading.fileSizeOverCap, 'file-size over-cap')} file(s) over cap / ` +
    `${show(reading.fileSizeExcessLines, 'excess lines')} excess lines; ` +
    `ESLint ${show(reading.eslintFindings, 'findings')} findings / ` +
    `${show(reading.eslintErrors, 'errors')} errors tolerated; ` +
    `gated over-cap ${show(reading.measuredFileSizeOverCap, 'count')} ` +
    `vs ceiling ${show(reading.ceilings.fileSizeOverCap, 'file-size')}; ${top}. ` +
    'Pre-existing debt is a visible budget, not something this check refactors; ' +
    'only a live gated count above its published ceiling fails.'
  );
}

function run(context: DoctorContext): readonly DoctorCheck[] {
  const probe = context.options.debtSummaryProbe ?? (() => readDebtSummary(context.resolvedL3Root));
  let reading: DebtSummaryReading;
  try {
    reading = probe();
  } catch (error) {
    return [
      {
        id: DEBT_SUMMARY_ID,
        ok: true,
        message: `Debt budget unmeasured: the probe failed (${getErrorMessage(error)}); no count is reported as 0 for a number nobody read.`
      }
    ];
  }
  if (!reading.readable) {
    return [
      {
        id: DEBT_SUMMARY_ID,
        ok: true,
        message: `Debt budget unmeasured: ${reading.artifact} is absent or unreadable; no count is reported as 0 for a number nobody read.`
      }
    ];
  }
  const raised = raisedCeilings(reading);
  if (raised.length > 0) {
    return [
      {
        id: DEBT_SUMMARY_ID,
        ok: false,
        message: `Debt ceiling raised: ${raised.join('; ')}. ${describe(reading)}`
      }
    ];
  }
  return [{ id: DEBT_SUMMARY_ID, ok: false, severity: 'warning', message: describe(reading) }];
}

export const check: DoctorCheckPlugin = {
  name: 'debt-summary',
  run
};
