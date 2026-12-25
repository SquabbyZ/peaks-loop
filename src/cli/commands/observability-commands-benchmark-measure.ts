/**
 * `src/cli/commands/observability-commands-benchmark-measure.ts`
 *
 * The `peaks observability benchmark measure` action, the shared benchmark
 * failure envelope, and the optional `--compare` pairing: a verified before
 * measurement record is paired with the fresh measurement and returned as an
 * additive `pairedComparison` field in the CLI envelope only.
 */

import { fail, ok, type ResultEnvelope } from 'peaks-loop-shared/result';

import { getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import {
  measureBenchmark,
  type BenchmarkMeasureResult
} from '../../services/observability/benchmark-measurement.js';
import {
  readMeasurementRecord,
  verifyMeasurement
} from '../../services/observability/benchmark-measurement-read.js';
import { buildPairedComparison } from '../../services/observability/benchmark-paired.js';
import { buildBenchmarkStatistics } from '../../services/observability/benchmark-statistics.js';
import {
  BenchmarkError,
  type BenchmarkMeasurement
} from '../../services/observability/benchmark-types.js';
import { resolveProjectRoot } from './observability-commands-queries.js';

export type MeasureOptions = {
  benchmark: string;
  phase: string;
  from?: string;
  to?: string;
  compare?: string;
  project?: string;
  json?: boolean;
};

const DEFAULT_NEXT_ACTIONS = [
  'Verify the benchmark id, the window bounds and the measurement paths.'
];

function nextActionsFor(error: unknown): string[] {
  if (!(error instanceof BenchmarkError)) return DEFAULT_NEXT_ACTIONS;
  switch (error.code) {
    case 'BENCHMARK_INSUFFICIENT_DATA':
      return [
        'Widen the window until at least 30 check-bearing keys are measurable and no more than 20% are unmeasured.',
        'Move-only keys are recorded as notApplicable and excluded from the share, so check that the transitions in this window recorded a prerequisite check event.'
      ];
    case 'BENCHMARK_WINDOW_IN_FUTURE':
      return [
        'Pass a --to at or before the current instant; a date-only --to reads as UTC midnight.',
        'Freeze the window again once the wall clock has reached the window end.'
      ];
    case 'BENCHMARK_WINDOW_BOUNDS_CONFLICT':
      return ['Pass either --to <iso> or --to-policy <path>, not both.'];
    case 'BENCHMARK_INVALID_WINDOW_BOUND':
      return [
        'Pass --from/--to as ISO 8601; a date-only bound reads as UTC midnight and a date-time needs Z or an offset.',
        'Or pass --to-policy <path> with a committed policy file.'
      ];
    case 'BENCHMARK_POLICY_NOT_COMMITTED':
      return ['Pass --to <iso> with the window end, or commit the policy file first.'];
    default:
      return DEFAULT_NEXT_ACTIONS;
  }
}

export function benchmarkFailure(
  command: string,
  error: unknown,
  projectRoot: string
): ResultEnvelope<{ projectRoot: string }> {
  const code = error instanceof BenchmarkError ? error.code : 'BENCHMARK_COMMAND_FAILED';
  return fail(command, code, getErrorMessage(error), { projectRoot }, nextActionsFor(error));
}

/** Read, verify and identity-check the before record named by `--compare`. */
function readComparableBefore(
  projectRoot: string,
  benchmarkId: string,
  comparePath: string
): BenchmarkMeasurement {
  const record = readMeasurementRecord(comparePath);
  if (record.phase !== 'before') {
    throw new BenchmarkError(
      'BENCHMARK_INVALID_PHASE',
      `--compare measurement must have phase 'before', received "${record.phase}": ${comparePath}`
    );
  }
  if (record.benchmarkId !== benchmarkId) {
    throw new BenchmarkError(
      'BENCHMARK_INVALID_MEASUREMENT',
      `--compare measurement benchmark "${record.benchmarkId}" does not match --benchmark "${benchmarkId}": ${comparePath}`
    );
  }
  verifyMeasurement(projectRoot, record);
  return record;
}

function measureEnvelopeData(
  result: BenchmarkMeasureResult,
  beforeRecord: BenchmarkMeasurement | null
): Record<string, unknown> {
  return {
    measurementPath: result.measurementPath,
    measurement: result.measurement,
    statistics: buildBenchmarkStatistics(result.measurement),
    ...(beforeRecord !== null
      ? { pairedComparison: buildPairedComparison(beforeRecord, result.measurement) }
      : {})
  };
}

export function runMeasure(io: ProgramIO, options: MeasureOptions): void {
  const projectRoot = resolveProjectRoot(options.project);
  if (options.phase !== 'before' && options.phase !== 'after') {
    printResult(
      io,
      fail(
        'observability.benchmark.measure',
        'BENCHMARK_INVALID_PHASE',
        `--phase must be 'before' or 'after', received "${options.phase}"`,
        { phase: options.phase },
        ['Pass --phase before or --phase after.']
      ),
      options.json
    );
    process.exitCode = 1;
    return;
  }
  try {
    const beforeRecord =
      options.compare === undefined
        ? null
        : readComparableBefore(projectRoot, options.benchmark, options.compare);
    const result: BenchmarkMeasureResult = measureBenchmark(projectRoot, {
      benchmarkId: options.benchmark,
      phase: options.phase,
      ...(options.from !== undefined ? { from: options.from } : {}),
      ...(options.to !== undefined ? { to: options.to } : {})
    });
    printResult(
      io,
      ok('observability.benchmark.measure', measureEnvelopeData(result, beforeRecord), []),
      options.json
    );
  } catch (error) {
    printResult(
      io,
      benchmarkFailure('observability.benchmark.measure', error, projectRoot),
      options.json
    );
    process.exitCode = 1;
  }
}
