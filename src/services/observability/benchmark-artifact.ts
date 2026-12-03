/**
 * `src/services/observability/benchmark-artifact.ts`
 *
 * The tracked half of the longitudinal benchmark: the path, the reader that
 * verifies a stored artifact's content hash, and the freeze runner that writes
 * `.peaks/observability/benchmarks/<id>.json`. The body is deterministic given
 * the same window and freeze instant: `frozenAt` is the only clock value, and
 * it is recorded once, so re-freezing the same window at the same instant
 * produces the same bytes.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { hashWithoutField, stableContentHash } from './benchmark-hash.js';
import { scanBenchmarkWindow, type BenchmarkWindowScan } from './benchmark-keys.js';
import { roleRowsOf, splitKeysByTime } from './benchmark-split.js';
import {
  BENCHMARK_KEY_ORDER,
  BENCHMARK_SAMPLING_RULE,
  BENCHMARK_SCHEMA_VERSION,
  BENCHMARK_SPEC,
  insufficientDataReason,
  isSafeBenchmarkId
} from './benchmark-spec.js';
import {
  BenchmarkError,
  type BenchmarkArtifact,
  type BenchmarkBaseline,
  type BenchmarkSampling
} from './benchmark-types.js';
import { PolicyCommitError, toUtcSeconds } from './policy-commit-instant.js';
import { FIRST_PASS_SPEC } from './first-pass-spec.js';
import type { FirstPassStream } from './first-pass-projection.js';
import { readFirstPassStreams } from './first-pass-source.js';

export const BENCHMARK_RELATIVE_DIR = '.peaks/observability/benchmarks';

const SHARE_SCALE = 10000;

export function benchmarkArtifactPath(projectRoot: string, benchmarkId: string): string {
  return join(projectRoot, '.peaks', 'observability', 'benchmarks', `${benchmarkId}.json`);
}

export type BenchmarkFreezeOptions = {
  readonly id: string;
  readonly from?: string | null;
  readonly to?: string | null;
  /** Test seam: the freeze instant; the wall clock is read when omitted. */
  readonly now?: string;
  /** The test seam: project streams are read when omitted. */
  readonly streams?: readonly FirstPassStream[];
};

export type BenchmarkFreezeResult = {
  readonly artifact: BenchmarkArtifact;
  readonly artifactPath: string;
};

function assertSafeId(id: string): void {
  if (!isSafeBenchmarkId(id)) {
    throw new BenchmarkError(
      'BENCHMARK_INVALID_ID',
      `benchmark id must be a safe filename segment (letters, digits, '.', '_', '-'): "${id}"`
    );
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isHash(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

function isSplit(value: unknown): boolean {
  return (
    isRecord(value) &&
    Array.isArray(value['keys']) &&
    typeof value['keysCount'] === 'number' &&
    typeof value['firstPass'] === 'number' &&
    typeof value['score'] === 'number'
  );
}

function hasIdentity(value: Record<string, unknown>): boolean {
  return (
    value['schemaVersion'] === BENCHMARK_SCHEMA_VERSION &&
    typeof value['benchmarkId'] === 'string' &&
    typeof value['benchmarkSpecVersion'] === 'number'
  );
}

function hasGuard(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value['minKeys'] === 'number' &&
    typeof value['maxDropPp'] === 'number'
  );
}

function hasBaseline(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value['score'] === 'number' &&
    typeof value['holdoutScore'] === 'number' &&
    isRecord(value['notApplicable']) &&
    typeof value['notApplicable']['keys'] === 'number'
  );
}

function hasShape(value: Record<string, unknown>): boolean {
  return (
    isRecord(value['window']) &&
    isRecord(value['sampling']) &&
    isRecord(value['spec']) &&
    hasGuard(value['holdoutGuard']) &&
    isSplit(value['evaluation']) &&
    isSplit(value['holdout']) &&
    hasBaseline(value['baseline']) &&
    isHash(value['contentHash'])
  );
}

/**
 * The shape a stored artifact must have before its hash is trusted. The hash
 * still covers the whole record; these checks keep a structurally unusable
 * record from reaching the scoring code.
 */
function isBenchmarkArtifact(value: unknown): value is BenchmarkArtifact {
  return isRecord(value) && hasIdentity(value) && hasShape(value);
}

/** The stored artifact, or a typed error when it is missing or altered. */
export function readBenchmarkArtifact(projectRoot: string, benchmarkId: string): BenchmarkArtifact {
  assertSafeId(benchmarkId);
  const path = benchmarkArtifactPath(projectRoot, benchmarkId);
  if (!existsSync(path)) {
    throw new BenchmarkError('BENCHMARK_NOT_FOUND', `no benchmark artifact at ${path}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new BenchmarkError(
      'BENCHMARK_INVALID_ARTIFACT',
      `benchmark artifact is not JSON: ${path}`
    );
  }
  if (!isBenchmarkArtifact(parsed)) {
    throw new BenchmarkError(
      'BENCHMARK_INVALID_ARTIFACT',
      `benchmark artifact has an unexpected shape: ${path}`
    );
  }
  if (parsed.benchmarkId !== benchmarkId) {
    throw new BenchmarkError(
      'BENCHMARK_INVALID_ARTIFACT',
      `benchmark artifact id '${parsed.benchmarkId}' does not match '${benchmarkId}'`
    );
  }
  const expected = hashWithoutField(parsed, 'contentHash');
  if (parsed.contentHash !== expected) {
    throw new BenchmarkError(
      'BENCHMARK_HASH_MISMATCH',
      `benchmark artifact content hash does not match its body: ${path}`
    );
  }
  return parsed;
}

function samplingOf(): BenchmarkSampling {
  return {
    rule: BENCHMARK_SAMPLING_RULE,
    order: BENCHMARK_KEY_ORDER,
    evaluationShare: BENCHMARK_SPEC.evaluationShare,
    holdoutShare: BENCHMARK_SPEC.holdoutShare
  };
}

/** A window bound as normalised UTC seconds, or a named error when malformed. */
function normaliseBound(value: string | null, label: string): string | null {
  if (value === null) return null;
  try {
    return toUtcSeconds(value, label);
  } catch (error) {
    if (error instanceof PolicyCommitError) {
      throw new BenchmarkError('BENCHMARK_INVALID_WINDOW_BOUND', error.message);
    }
    throw error;
  }
}

/** A window end cannot claim an instant the freeze has not reached yet. */
function assertWindowEndReached(to: string | null, freezeMs: number, frozenAt: string): void {
  if (to === null) return;
  if (Date.parse(to) <= freezeMs) return;
  throw new BenchmarkError(
    'BENCHMARK_WINDOW_IN_FUTURE',
    `window end ${to} is later than the freeze instant ${frozenAt}; freeze the window again at or after ${to}`
  );
}

function buildBenchmarkBody(args: {
  id: string;
  from: string | null;
  to: string | null;
  frozenAt: string;
  scan: BenchmarkWindowScan;
}): Omit<BenchmarkArtifact, 'contentHash'> {
  const { evaluation, holdout } = splitKeysByTime(args.scan.measured);
  const baseline: BenchmarkBaseline = {
    score: evaluation.score,
    holdoutScore: holdout.score,
    measured: { keys: args.scan.measured.length, events: args.scan.measuredEvents },
    unmeasured: {
      keys: args.scan.unmeasuredKeys,
      events: args.scan.unmeasuredEvents,
      share: Math.round(args.scan.unmeasuredShare * SHARE_SCALE) / SHARE_SCALE
    },
    notApplicable: { keys: args.scan.notApplicableKeys },
    roles: roleRowsOf(evaluation.keys)
  };
  return {
    schemaVersion: BENCHMARK_SCHEMA_VERSION,
    benchmarkId: args.id,
    benchmarkSpecVersion: BENCHMARK_SPEC.specVersion,
    frozenAt: args.frozenAt,
    window: { from: args.from, to: args.to },
    sampling: samplingOf(),
    spec: FIRST_PASS_SPEC,
    holdoutGuard: {
      minKeys: BENCHMARK_SPEC.holdoutMinKeys,
      maxDropPp: BENCHMARK_SPEC.holdoutMaxDropPp
    },
    evaluation,
    holdout,
    baseline
  };
}

/** Freeze a benchmark over its window. Throws on an unusable window. */
export function freezeBenchmark(
  projectRoot: string,
  options: BenchmarkFreezeOptions
): BenchmarkFreezeResult {
  assertSafeId(options.id);
  // Both bounds and the freeze instant share one strict ISO rule, and the
  // stored labels are the normalised UTC form, so a label can never read as an
  // instant the data does not cover. "Now" is read exactly once.
  const from = normaliseBound(options.from ?? null, '--from');
  const to = normaliseBound(options.to ?? null, '--to');
  const frozenAt = toUtcSeconds(options.now ?? new Date().toISOString(), 'the freeze instant');
  assertWindowEndReached(to, Date.parse(frozenAt), frozenAt);
  const streams =
    options.streams ??
    readFirstPassStreams(projectRoot, {
      ...(from !== null ? { from } : {}),
      ...(to !== null ? { to } : {})
    });
  const scan = scanBenchmarkWindow(streams);
  const refusal = insufficientDataReason({
    measuredKeys: scan.measured.length,
    unmeasuredKeys: scan.unmeasuredKeys,
    spec: FIRST_PASS_SPEC
  });
  if (refusal !== null) {
    throw new BenchmarkError(
      'BENCHMARK_INSUFFICIENT_DATA',
      `benchmark window is insufficient-data: ${refusal}`
    );
  }
  const body = buildBenchmarkBody({ id: options.id, from, to, frozenAt, scan });
  const artifact: BenchmarkArtifact = { ...body, contentHash: stableContentHash(body) };
  const artifactPath = benchmarkArtifactPath(projectRoot, options.id);
  mkdirSync(dirname(artifactPath), { recursive: true });
  // Write beside the target and rename, so a crash cannot leave a truncated
  // tracked baseline in place of the previous one.
  const tempPath = `${artifactPath}.tmp`;
  try {
    writeFileSync(tempPath, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
    renameSync(tempPath, artifactPath);
  } finally {
    rmSync(tempPath, { force: true });
  }
  return { artifact, artifactPath };
}
