/**
 * `peaks code lint` — read-only ESLint verifier (Gate B5).
 *
 * PRD-002b slice: three subcommands expose the runner's new
 * incremental-first / no-touch-stockcode options to the CLI surface.
 *
 *   - `peaks lint baseline` — one-shot full-repo scan; writes
 *     `.peaks/lint/baseline.json`. Each project regenerates its own
 *     baseline (the file is project-aware, D6 binding). Whether that
 *     file is committed is the project's choice, and this repository
 *     commits it — `git ls-files` matches it here and `git check-ignore`
 *     reports it is NOT ignored (measured on this checkout). It is
 *     tracked deliberately, as the reference fixture the `baseline`
 *     subcommand's own nextAction describes. `file` keys are written
 *     repo-relative (`repoRelativeKey`), so a committed baseline stays
 *     valid on a different checkout — an absolute key would not.
 *   - `peaks lint check` — default; diffOnly=true + baselineFile
 *     waiver + redLineMode='baseline-aware'. This is the LLM-facing
 *     Gate B5 entry point.
 *   - `peaks lint --red-line` — write
 *     `.peaks/memory/lint-redline-summary.md` so the next LLM
 *     invocation can read the cross-project red-line before
 *     writing more code (supplementary S2 dual-track).
 */
import type { Command } from 'commander';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import { fail, ok } from 'peaks-loop-shared/result';
import { detectEslint } from '../../services/lint/detect-eslint.js';
import {
  runEslint,
  type EslintRunOptions,
  type EslintRunResult
} from '../../services/lint/eslint-runner.js';
import { emitBaseline } from './lint-baseline-command.js';
import { emitRules, type RulesOptions } from './lint-rules-command.js';

type LintOptions = {
  scope?: string;
  /**
   * Commander stores `--config <path>` as `options.config`; the internal
   * runner option keeps the name `configPath`.
   */
  config?: string;
  fix?: boolean;
  write?: boolean;
  timeoutMs?: string;
  json?: boolean;
  baselineFile?: string;
  redLine?: boolean;
  baseline?: boolean;
  allowEmpty?: boolean;
};

function parseTimeoutMs(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed) || parsed <= 0) {
    throw new Error(`--timeout-ms must be a positive integer; received "${value}"`);
  }
  return parsed;
}

function writeRedLineSummary(
  cwd: string,
  result: EslintRunResult
): { path: string; ruleIds: string[] } {
  const fullPath = join(cwd, '.peaks/memory/lint-redline-summary.md');
  mkdirSync(dirname(fullPath), { recursive: true });
  const lines: string[] = [];
  lines.push('---');
  lines.push('title: lint red-line summary (auto-generated)');
  lines.push('rid: 2026-08-06-eslint-strict-metrics');
  lines.push('generatedAt: ' + new Date().toISOString());
  lines.push('source: `peaks lint --red-line` (PRD-002b slice)');
  lines.push('---');
  lines.push('');
  lines.push('# Lint red-line summary');
  lines.push('');
  lines.push(
    '> LLM-facing card. The next LLM invocation MUST read this file before writing JS/TS code under the peaks-rd Gate B5 surface.'
  );
  lines.push('');
  lines.push('## Top ruleIds (sorted by baseline violation count)');
  lines.push('');
  if (result.redLine.length === 0) {
    lines.push(
      'No baseline violations recorded — project is lint-clean against the current baseline.'
    );
  } else {
    for (const entry of result.redLine) {
      lines.push(`- \`${entry.ruleId}\`: ${entry.count} occurrence${entry.count === 1 ? '' : 's'}`);
      for (const top of entry.topFiles) {
        lines.push(`    - ${top.file} (${top.count})`);
      }
    }
  }
  lines.push('');
  writeFileSync(fullPath, lines.join('\n'), 'utf8');
  return { path: fullPath, ruleIds: result.redLine.map((r) => r.ruleId) };
}

function checkRunOptions(
  options: LintOptions,
  cwd: string,
  timeoutMs: number | undefined
): EslintRunOptions {
  return {
    cwd,
    ...(options.scope !== undefined ? { scope: options.scope } : {}),
    ...(options.config !== undefined ? { configPath: options.config } : {}),
    ...(options.baselineFile !== undefined ? { baselineFile: options.baselineFile } : {}),
    ...(options.allowEmpty === true ? { allowEmpty: true } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {})
  };
}

/** §2.41: an opted-in empty population still warns instead of reading green. */
function populationWarnings(result: EslintRunResult): string[] {
  if (result.checkedFiles !== 0) return [];
  return [
    'checkedFiles=0 — the requested scope examined no files, so its finding count says nothing (--allow-empty opted in).'
  ];
}

function reportInvalidTimeout(
  io: ProgramIO,
  options: LintOptions,
  commandId: string,
  error: unknown
): void {
  printResult(
    io,
    fail(commandId, 'INVALID_TIMEOUT', getErrorMessage(error), { state: 'execution-failed' }, [
      'Re-run with --timeout-ms <positive integer>.'
    ]),
    options.json
  );
}

function registerDetectEslintCommand(lint: Command, io: ProgramIO): void {
  addJsonOption(
    lint
      .command('detect-eslint', { isDefault: false })
      .description(
        'Read-only probe: returns the 5-state ESLint runtime envelope (ready / eslint-missing / config-error / npx-failed / detection-failed).'
      )
  ).action((options: { json?: boolean }) => {
    const result = detectEslint();
    const envelope =
      result.state === 'ready'
        ? ok('code.lint.detect-eslint', result, [...result.warnings], [...result.nextActions])
        : fail(
            'code.lint.detect-eslint',
            result.state.toUpperCase().replace(/-/g, '_'),
            `eslint is not ready: ${result.state}`,
            result,
            [...result.nextActions]
          );
    printResult(io, envelope, options.json);
    if (result.state !== 'ready') {
      process.exitCode = 0; // soft-fail
    }
  });
}

function registerCheckCommand(lint: Command, io: ProgramIO): void {
  addJsonOption(
    lint
      .command('check', { isDefault: true })
      .description(
        'Run the read-only ESLint verifier on diff hunks + apply baseline waiver + emit red-line (default Gate B5 entry).'
      )
      .option('--scope <path>', 'lint scope (default: project root)')
      .option('--config <path>', 'explicit ESLint config path')
      .option('--timeout-ms <ms>', 'subprocess timeout in milliseconds (default 60000)')
      .option('--baseline-file <path>', 'baseline JSON path (default .peaks/lint/baseline.json)')
      .option('--red-line', 'also write .peaks/memory/lint-redline-summary.md')
      .option('--allow-empty', 'accept a scope that examined 0 files instead of refusing it')
  ).action((options: LintOptions) => {
    let timeoutMs: number | undefined;
    try {
      timeoutMs = parseTimeoutMs(options.timeoutMs);
    } catch (error: unknown) {
      reportInvalidTimeout(io, options, 'code.lint', error);
      return;
    }
    const cwd = process.cwd();
    const result = runEslint(checkRunOptions(options, cwd, timeoutMs));
    const extras: Record<string, unknown> = {};
    if (options.redLine === true) {
      extras.redLineSummary = writeRedLineSummary(cwd, result);
    }
    const envelope =
      result.state === 'ok' || result.state === 'baseline-missing'
        ? ok('code.lint', { ...result, ...extras }, populationWarnings(result), [])
        : fail(
            'code.lint',
            result.state.toUpperCase().replace(/-/g, '_'),
            `peaks code lint state: ${result.state}${result.reason === undefined ? '' : ` — ${result.reason}`}`,
            { ...result, ...extras },
            [
              'The reason above names which condition fired; a spawn timeout wants a larger --timeout-ms.'
            ]
          );
    printResult(io, envelope, options.json);
  });
}

function registerBaselineCommand(lint: Command, io: ProgramIO): void {
  addJsonOption(
    lint
      .command('baseline')
      .description(
        'One-shot full-repo scan; writes .peaks/lint/baseline.json with repo-relative file keys (project-level; this repository commits it as a reference fixture).'
      )
      .option('--scope <path>', 'lint scope (default: project root)')
      .option('--config <path>', 'explicit ESLint config path')
      .option('--timeout-ms <ms>', 'subprocess timeout in milliseconds (default 60000)')
      .option(
        '--baseline-file <path>',
        'baseline JSON path, read for existing waivers and written with the scan (default .peaks/lint/baseline.json)'
      )
      .option('--allow-empty', 'accept a scope that examined 0 files instead of refusing it')
  ).action((options: LintOptions) => {
    let timeoutMs: number | undefined;
    try {
      timeoutMs = parseTimeoutMs(options.timeoutMs);
    } catch (error: unknown) {
      reportInvalidTimeout(io, options, 'code.lint.baseline', error);
      return;
    }
    emitBaseline(io, options, timeoutMs);
  });
}

function registerRulesCommand(lint: Command, io: ProgramIO): void {
  addJsonOption(
    lint
      .command('rules')
      .description(
        "Read the rules in force for a file set: the project's own lint tooling, the language rule channel, and the curated rule sets."
      )
      .option('--files <files...>', 'the files to read the rules for')
      .option('--project <repo>', 'the project root (default: the current directory)')
  ).action((options: RulesOptions) => {
    emitRules(io, options);
  });
}

export function registerLintCommands(program: Command, io: ProgramIO): void {
  const lint = program
    .command('lint')
    .description(
      'Read-only ESLint verifier (peaks-rd Gate B5). Soft-fails when the toolchain is missing.'
    );
  registerDetectEslintCommand(lint, io);
  registerCheckCommand(lint, io);
  registerBaselineCommand(lint, io);
  registerRulesCommand(lint, io);
}
