/**
 * `src/cli/commands/observability-commands-benchmark.ts`
 *
 * `peaks observability benchmark freeze` writes the tracked benchmark artifact
 * under `.peaks/observability/benchmarks/`; `peaks observability benchmark
 * measure` writes a runtime measurement record under the session tree. The two
 * commands share the benchmark services so the split and scoring rule cannot
 * drift between the frozen baseline and its after-window rescore.
 */

import type { Command } from 'commander';
import { fail, ok, type ResultEnvelope } from 'peaks-loop-shared/result';

import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import {
  BENCHMARK_RELATIVE_DIR,
  freezeBenchmark,
  type BenchmarkFreezeResult
} from '../../services/observability/benchmark-artifact.js';
import {
  measureBenchmark,
  type BenchmarkMeasureResult
} from '../../services/observability/benchmark-measurement.js';
import { BenchmarkError } from '../../services/observability/benchmark-types.js';
import { resolveProjectRoot } from './observability-commands-queries.js';

type FreezeOptions = {
  id: string;
  from?: string;
  to?: string;
  project?: string;
  json?: boolean;
};

type MeasureOptions = {
  benchmark: string;
  phase: string;
  from?: string;
  to?: string;
  project?: string;
  json?: boolean;
};

function benchmarkFailure(
  command: string,
  error: unknown,
  projectRoot: string
): ResultEnvelope<{ projectRoot: string }> {
  const code = error instanceof BenchmarkError ? error.code : 'BENCHMARK_COMMAND_FAILED';
  const nextActions =
    error instanceof BenchmarkError && error.code === 'BENCHMARK_INSUFFICIENT_DATA'
      ? [
          'Widen the window until at least 30 check-bearing keys are measurable and no more than 20% are unmeasured.',
          'Move-only keys are recorded as notApplicable and excluded from the share, so check that the transitions in this window recorded a prerequisite check event.'
        ]
      : ['Verify the benchmark id, the window bounds and the measurement paths.'];
  return fail(command, code, getErrorMessage(error), { projectRoot }, nextActions);
}

function runFreeze(io: ProgramIO, options: FreezeOptions): void {
  const projectRoot = resolveProjectRoot(options.project);
  try {
    const result: BenchmarkFreezeResult = freezeBenchmark(projectRoot, {
      id: options.id,
      ...(options.from !== undefined ? { from: options.from } : {}),
      ...(options.to !== undefined ? { to: options.to } : {})
    });
    printResult(
      io,
      ok(
        'observability.benchmark.freeze',
        { artifactPath: result.artifactPath, benchmark: result.artifact },
        []
      ),
      options.json
    );
  } catch (error) {
    printResult(
      io,
      benchmarkFailure('observability.benchmark.freeze', error, projectRoot),
      options.json
    );
    process.exitCode = 1;
  }
}

function runMeasure(io: ProgramIO, options: MeasureOptions): void {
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
    const result: BenchmarkMeasureResult = measureBenchmark(projectRoot, {
      benchmarkId: options.benchmark,
      phase: options.phase,
      ...(options.from !== undefined ? { from: options.from } : {}),
      ...(options.to !== undefined ? { to: options.to } : {})
    });
    printResult(
      io,
      ok(
        'observability.benchmark.measure',
        { measurementPath: result.measurementPath, measurement: result.measurement },
        []
      ),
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

export function registerBenchmarkCommands(observability: Command, io: ProgramIO): void {
  const benchmark = observability
    .command('benchmark')
    .description(
      `Longitudinal first-pass benchmark. 'freeze' writes the tracked artifact at ${BENCHMARK_RELATIVE_DIR}/<id>.json with the 80/20 evaluation/holdout key split over check-bearing keys; 'measure' rescores a window under the same rule and writes a runtime record. Move-only keys are recorded as notApplicable and excluded.`
    );

  addJsonOption(
    benchmark
      .command('freeze')
      .description(
        `Freeze a benchmark over a window: every measured slice-transition key is ordered by time, the first 80% is the evaluation split and the last 20% is the holdout. Only check-bearing keys enter the population; move-only keys are recorded as notApplicable. Refuses insufficient-data windows. Writes ${BENCHMARK_RELATIVE_DIR}/<id>.json.`
      )
      .requiredOption('--id <benchmarkId>', 'stable benchmark id; becomes the artifact filename')
      .option('--from <iso>', 'inclusive lower bound on event timestamps (ISO 8601)')
      .option('--to <iso>', 'inclusive upper bound on event timestamps (ISO 8601)')
      .option('--project <path>', 'target project root (defaults to git root or cwd)')
  ).action((options: FreezeOptions) => runFreeze(io, options));

  addJsonOption(
    benchmark
      .command('measure')
      .description(
        'Rescore a window under a frozen benchmark sampling rule and write .peaks/_runtime/<sessionId>/observability/measurements/<benchmarkId>-<phase>-<windowId>.json. An insufficient-data window writes nothing. When no session is bound the record lands under the unknown-sid tree; it is hash verified and re-derived from the event streams before a proposal or the holdout guard trusts it.'
      )
      .requiredOption('--benchmark <id>', 'benchmark id written by `benchmark freeze`')
      .requiredOption('--phase <phase>', "measurement phase: 'before' or 'after'")
      .option('--from <iso>', 'inclusive lower bound; defaults to the benchmark window')
      .option('--to <iso>', 'inclusive upper bound; defaults to the benchmark window')
      .option('--project <path>', 'target project root (defaults to git root or cwd)')
  ).action((options: MeasureOptions) => runMeasure(io, options));
}
