/**
 * `src/services/evolution/evolution-measured-proposal.ts`
 *
 * Loads the measured before/after scores a policy proposal must use. The
 * benchmark artifact supplies the baseline; an `after` measurement record
 * supplies the after score; an optional `before` measurement record overrides
 * the baseline with a freshly rescored pre-change window. Every record is hash
 * verified and re-derived from the event streams before its score is trusted.
 * The snapshots keep the benchmark id, the benchmark hash and the two evidence
 * hashes so a later evaluation can bind itself to the same records.
 */

import { resolve } from 'node:path';

import {
  benchmarkArtifactPath,
  readBenchmarkArtifact
} from '../observability/benchmark-artifact.js';
import {
  readMeasurementRecord,
  verifyMeasurement
} from '../observability/benchmark-measurement-read.js';
import {
  BenchmarkError,
  type BenchmarkArtifact,
  type BenchmarkMeasurement
} from '../observability/benchmark-types.js';
import { BENCHMARK_SPEC } from '../observability/benchmark-spec.js';
import { FIRST_PASS_SPEC } from '../observability/first-pass-spec.js';
import { EvolutionIntegrityError } from './evolution-errors.js';
import {
  isRecordedMeasurement,
  type RecordedMeasurement
} from './evolution-measurement-evidence.js';

export type MeasuredProposalRequest = {
  readonly benchmarkId: string;
  readonly afterMeasurementPath: string;
  readonly beforeMeasurementPath?: string;
};

export type MeasuredProposalEvidence = {
  readonly benchmarkId: string;
  readonly beforeScore: number;
  readonly afterScore: number;
  readonly beforeHash: string;
  readonly afterHash: string;
  readonly beforePath: string;
  readonly afterPath: string;
  /** The pointer recorded on the proposal's evaluation row. */
  readonly pointer: string;
  readonly beforeSnapshot: Record<string, unknown>;
  readonly afterSnapshot: Record<string, unknown>;
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toIntegrity(
  error: unknown,
  code: 'EVOLUTION_BENCHMARK_NOT_FOUND' | 'EVOLUTION_MEASUREMENT_INVALID',
  path: string
): EvolutionIntegrityError {
  return new EvolutionIntegrityError(code, messageOf(error), [{ path, message: messageOf(error) }]);
}

function malformedMarker(): EvolutionIntegrityError {
  return new EvolutionIntegrityError(
    'EVOLUTION_MEASUREMENT_INVALID',
    'the proposal measurement marker is malformed; it cannot be bound to a hash-verified record',
    [
      {
        path: 'measurement',
        message: 'benchmarkId, score, hash, path and benchmarkHash are required'
      }
    ]
  );
}

/**
 * The measurement marker a measured proposal records. A snapshot without the
 * key is a legacy proposal; a marker that is present but malformed is refused
 * rather than treated as legacy, so a damaged record cannot skip the guard.
 */
export function recordedMeasurementOf(
  snapshot: Record<string, unknown>
): RecordedMeasurement | undefined {
  const raw = snapshot['measurement'];
  if (raw === undefined) return undefined;
  if (!isRecordedMeasurement(raw)) throw malformedMarker();
  return raw;
}

function loadBenchmark(projectRoot: string, benchmarkId: string): BenchmarkArtifact {
  let benchmark: BenchmarkArtifact;
  try {
    benchmark = readBenchmarkArtifact(projectRoot, benchmarkId);
  } catch (error) {
    if (error instanceof BenchmarkError && error.code === 'BENCHMARK_NOT_FOUND') {
      throw toIntegrity(error, 'EVOLUTION_BENCHMARK_NOT_FOUND', 'benchmark');
    }
    throw toIntegrity(error, 'EVOLUTION_MEASUREMENT_INVALID', 'benchmark');
  }
  if (benchmark.benchmarkSpecVersion !== BENCHMARK_SPEC.specVersion) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_MEASUREMENT_INVALID',
      `benchmark spec ${String(benchmark.benchmarkSpecVersion)} does not match the current spec ${String(BENCHMARK_SPEC.specVersion)}; re-freeze the benchmark`,
      [{ path: 'benchmarkSpecVersion', message: 'must match the current benchmark spec' }]
    );
  }
  if (benchmark.spec.specVersion !== FIRST_PASS_SPEC.specVersion) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_MEASUREMENT_INVALID',
      `benchmark first-pass spec ${String(benchmark.spec.specVersion)} does not match the current spec ${String(FIRST_PASS_SPEC.specVersion)}; re-freeze the benchmark`,
      [{ path: 'spec.specVersion', message: 'must match the current first-pass spec' }]
    );
  }
  return benchmark;
}

function loadMeasurement(args: {
  projectRoot: string;
  path: string;
  phase: 'before' | 'after';
  benchmark: BenchmarkArtifact;
}): BenchmarkMeasurement {
  const finding = args.phase === 'before' ? 'before_measurement' : 'after_measurement';
  let record: BenchmarkMeasurement;
  try {
    record = readMeasurementRecord(args.path);
  } catch (error) {
    throw toIntegrity(error, 'EVOLUTION_MEASUREMENT_INVALID', finding);
  }
  if (record.phase !== args.phase) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_MEASUREMENT_INVALID',
      `measurement phase is '${record.phase}', expected '${args.phase}'`,
      [{ path: 'phase', message: `expected '${args.phase}'` }]
    );
  }
  if (record.benchmarkId !== args.benchmark.benchmarkId) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_MEASUREMENT_INVALID',
      `measurement benchmark id '${record.benchmarkId}' does not match '${args.benchmark.benchmarkId}'`,
      [{ path: 'benchmarkId', message: 'must match the frozen benchmark' }]
    );
  }
  if (record.benchmarkSpecVersion !== args.benchmark.benchmarkSpecVersion) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_MEASUREMENT_INVALID',
      `measurement benchmark spec ${String(record.benchmarkSpecVersion)} does not match the frozen spec ${String(args.benchmark.benchmarkSpecVersion)}`,
      [{ path: 'benchmarkSpecVersion', message: 'must match the frozen benchmark' }]
    );
  }
  if (record.spec.specVersion !== args.benchmark.spec.specVersion) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_MEASUREMENT_INVALID',
      `measurement first-pass spec ${String(record.spec.specVersion)} does not match the frozen spec ${String(args.benchmark.spec.specVersion)}`,
      [{ path: 'spec.specVersion', message: 'must match the frozen benchmark' }]
    );
  }
  try {
    verifyMeasurement(args.projectRoot, record);
  } catch (error) {
    throw toIntegrity(error, 'EVOLUTION_MEASUREMENT_INVALID', finding);
  }
  return record;
}

/** The absolute marker path: the supplied record, else the benchmark artifact. */
function markerPath(projectRoot: string, benchmarkId: string, supplied?: string): string {
  return resolve(supplied ?? benchmarkArtifactPath(projectRoot, benchmarkId));
}

function loadBefore(
  request: MeasuredProposalRequest,
  benchmark: BenchmarkArtifact,
  projectRoot: string
): BenchmarkMeasurement | null {
  if (request.beforeMeasurementPath === undefined) return null;
  return loadMeasurement({
    projectRoot,
    path: resolve(request.beforeMeasurementPath),
    phase: 'before',
    benchmark
  });
}

/**
 * Resolve the measured scores and the snapshot evidence a proposal stores.
 * Paths are stored absolute so a later evaluation from another cwd still finds
 * the record. Throws an `EvolutionIntegrityError` naming the failed record.
 */
export function loadMeasuredProposalEvidence(
  projectRoot: string,
  request: MeasuredProposalRequest
): MeasuredProposalEvidence {
  const benchmark = loadBenchmark(projectRoot, request.benchmarkId);
  const afterPath = resolve(request.afterMeasurementPath);
  const after = loadMeasurement({
    projectRoot,
    path: afterPath,
    phase: 'after',
    benchmark
  });
  const before = loadBefore(request, benchmark, projectRoot);
  const beforeScore = before?.evaluation.score ?? benchmark.baseline.score;
  const beforeHash = before?.contentHash ?? benchmark.contentHash;
  const beforePath = markerPath(projectRoot, benchmark.benchmarkId, request.beforeMeasurementPath);
  const afterScore = after.evaluation.score;
  return {
    benchmarkId: benchmark.benchmarkId,
    beforeScore,
    afterScore,
    beforeHash,
    afterHash: after.contentHash,
    beforePath,
    afterPath,
    pointer: `benchmark=${benchmark.benchmarkId};before=${beforeHash};after=${after.contentHash}`,
    beforeSnapshot: {
      measurement: {
        benchmarkId: benchmark.benchmarkId,
        benchmarkHash: benchmark.contentHash,
        score: beforeScore,
        hash: beforeHash,
        path: beforePath
      }
    },
    afterSnapshot: {
      after_score: afterScore,
      measurement: {
        benchmarkId: benchmark.benchmarkId,
        benchmarkHash: benchmark.contentHash,
        score: afterScore,
        hash: after.contentHash,
        path: afterPath
      }
    }
  };
}
