/**
 * `src/services/evolution/evolution-holdout-guard.ts`
 *
 * The deterministic holdout guard the ratchet consults after scoring. It
 * compares an `after` measurement's holdout score with the frozen benchmark's
 * holdout baseline; a drop beyond the benchmark's threshold is a revert
 * blocker that no evaluator score can outvote. A holdout smaller than the
 * benchmark's minimum is advisory, never a pass.
 *
 * When the proposal recorded measured evidence, the caller passes the recorded
 * benchmark id and both content hashes: the guard then refuses a record or a
 * benchmark that has changed since the proposal was written, and re-derives
 * the measurement from the event streams. A forced revert cannot be cleared by
 * omitting the flag or by swapping in a different record.
 */

import { readBenchmarkArtifact } from '../observability/benchmark-artifact.js';
import {
  readMeasurementRecord,
  verifyMeasurement
} from '../observability/benchmark-measurement-read.js';
import { BENCHMARK_SPEC } from '../observability/benchmark-spec.js';
import { round2 } from '../observability/benchmark-split.js';
import {
  BenchmarkError,
  type BenchmarkArtifact,
  type BenchmarkMeasurement
} from '../observability/benchmark-types.js';
import { FIRST_PASS_SPEC } from '../observability/first-pass-spec.js';
import { EvolutionIntegrityError } from './evolution-errors.js';

export type HoldoutGuard =
  | { readonly status: 'not-supplied' }
  | {
      readonly status: 'advisory';
      readonly holdoutKeys: number;
      readonly minKeys: number;
      readonly note: string;
    }
  | {
      readonly status: 'pass';
      readonly benchmarkHoldoutScore: number;
      readonly afterHoldoutScore: number;
      readonly dropPp: number;
      readonly maxDropPp: number;
    }
  | {
      readonly status: 'revert';
      readonly benchmarkHoldoutScore: number;
      readonly afterHoldoutScore: number;
      readonly dropPp: number;
      readonly maxDropPp: number;
      readonly blocker: string;
    };

export type HoldoutGuardInput = {
  readonly projectRoot: string;
  readonly measurementPath: string;
  /** The benchmark the proposal recorded, when it carries measured evidence. */
  readonly expectedBenchmarkId?: string;
  /** The after record's content hash the proposal recorded. */
  readonly expectedAfterHash?: string;
  /** The benchmark artifact's content hash the proposal recorded. */
  readonly expectedBenchmarkHash?: string;
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function loadMeasurement(input: HoldoutGuardInput): BenchmarkMeasurement {
  let record: BenchmarkMeasurement;
  try {
    record = readMeasurementRecord(input.measurementPath);
  } catch (error) {
    throw new EvolutionIntegrityError('EVOLUTION_MEASUREMENT_INVALID', messageOf(error), [
      { path: 'holdout_measurement', message: messageOf(error) }
    ]);
  }
  if (record.phase !== 'after') {
    throw new EvolutionIntegrityError(
      'EVOLUTION_MEASUREMENT_INVALID',
      `--holdout-measurement must name an 'after' measurement, received '${record.phase}'`,
      [{ path: 'phase', message: "expected 'after'" }]
    );
  }
  if (input.expectedBenchmarkId !== undefined && record.benchmarkId !== input.expectedBenchmarkId) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_HOLDOUT_BENCHMARK_MISMATCH',
      `holdout measurement belongs to benchmark '${record.benchmarkId}', but the proposal recorded '${input.expectedBenchmarkId}'`,
      [{ path: 'benchmarkId', message: 'must match the proposal evidence' }]
    );
  }
  if (input.expectedAfterHash !== undefined && record.contentHash !== input.expectedAfterHash) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_MEASUREMENT_INVALID',
      'the holdout measurement does not match the record the proposal stored',
      [{ path: 'hash', message: 'must match the proposal evidence' }]
    );
  }
  try {
    verifyMeasurement(input.projectRoot, record);
  } catch (error) {
    throw new EvolutionIntegrityError('EVOLUTION_MEASUREMENT_INVALID', messageOf(error), [
      { path: 'holdout_measurement', message: messageOf(error) }
    ]);
  }
  return record;
}

function loadBenchmark(
  projectRoot: string,
  benchmarkId: string,
  expectedBenchmarkHash: string | undefined
): BenchmarkArtifact {
  let benchmark: BenchmarkArtifact;
  try {
    benchmark = readBenchmarkArtifact(projectRoot, benchmarkId);
  } catch (error) {
    const code =
      error instanceof BenchmarkError && error.code === 'BENCHMARK_NOT_FOUND'
        ? 'EVOLUTION_BENCHMARK_NOT_FOUND'
        : 'EVOLUTION_MEASUREMENT_INVALID';
    throw new EvolutionIntegrityError(code, messageOf(error), [
      { path: 'benchmark', message: messageOf(error) }
    ]);
  }
  if (expectedBenchmarkHash !== undefined && benchmark.contentHash !== expectedBenchmarkHash) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_MEASUREMENT_INVALID',
      'the frozen benchmark has changed since the proposal stored its hash; re-freeze and re-propose',
      [{ path: 'benchmarkHash', message: 'must match the proposal evidence' }]
    );
  }
  if (benchmark.benchmarkSpecVersion !== BENCHMARK_SPEC.specVersion) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_MEASUREMENT_INVALID',
      `benchmark spec ${String(benchmark.benchmarkSpecVersion)} does not match the current spec ${String(BENCHMARK_SPEC.specVersion)}`,
      [{ path: 'benchmarkSpecVersion', message: 'must match the current benchmark spec' }]
    );
  }
  if (benchmark.spec.specVersion !== FIRST_PASS_SPEC.specVersion) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_MEASUREMENT_INVALID',
      `benchmark first-pass spec ${String(benchmark.spec.specVersion)} does not match the current spec ${String(FIRST_PASS_SPEC.specVersion)}`,
      [{ path: 'spec.specVersion', message: 'must match the current first-pass spec' }]
    );
  }
  return benchmark;
}

/** Evaluate the guard, or return `not-supplied` when no record was named. */
export function evaluateHoldoutGuard(input: HoldoutGuardInput): HoldoutGuard {
  const measurement = loadMeasurement(input);
  const benchmark = loadBenchmark(
    input.projectRoot,
    measurement.benchmarkId,
    input.expectedBenchmarkHash
  );
  const holdoutKeys = measurement.holdout.keysCount;
  const minKeys = benchmark.holdoutGuard.minKeys;
  if (holdoutKeys < minKeys) {
    return {
      status: 'advisory',
      holdoutKeys,
      minKeys,
      note: `holdout has ${String(holdoutKeys)} measured key(s), below the benchmark minimum of ${String(minKeys)}; the holdout guard is advisory, not a pass.`
    };
  }
  const benchmarkHoldoutScore = benchmark.baseline.holdoutScore;
  const afterHoldoutScore = measurement.holdout.score;
  const dropPp = round2(benchmarkHoldoutScore - afterHoldoutScore);
  const maxDropPp = benchmark.holdoutGuard.maxDropPp;
  if (dropPp > maxDropPp) {
    return {
      status: 'revert',
      benchmarkHoldoutScore,
      afterHoldoutScore,
      dropPp,
      maxDropPp,
      blocker: `holdout regression: after holdout score ${String(afterHoldoutScore)} vs benchmark ${String(benchmarkHoldoutScore)} (drop ${String(dropPp)}pp > ${String(maxDropPp)}pp)`
    };
  }
  return {
    status: 'pass',
    benchmarkHoldoutScore,
    afterHoldoutScore,
    dropPp,
    maxDropPp
  };
}
