/**
 * `src/cli/commands/observability-commands-benchmark.ts`
 *
 * `peaks observability benchmark freeze` writes the tracked benchmark artifact
 * under `.peaks/observability/benchmarks/`; `peaks observability benchmark
 * measure` writes a runtime measurement record under the session tree; and
 * `peaks observability benchmark after-window` reports whether that record can
 * be taken now without writing anything. The commands share the benchmark
 * services so the split and scoring rule cannot drift between the frozen
 * baseline and its after-window rescore.
 */

import type { Command } from 'commander';
import { fail, ok } from 'peaks-loop-shared/result';

import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import {
  BENCHMARK_RELATIVE_DIR,
  freezeBenchmark,
  type BenchmarkFreezeResult
} from '../../services/observability/benchmark-artifact.js';
import { buildBenchmarkStatistics } from '../../services/observability/benchmark-statistics.js';
import { BenchmarkError } from '../../services/observability/benchmark-types.js';
import {
  PolicyCommitError,
  policyCommitInstant
} from '../../services/observability/policy-commit-instant.js';
import {
  AFTER_WINDOW_POLICY_RELATIVE_PATH,
  AfterWindowProbeError,
  probeAfterWindow,
  type AfterWindowProbeResult
} from '../../services/observability/after-window-probe.js';
import { resolveProjectRoot } from './observability-commands-queries.js';
import {
  benchmarkFailure,
  runMeasure,
  type MeasureOptions
} from './observability-commands-benchmark-measure.js';

type FreezeOptions = {
  id: string;
  from?: string;
  to?: string;
  toPolicy?: string;
  project?: string;
  json?: boolean;
};

type AfterWindowOptions = {
  benchmark: string;
  since?: string;
  policy?: string;
  project?: string;
  json?: boolean;
};

/** The freeze window end: `--to`, or the policy file's landing commit. */
function resolveFreezeTo(projectRoot: string, options: FreezeOptions): string | undefined {
  if (options.to !== undefined && options.toPolicy !== undefined) {
    throw new BenchmarkError(
      'BENCHMARK_WINDOW_BOUNDS_CONFLICT',
      '--to and --to-policy both name the window end; pass exactly one'
    );
  }
  if (options.toPolicy === undefined) return options.to;
  let instant: string | null;
  try {
    instant = policyCommitInstant(projectRoot, options.toPolicy);
  } catch (error) {
    if (error instanceof PolicyCommitError) {
      throw new BenchmarkError('BENCHMARK_INVALID_WINDOW_BOUND', error.message);
    }
    throw error;
  }
  if (instant === null) {
    throw new BenchmarkError(
      'BENCHMARK_POLICY_NOT_COMMITTED',
      `no commit records a change to ${options.toPolicy}; pass --to <iso> instead`
    );
  }
  return instant;
}

function runFreeze(io: ProgramIO, options: FreezeOptions): void {
  const projectRoot = resolveProjectRoot(options.project);
  try {
    const to = resolveFreezeTo(projectRoot, options);
    const result: BenchmarkFreezeResult = freezeBenchmark(projectRoot, {
      id: options.id,
      ...(options.from !== undefined ? { from: options.from } : {}),
      ...(to !== undefined ? { to } : {})
    });
    printResult(
      io,
      ok(
        'observability.benchmark.freeze',
        {
          artifactPath: result.artifactPath,
          benchmark: result.artifact,
          statistics: buildBenchmarkStatistics(result.artifact)
        },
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

function runAfterWindow(io: ProgramIO, options: AfterWindowOptions): void {
  const projectRoot = resolveProjectRoot(options.project);
  try {
    const result: AfterWindowProbeResult = probeAfterWindow({
      projectRoot,
      benchmarkId: options.benchmark,
      ...(options.since !== undefined ? { since: options.since } : {}),
      ...(options.policy !== undefined ? { policy: options.policy } : {})
    });
    // The readiness verdict, its refusal, the overlap warning and the next
    // command all travel inside `data`, so one `--json` read is self-contained.
    printResult(io, ok('observability.benchmark.after-window', result), options.json);
  } catch (error) {
    const code =
      error instanceof BenchmarkError || error instanceof AfterWindowProbeError
        ? error.code
        : 'BENCHMARK_COMMAND_FAILED';
    const nextActions =
      code === 'AFTER_WINDOW_POLICY_NOT_COMMITTED' || code === 'AFTER_WINDOW_INVALID_SINCE'
        ? ['Pass --since <iso> with the UTC instant the policy landed.']
        : ['Verify the benchmark id and the policy path.'];
    printResult(
      io,
      fail(
        'observability.benchmark.after-window',
        code,
        getErrorMessage(error),
        { projectRoot },
        nextActions
      ),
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
        `Freeze a benchmark over a window: every measured slice-transition key is ordered by time, the first 80% is the evaluation split and the last 20% is the holdout. Only check-bearing keys enter the population; move-only keys are recorded as notApplicable. Refuses insufficient-data windows and a window end later than the freeze instant. Writes ${BENCHMARK_RELATIVE_DIR}/<id>.json.`
      )
      .requiredOption('--id <benchmarkId>', 'stable benchmark id; becomes the artifact filename')
      .option('--from <iso>', 'inclusive lower bound on event timestamps (ISO 8601)')
      .option('--to <iso>', 'inclusive upper bound (ISO 8601); not later than now')
      .option('--to-policy <path>', 'policy file landing commit ends the window; not with --to')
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
      .option(
        '--compare <beforeMeasurementPath>',
        'verified before measurement record to pair against; adds pairedComparison to the JSON envelope'
      )
      .option('--project <path>', 'target project root (defaults to git root or cwd)')
  ).action((options: MeasureOptions) => runMeasure(io, options));

  addJsonOption(
    benchmark
      .command('after-window')
      .description(
        "Report whether the after window can be measured now. The window starts at the policy file's landing commit (override with --since) and ends at the current UTC instant; the window is rescanned through the same rule as `measure` and nothing is written. Reports readiness, the exact refusal `measure` would raise, whether this window already has a record, and any overlap with the frozen baseline."
      )
      .requiredOption('--benchmark <id>', 'benchmark id written by `benchmark freeze`')
      .option('--since <iso>', "window start; defaults to the policy file's landing commit")
      .option(
        '--policy <path>',
        `tracked policy file whose landing commit starts the window (default ${AFTER_WINDOW_POLICY_RELATIVE_PATH})`
      )
      .option('--project <path>', 'target project root (defaults to git root or cwd)')
  ).action((options: AfterWindowOptions) => runAfterWindow(io, options));
}
