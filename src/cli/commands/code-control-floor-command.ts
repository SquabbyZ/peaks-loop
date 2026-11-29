/**
 * `peaks code control floor` — the capability-floor benchmark surface.
 *
 * `run` executes the fixed probe registry and prints one line per probe plus
 * the verdict; `compare` reads two saved reports and judges whether they
 * describe the same floor. Both hang under the existing `peaks code control`
 * group and add no top-level verb.
 *
 * A non-passing verdict and a non-reproducible pair both surface as exit code
 * 2; refusals are raised as `CommanderError`, never `process.exit`, so a caller
 * that overrides exit observes a rejection instead of a terminated process.
 */

import { readFileSync } from 'node:fs';

import { CommanderError, type Command } from 'commander';
import { ok } from 'peaks-loop-shared/result';

import { addJsonOption, type ProgramIO } from '../cli-helpers.js';
import {
  BUILT_IN_PROBES,
  checkReproducible,
  runFloorBenchmark,
  type FloorProbeResult,
  type FloorReport
} from '../../services/control/floor-benchmark.js';

type RunOptions = {
  // Accepted for the uniform command facade; the built-in probes are
  // project-independent.
  project: string;
  json?: boolean;
};

type CompareOptions = {
  a: string;
  b: string;
  json?: boolean;
};

const UNREADABLE_CODE = 'FLOOR_REPORT_UNREADABLE';

function emit(io: ProgramIO, text: string): void {
  // The group is also registered without an output sink (the CLI tests do), so
  // a missing writer is silent rather than fatal; every real caller passes one.
  if (typeof io.stdout === 'function') io.stdout(text);
}

function emitJson(io: ProgramIO, command: string, data: unknown): void {
  emit(io, `${JSON.stringify(ok(command, data), null, 2)}\n`);
}

/** Whether one parsed entry carries the two fields reproducibility reads. */
function isFloorResult(entry: unknown): boolean {
  if (typeof entry !== 'object' || entry === null) return false;
  const { id, passed } = entry as { id?: unknown; passed?: unknown };
  return typeof id === 'string' && typeof passed === 'boolean';
}

/** Whether a parsed file is a report this command can compare. */
function isFloorReport(value: unknown): value is FloorReport {
  if (typeof value !== 'object' || value === null) return false;
  const { results } = value as { results?: unknown };
  return Array.isArray(results) && results.every(isFloorResult);
}

/** The parsed report, or a refusal naming the file that could not be used. */
function readReport(filePath: string): FloorReport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
  } catch {
    throw new CommanderError(2, UNREADABLE_CODE, `cannot read floor report: ${filePath}`);
  }
  if (!isFloorReport(parsed)) {
    throw new CommanderError(2, UNREADABLE_CODE, `not a floor report: ${filePath}`);
  }
  return parsed;
}

/** One human line: the outcome, the probe id, and what actually happened. */
function probeLine(result: FloorProbeResult): string {
  return `${result.passed ? 'pass' : 'fail'} ${result.id} ${result.detail}`;
}

function runFloor(opts: RunOptions, io: ProgramIO): void {
  const report = runFloorBenchmark(BUILT_IN_PROBES);
  if (opts.json === true) {
    emitJson(io, 'code.control.floor.run', report);
  } else {
    const lines = report.results.map(probeLine);
    emit(io, `${[...lines, `verdict=${report.verdict}`].join('\n')}\n`);
  }
  if (report.verdict !== 'pass') {
    throw new CommanderError(
      2,
      'FLOOR_BENCHMARK_NOT_PASS',
      `floor benchmark verdict is ${report.verdict}`
    );
  }
}

function compareReports(opts: CompareOptions, io: ProgramIO): void {
  const reproducible = checkReproducible(readReport(opts.a), readReport(opts.b));
  if (opts.json === true) {
    emitJson(io, 'code.control.floor.compare', { reproducible });
  } else {
    emit(io, `reproducible: ${String(reproducible)}\n`);
  }
  if (!reproducible) {
    throw new CommanderError(
      2,
      'FLOOR_NOT_REPRODUCIBLE',
      'the two floor reports do not describe the same floor'
    );
  }
}

/** Registers `peaks code control floor` and its subcommands. */
export function registerCodeControlFloorCommand(control: Command, io: ProgramIO): void {
  const floor = control
    .command('floor')
    .description('Run the capability-floor benchmark and compare two reports');

  addJsonOption(
    floor
      .command('run')
      .description('Run the built-in probes; exit 0 only for a passing verdict')
      .requiredOption('--project <path>', 'project root')
  ).action((opts: RunOptions) => runFloor(opts, io));

  addJsonOption(
    floor
      .command('compare')
      .description('Compare two saved floor reports; exit 0 only when reproducible')
      .requiredOption('--a <file>', 'first floor report file')
      .requiredOption('--b <file>', 'second floor report file')
  ).action((opts: CompareOptions) => compareReports(opts, io));
}
