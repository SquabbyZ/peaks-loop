/**
 * The read-only after-window readiness probe: resolve the window start from the
 * policy file's landing commit, rescore it through the same evaluation
 * `benchmark measure` runs, and report readiness. It writes nothing; `skill
 * presence` runs the fail-soft wrapper so a broken probe never fails the read.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { selectedBenchmarkPath } from '../dispatch/rd-dispatch-policy-block.js';
import { getSessionIdCanonical } from '../session/session-manager.js';
import { PolicyCommitError, policyCommitInstant, toUtcSeconds } from './policy-commit-instant.js';
import { BENCHMARK_RELATIVE_DIR, readBenchmarkArtifact } from './benchmark-artifact.js';
import {
  UNKNOWN_SESSION_ID,
  benchmarkMeasurementPath,
  evaluateBenchmarkWindow
} from './benchmark-measurement.js';
import { firstPassWindowId } from './first-pass-artifact.js';
import { FIRST_PASS_SPEC } from './first-pass-spec.js';
import type { FirstPassStream } from './first-pass-projection.js';
import { readFirstPassStreams } from './first-pass-source.js';

/** Tracked policy file whose landing commit starts the after window. */
export const AFTER_WINDOW_POLICY_RELATIVE_PATH = '.peaks/policy/rd-dispatch.md';

const JSON_EXTENSION = '.json';
const AFTER_WINDOW_PHASE = 'after' as const;
const PROJECT_FLAG = '--project .';
const PROPOSE_DIMENSION = 'first-pass';
const PROPOSE_AUTHOR = 'peaks-rd';

export type AfterWindowProbeErrorCode =
  'AFTER_WINDOW_INVALID_SINCE' | 'AFTER_WINDOW_POLICY_NOT_COMMITTED';

export class AfterWindowProbeError extends Error {
  readonly code: AfterWindowProbeErrorCode;

  constructor(code: AfterWindowProbeErrorCode, message: string) {
    super(message);
    this.name = 'AfterWindowProbeError';
    this.code = code;
  }
}

export type AfterWindowCounts = {
  readonly measuredKeys: number;
  readonly measuredMinKeys: number;
  readonly unmeasuredKeys: number;
  readonly unmeasuredShare: number;
  readonly unmeasuredMaxShare: number;
};

export type AfterWindowProbeResult = {
  readonly benchmarkId: string;
  readonly phase: typeof AFTER_WINDOW_PHASE;
  readonly window: { readonly from: string; readonly to: string };
  readonly ready: boolean;
  /** The exact message `measure` raises when the window is insufficient-data. */
  readonly refusal: string | null;
  readonly counts: AfterWindowCounts;
  readonly alreadyMeasured: boolean;
  readonly measurementPath: string | null;
  readonly overlapWithBaseline: boolean;
  readonly warnings: readonly string[];
  readonly nextActions: readonly string[];
};

export type AfterWindowProbeOptions = {
  readonly projectRoot: string;
  readonly benchmarkId: string;
  /** Explicit window start; overrides the policy file's landing commit. */
  readonly since?: string;
  /** Policy file whose landing commit starts the window. */
  readonly policy?: string;
  /** Test seam: the instant that ends the window (UTC seconds). */
  readonly now?: string;
  /** Test seam: project streams are read when omitted. */
  readonly streams?: readonly FirstPassStream[];
};

/** A typed outcome, so a caught failure is data rather than a swallowed null. */
type Attempt<T> = { readonly ok: true; readonly value: T } | { readonly ok: false };

function attempt<T>(action: () => T): Attempt<T> {
  try {
    return { ok: true, value: action() };
  } catch {
    return { ok: false };
  }
}

/** A malformed instant, raised with the probe's own named code. */
function sinceInstant(value: string, label: string): string {
  try {
    return toUtcSeconds(value, label);
  } catch (error) {
    if (error instanceof PolicyCommitError) {
      throw new AfterWindowProbeError('AFTER_WINDOW_INVALID_SINCE', error.message);
    }
    throw error;
  }
}

/** The landing commit of the policy file, or a named refusal when there is none. */
function policySince(projectRoot: string, policy: string): string {
  let instant: string | null;
  try {
    instant = policyCommitInstant(projectRoot, policy);
  } catch (error) {
    if (error instanceof PolicyCommitError) {
      throw new AfterWindowProbeError('AFTER_WINDOW_INVALID_SINCE', error.message);
    }
    throw error;
  }
  if (instant === null) {
    throw new AfterWindowProbeError(
      'AFTER_WINDOW_POLICY_NOT_COMMITTED',
      `no commit records a change to ${policy}; pass --since <iso>`
    );
  }
  return instant;
}

/** The greatest benchmark filename, through the helper the dispatch line uses. */
function selectedBenchmarkId(projectRoot: string): string | null {
  const path = selectedBenchmarkPath(join(projectRoot, BENCHMARK_RELATIVE_DIR));
  return path === null ? null : basename(path, JSON_EXTENSION);
}

/** The baseline-overlap warning, or null. It warns, it never blocks. */
function overlapWarning(from: string, baselineTo: string | null): string | null {
  if (baselineTo === null) return null;
  const baselineMs = Date.parse(baselineTo);
  if (!Number.isFinite(baselineMs) || Date.parse(from) >= baselineMs) return null;
  return `window start ${from} is before the frozen baseline end ${baselineTo}; the two windows overlap`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

type MeasurementRecord = {
  readonly path: string;
  readonly benchmarkId: string;
  readonly phase: string;
  readonly from: string | null;
  readonly to: string | null;
};

/** The identity and window a stored record declares, or null when unreadable. */
function measurementRecord(path: string): MeasurementRecord | null {
  const parsed = attempt(() => JSON.parse(readFileSync(path, 'utf8')) as unknown);
  if (!parsed.ok || !isRecord(parsed.value)) return null;
  const record = parsed.value;
  const window = record['window'];
  if (!isRecord(window)) return null;
  if (typeof record['benchmarkId'] !== 'string' || typeof record['phase'] !== 'string') return null;
  return {
    path,
    benchmarkId: record['benchmarkId'],
    phase: record['phase'],
    from: typeof window['from'] === 'string' ? window['from'] : null,
    to: typeof window['to'] === 'string' ? window['to'] : null
  };
}

function instantMs(value: string | null): number {
  if (value === null) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * The latest record for this benchmark and phase whose window starts at
 * `from`, whatever its end. The body, not the filename, is authoritative;
 * ordering is by end instant, then filename.
 */
function latestMeasurementPath(
  directory: string,
  benchmarkId: string,
  from: string
): string | null {
  const listing = attempt(() => readdirSync(directory));
  if (!listing.ok) return null;
  const fromMs = Date.parse(from);
  const matches: MeasurementRecord[] = [];
  for (const name of listing.value) {
    if (!name.endsWith(JSON_EXTENSION)) continue;
    const record = measurementRecord(join(directory, name));
    if (
      record === null ||
      record.benchmarkId !== benchmarkId ||
      record.phase !== AFTER_WINDOW_PHASE ||
      record.from === null ||
      Date.parse(record.from) !== fromMs
    )
      continue;
    matches.push(record);
  }
  matches.sort((left, right) => {
    const byEnd = instantMs(right.to) - instantMs(left.to);
    if (byEnd !== 0) return byEnd;
    return left.path < right.path ? 1 : left.path > right.path ? -1 : 0;
  });
  const [latest] = matches;
  return latest === undefined ? null : latest.path;
}

/** The asset a policy change evolves, named from the policy file itself. */
function policyTarget(policy: string): string {
  return `policy:${basename(policy, '.md')}`;
}

function measureAction(benchmarkId: string, from: string, to: string): string {
  return `peaks observability benchmark measure --benchmark ${benchmarkId} --phase ${AFTER_WINDOW_PHASE} --from ${from} --to ${to} ${PROJECT_FLAG}`;
}

function proposeAction(benchmarkId: string, measurementPath: string, policy: string): string {
  return `peaks evolution propose --target ${policyTarget(policy)} --dimension ${PROPOSE_DIMENSION} --author ${PROPOSE_AUTHOR} --benchmark ${benchmarkId} --after-measurement "${measurementPath}" ${PROJECT_FLAG}`;
}

/**
 * Resolve the window, evaluate it through the measure path, and report
 * readiness. Throws on an unreadable benchmark or an unresolvable start.
 */
export function probeAfterWindow(options: AfterWindowProbeOptions): AfterWindowProbeResult {
  const { projectRoot, benchmarkId } = options;
  const benchmark = readBenchmarkArtifact(projectRoot, benchmarkId);
  const policy = options.policy ?? AFTER_WINDOW_POLICY_RELATIVE_PATH;
  const from =
    options.since === undefined
      ? policySince(projectRoot, policy)
      : sinceInstant(options.since, '--since');
  const to = sinceInstant(options.now ?? new Date().toISOString(), 'the current instant');
  const streams = options.streams ?? readFirstPassStreams(projectRoot, { from, to });
  const evaluation = evaluateBenchmarkWindow(streams);
  const directPath = benchmarkMeasurementPath({
    projectRoot,
    sessionId: getSessionIdCanonical(projectRoot) ?? UNKNOWN_SESSION_ID,
    benchmarkId,
    phase: AFTER_WINDOW_PHASE,
    windowId: firstPassWindowId({ from, to })
  });
  const measurementPath = latestMeasurementPath(dirname(directPath), benchmarkId, from);
  const warning = overlapWarning(from, benchmark.window.to);
  return {
    benchmarkId,
    phase: AFTER_WINDOW_PHASE,
    window: { from, to },
    ready: evaluation.refusalMessage === null,
    refusal: evaluation.refusalMessage,
    counts: {
      measuredKeys: evaluation.scan.measured.length,
      measuredMinKeys: FIRST_PASS_SPEC.measuredMinKeys,
      unmeasuredKeys: evaluation.scan.unmeasuredKeys,
      unmeasuredShare: evaluation.scan.unmeasuredShare,
      unmeasuredMaxShare: FIRST_PASS_SPEC.unmeasuredMaxShare
    },
    alreadyMeasured: measurementPath !== null,
    measurementPath,
    overlapWithBaseline: warning !== null,
    warnings: warning === null ? [] : [warning],
    nextActions:
      measurementPath === null
        ? [measureAction(benchmarkId, from, to)]
        : [proposeAction(benchmarkId, measurementPath, policy)]
  };
}

/**
 * Fail-soft presence view: null when no artifact exists, the start cannot be
 * resolved, or anything else refuses. Presence omits the field and stays ok.
 */
export function probePresenceAfterWindow(projectRoot: string): AfterWindowProbeResult | null {
  const benchmarkId = selectedBenchmarkId(projectRoot);
  if (benchmarkId === null) return null;
  const probe = attempt(() => probeAfterWindow({ projectRoot, benchmarkId }));
  return probe.ok ? probe.value : null;
}
