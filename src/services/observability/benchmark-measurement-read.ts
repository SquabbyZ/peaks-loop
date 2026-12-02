/**
 * `src/services/observability/benchmark-measurement-read.ts`
 *
 * The reader half of the runtime measurement: verify a record's shape, hash,
 * spec versions and counts, then re-derive it from the project's event streams
 * before a proposal or the holdout guard trusts its scores. The record is a
 * cache, not a claim.
 */

import { existsSync, readFileSync } from 'node:fs';

import { hashWithoutField, stableContentHash } from './benchmark-hash.js';
import { scanBenchmarkWindow } from './benchmark-keys.js';
import { buildMeasurementBody } from './benchmark-measurement.js';
import { BENCHMARK_SCHEMA_VERSION, BENCHMARK_SPEC } from './benchmark-spec.js';
import { BenchmarkError, type BenchmarkMeasurement } from './benchmark-types.js';
import { FIRST_PASS_SPEC } from './first-pass-spec.js';
import { readFirstPassStreams } from './first-pass-source.js';

const SHARE_TOLERANCE = 1e-4;
const SHARE_DECIMALS = 4;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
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

function hasWindow(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value['from'] === null || typeof value['from'] === 'string') &&
    (value['to'] === null || typeof value['to'] === 'string')
  );
}

function hasSpec(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value['specVersion'] === 'number' &&
    typeof value['measuredMinKeys'] === 'number' &&
    typeof value['unmeasuredMaxShare'] === 'number'
  );
}

function hasCounts(value: unknown): boolean {
  return (
    isRecord(value) &&
    Number.isInteger(value['measuredKeys']) &&
    Number.isInteger(value['measuredEvents']) &&
    Number.isInteger(value['unmeasuredKeys']) &&
    Number.isInteger(value['unmeasuredEvents']) &&
    typeof value['unmeasuredShare'] === 'number' &&
    Number.isFinite(value['unmeasuredShare']) &&
    Number.isInteger(value['notApplicableKeys'])
  );
}

function hasIdentity(value: Record<string, unknown>): boolean {
  return (
    value['schemaVersion'] === BENCHMARK_SCHEMA_VERSION &&
    typeof value['benchmarkId'] === 'string' &&
    (value['phase'] === 'before' || value['phase'] === 'after') &&
    typeof value['benchmarkSpecVersion'] === 'number'
  );
}

function hasShape(value: Record<string, unknown>): boolean {
  return (
    hasWindow(value['window']) &&
    hasSpec(value['spec']) &&
    isSplit(value['evaluation']) &&
    isSplit(value['holdout']) &&
    hasCounts(value['counts']) &&
    value['usable'] === true &&
    typeof value['contentHash'] === 'string' &&
    /^[0-9a-f]{64}$/.test(value['contentHash'])
  );
}

function isMeasurement(value: unknown): value is BenchmarkMeasurement {
  return isRecord(value) && hasIdentity(value) && hasShape(value);
}

/**
 * Re-check the record's own counts and spec versions. The writer refuses an
 * unusable window, but a hand-authored record can keep a valid self-hash, so
 * the read boundary must not trust the writer alone.
 */
function assertUsableCounts(record: BenchmarkMeasurement, path: string): void {
  if (record.benchmarkSpecVersion !== BENCHMARK_SPEC.specVersion) {
    throw new BenchmarkError(
      'BENCHMARK_INVALID_MEASUREMENT',
      `measurement record benchmark spec ${String(record.benchmarkSpecVersion)} does not match the current spec ${String(BENCHMARK_SPEC.specVersion)}: ${path}`
    );
  }
  if (record.spec.specVersion !== FIRST_PASS_SPEC.specVersion) {
    throw new BenchmarkError(
      'BENCHMARK_INVALID_MEASUREMENT',
      `measurement record first-pass spec ${String(record.spec.specVersion)} does not match the current spec ${String(FIRST_PASS_SPEC.specVersion)}: ${path}`
    );
  }
  const counts = record.counts;
  // The denominator is the check-bearing population: `notApplicableKeys` are
  // move-only keys and stay outside both the share and its threshold.
  const total = counts.measuredKeys + counts.unmeasuredKeys;
  const share = total === 0 ? 0 : counts.unmeasuredKeys / total;
  if (counts.measuredKeys < FIRST_PASS_SPEC.measuredMinKeys) {
    throw new BenchmarkError(
      'BENCHMARK_INSUFFICIENT_DATA',
      `measurement record has ${String(counts.measuredKeys)} measured key(s), below the first-pass minimum of ${String(FIRST_PASS_SPEC.measuredMinKeys)}: ${path}`
    );
  }
  if (share > FIRST_PASS_SPEC.unmeasuredMaxShare) {
    throw new BenchmarkError(
      'BENCHMARK_INSUFFICIENT_DATA',
      `measurement record unmeasured key share ${share.toFixed(2)} exceeds ${FIRST_PASS_SPEC.unmeasuredMaxShare.toFixed(2)}: ${path}`
    );
  }
  if (Math.abs(counts.unmeasuredShare - share) > SHARE_TOLERANCE) {
    throw new BenchmarkError(
      'BENCHMARK_INVALID_MEASUREMENT',
      `measurement record unmeasured share ${String(counts.unmeasuredShare)} disagrees with its counts (${share.toFixed(SHARE_DECIMALS)}): ${path}`
    );
  }
}

/** Read a measurement record and verify it is usable and unaltered. */
export function readMeasurementRecord(path: string): BenchmarkMeasurement {
  if (!existsSync(path)) {
    throw new BenchmarkError('BENCHMARK_MEASUREMENT_NOT_FOUND', `no measurement record at ${path}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new BenchmarkError(
      'BENCHMARK_INVALID_MEASUREMENT',
      `measurement record is not JSON: ${path}`
    );
  }
  if (!isMeasurement(parsed)) {
    throw new BenchmarkError(
      'BENCHMARK_INVALID_MEASUREMENT',
      `measurement record has an unexpected shape or is not usable: ${path}`
    );
  }
  const expected = hashWithoutField(parsed, 'contentHash');
  if (parsed.contentHash !== expected) {
    throw new BenchmarkError(
      'BENCHMARK_HASH_MISMATCH',
      `measurement record content hash does not match its body: ${path}`
    );
  }
  assertUsableCounts(parsed, path);
  return parsed;
}

/**
 * Re-derive the record from the project's event streams over the window the
 * record names. Its own content hash proves it was not edited after writing;
 * this check proves it was produced from the streams it claims.
 */
export function verifyMeasurement(projectRoot: string, record: BenchmarkMeasurement): void {
  const streams = readFirstPassStreams(projectRoot, {
    ...(record.window.from !== null ? { from: record.window.from } : {}),
    ...(record.window.to !== null ? { to: record.window.to } : {})
  });
  const scan = scanBenchmarkWindow(streams);
  const body = buildMeasurementBody({
    benchmarkId: record.benchmarkId,
    phase: record.phase,
    from: record.window.from,
    to: record.window.to,
    scan
  });
  if (stableContentHash(body) !== record.contentHash) {
    throw new BenchmarkError(
      'BENCHMARK_INVALID_MEASUREMENT',
      `measurement record does not match the event streams for its window: ${record.benchmarkId}/${record.phase}`
    );
  }
}
