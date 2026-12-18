/**
 * `peaks quality benchmark-check` — deterministic validator for the P5
 * reproducible benchmark evidence JSON (hyperfine protocol). Advisory only:
 * it never replaces the quality gate or runs a benchmark.
 */
import type { Command } from 'commander';
import { fail, ok } from 'peaks-loop-shared/result';

import {
  BenchmarkCheckInputError,
  runBenchmarkCheck
} from '../../services/quality/quality-benchmark-check.js';
import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';

const COMMAND = 'quality.benchmark-check';

export interface QualityBenchmarkCliOptions {
  input: string;
  project?: string;
  json?: boolean;
}

export function runQualityBenchmarkCheck(options: QualityBenchmarkCliOptions, io: ProgramIO): void {
  const projectRoot = options.project ?? process.cwd();
  try {
    const outcome = runBenchmarkCheck({ projectRoot, inputPath: options.input });
    if (!outcome.ok) {
      printResult(
        io,
        fail(
          COMMAND,
          'QUALITY_BENCH_INVALID',
          'benchmark evidence does not satisfy the reproducible benchmark contract',
          outcome,
          ['Fix the listed errors and rerun the check.']
        ),
        options.json === true
      );
      process.exitCode = 1;
      return;
    }
    printResult(
      io,
      ok(
        COMMAND,
        outcome.data,
        [...outcome.warnings],
        ['Supplemental evidence only; the quality gate still decides.']
      ),
      options.json === true
    );
  } catch (error) {
    const code = error instanceof BenchmarkCheckInputError ? error.code : 'QUALITY_BENCH_FAILED';
    printResult(
      io,
      fail(COMMAND, code, getErrorMessage(error), { projectRoot }, [
        'Pass a readable benchmark-evidence JSON inside the project root.'
      ]),
      options.json === true
    );
    process.exitCode = 1;
  }
}

export function registerQualityBenchmarkCommand(quality: Command, io: ProgramIO): void {
  addJsonOption(
    quality
      .command('benchmark-check')
      .description(
        'Validate hyperfine-style benchmark evidence JSON (warmup, runs, noise, verdict)'
      )
      .requiredOption('--input <json>', 'benchmark evidence JSON inside the project root')
      .option('--project <path>', 'project root (default: cwd)')
  ).action((options: QualityBenchmarkCliOptions) => runQualityBenchmarkCheck(options, io));
}
