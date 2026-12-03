/**
 * `src/services/observability/benchmark-measurement.ts`
 *
 * The writer half of the runtime measurement: rescore a supplied window under
 * the frozen sampling rule and write the record under the session's runtime
 * tree. A window the first-pass spec calls insufficient-data writes nothing —
 * there is no usable measurement to hand the ratchet. The reader that verifies
 * and re-derives a record lives in `benchmark-measurement-read.ts`.
 *
 * WHERE AN UNSCOPED RECORD LANDS. When no canonical session is bound, the
 * record is written under the `unknown-sid` runtime tree. That directory is
 * shared rather than per-session, but the record is hash verified and
 * re-derived from the streams before a proposal or the holdout guard trusts
 * it, so the shared path cannot weaken the evidence.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { readBenchmarkArtifact } from './benchmark-artifact.js';
import { stableContentHash } from './benchmark-hash.js';
import { scanBenchmarkWindow, type BenchmarkWindowScan } from './benchmark-keys.js';
import { splitKeysByTime } from './benchmark-split.js';
import {
  BENCHMARK_SCHEMA_VERSION,
  BENCHMARK_SPEC,
  insufficientDataReason
} from './benchmark-spec.js';
import {
  BenchmarkError,
  type BenchmarkCounts,
  type BenchmarkMeasurement,
  type BenchmarkPhase
} from './benchmark-types.js';
import { firstPassWindowId } from './first-pass-artifact.js';
import { FIRST_PASS_SPEC } from './first-pass-spec.js';
import type { FirstPassStream } from './first-pass-projection.js';
import { readFirstPassStreams } from './first-pass-source.js';
import { getSessionDir } from '../session/getSessionDir.js';
import { getSessionIdCanonical } from '../session/session-manager.js';

const MEASUREMENT_RELATIVE_DIR = 'observability/measurements';

const SHARE_SCALE = 10000;

/** The runtime tree a record lands in when no canonical session is bound. */
export const UNKNOWN_SESSION_ID = 'unknown-sid';

export function benchmarkMeasurementPath(args: {
  projectRoot: string;
  sessionId: string;
  benchmarkId: string;
  phase: BenchmarkPhase;
  windowId: string;
}): string {
  return join(
    getSessionDir(args.projectRoot, args.sessionId),
    MEASUREMENT_RELATIVE_DIR,
    `${args.benchmarkId}-${args.phase}-${args.windowId}.json`
  );
}

export type BenchmarkMeasureOptions = {
  readonly benchmarkId: string;
  readonly phase: BenchmarkPhase;
  readonly from?: string | null;
  readonly to?: string | null;
  /** The test seam: project streams are read when omitted. */
  readonly streams?: readonly FirstPassStream[];
};

export type BenchmarkMeasureResult = {
  readonly measurement: BenchmarkMeasurement;
  readonly measurementPath: string;
};

/** The record body both the writer and the re-derivation check build. */
export function buildMeasurementBody(args: {
  benchmarkId: string;
  phase: BenchmarkPhase;
  from: string | null;
  to: string | null;
  scan: BenchmarkWindowScan;
}): Omit<BenchmarkMeasurement, 'contentHash'> {
  const { evaluation, holdout } = splitKeysByTime(args.scan.measured);
  const counts: BenchmarkCounts = {
    measuredKeys: args.scan.measured.length,
    measuredEvents: args.scan.measuredEvents,
    unmeasuredKeys: args.scan.unmeasuredKeys,
    unmeasuredEvents: args.scan.unmeasuredEvents,
    unmeasuredShare: Math.round(args.scan.unmeasuredShare * SHARE_SCALE) / SHARE_SCALE,
    notApplicableKeys: args.scan.notApplicableKeys
  };
  return {
    schemaVersion: BENCHMARK_SCHEMA_VERSION,
    benchmarkId: args.benchmarkId,
    phase: args.phase,
    benchmarkSpecVersion: BENCHMARK_SPEC.specVersion,
    window: { from: args.from, to: args.to },
    spec: FIRST_PASS_SPEC,
    evaluation,
    holdout,
    counts,
    usable: true
  };
}

export type BenchmarkWindowEvaluation = {
  /** The scan every reader of this window shares. */
  readonly scan: BenchmarkWindowScan;
  /** Why the window is insufficient-data, or null when it is measurable. */
  readonly refusal: string | null;
  /** The exact message `measureBenchmark` raises for `refusal`, or null. */
  readonly refusalMessage: string | null;
};

/**
 * Scan a supply of streams under the frozen rule and ask the first-pass spec
 * whether the window is measurable. Read-only by construction: it takes the
 * streams it was handed and returns a verdict. The measure writer and the
 * after-window probe both call this, so the two cannot disagree on readiness.
 */
export function evaluateBenchmarkWindow(
  streams: readonly FirstPassStream[]
): BenchmarkWindowEvaluation {
  const scan = scanBenchmarkWindow(streams);
  const refusal = insufficientDataReason({
    measuredKeys: scan.measured.length,
    unmeasuredKeys: scan.unmeasuredKeys,
    spec: FIRST_PASS_SPEC
  });
  return {
    scan,
    refusal,
    refusalMessage: refusal === null ? null : `measurement window is insufficient-data: ${refusal}`
  };
}

function assertPhase(phase: BenchmarkPhase): void {
  if (phase !== 'before' && phase !== 'after') {
    throw new BenchmarkError(
      'BENCHMARK_INVALID_PHASE',
      `phase must be 'before' or 'after', received "${String(phase)}"`
    );
  }
}

/** Rescore a window and write its runtime measurement record. */
export function measureBenchmark(
  projectRoot: string,
  options: BenchmarkMeasureOptions
): BenchmarkMeasureResult {
  assertPhase(options.phase);
  const benchmark = readBenchmarkArtifact(projectRoot, options.benchmarkId);
  const from = options.from ?? benchmark.window.from;
  const to = options.to ?? benchmark.window.to;
  const streams =
    options.streams ??
    readFirstPassStreams(projectRoot, {
      ...(from !== null ? { from } : {}),
      ...(to !== null ? { to } : {})
    });
  const evaluation = evaluateBenchmarkWindow(streams);
  if (evaluation.refusalMessage !== null) {
    throw new BenchmarkError('BENCHMARK_INSUFFICIENT_DATA', evaluation.refusalMessage);
  }
  const body = buildMeasurementBody({
    benchmarkId: options.benchmarkId,
    phase: options.phase,
    from,
    to,
    scan: evaluation.scan
  });
  const measurement: BenchmarkMeasurement = { ...body, contentHash: stableContentHash(body) };
  const sessionId = getSessionIdCanonical(projectRoot) ?? UNKNOWN_SESSION_ID;
  const measurementPath = benchmarkMeasurementPath({
    projectRoot,
    sessionId,
    benchmarkId: options.benchmarkId,
    phase: options.phase,
    windowId: firstPassWindowId({ from, to })
  });
  mkdirSync(dirname(measurementPath), { recursive: true });
  writeFileSync(measurementPath, `${JSON.stringify(measurement, null, 2)}\n`, 'utf8');
  return { measurement, measurementPath };
}
