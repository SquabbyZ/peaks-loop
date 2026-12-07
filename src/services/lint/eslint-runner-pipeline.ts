/**
 * Invocation resolution, report parsing and success-result assembly for the
 * ESLint runner. Extracted from `eslint-runner.ts` so that module stays under
 * the 300 raw-line cap; every state, reason string and budget is unchanged.
 */

import { type SpawnSyncOptions, type SpawnSyncReturns } from 'node:child_process';
import type { NonSharedBuffer } from 'node:buffer';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { resolveNpxInvocation } from './npx-resolver.js';
import {
  ESLINT_CONFIG_RUNTIME_PINS,
  ESLINT_PACKAGE_PINS,
  type EslintFinding,
  type EslintRunOptions,
  type EslintRunResult,
  type EslintState
} from './eslint-runner-types.js';
import { buildEslintArgs, emptyResult, summarize } from './eslint-runner-support.js';
import { parseEslintReport, type ParsedReport } from './eslint-report.js';

export function buildArgsOrFailure(
  options: EslintRunOptions,
  start: number
): { ok: true; args: string[] } | { ok: false; result: EslintRunResult } {
  try {
    return { ok: true, args: buildEslintArgs(options) };
  } catch (error: unknown) {
    return {
      ok: false,
      result: emptyResult(
        'execution-failed',
        start,
        error instanceof Error ? error.message : String(error),
        {
          reason: 'the eslint argument list could not be built'
        }
      )
    };
  }
}

export interface RunnerBudget {
  readonly timeoutMs: number;
  readonly maxBuffer: number;
}

export interface RunnerInvocation {
  command: string;
  invocationArgs: readonly string[];
  baseEnv: NodeJS.ProcessEnv;
  spawnOptions: SpawnSyncOptions;
}

export function resolveRunnerInvocation(
  projectRoot: string,
  args: string[],
  budget: RunnerBudget
): RunnerInvocation {
  // Invoke eslint via `node <node_modules/eslint/bin/eslint.js>` to bypass
  // the Windows .cmd shim entirely (Node 22 spawnSync cannot run .cmd
  // shims without shell:true, and shell:true mangles quoted args).
  const localEslintJs = join(projectRoot, 'node_modules', 'eslint', 'bin', 'eslint.js');
  const spawnOptions: SpawnSyncOptions = {
    cwd: projectRoot,
    encoding: 'utf8',
    windowsHide: true,
    timeout: budget.timeoutMs,
    maxBuffer: budget.maxBuffer
  };
  if (existsSync(localEslintJs)) {
    return {
      command: process.execPath,
      invocationArgs: [localEslintJs, ...args],
      baseEnv: process.env,
      spawnOptions
    };
  }
  // Fallback: resolve `npx` through the user's bundled npm install to
  // bypass the Windows .cmd shim + shell-quoting issues.
  const resolved = resolveNpxInvocation([
    '--package',
    `eslint@${ESLINT_PACKAGE_PINS.eslint}`,
    '--package',
    `@typescript-eslint/parser@${ESLINT_PACKAGE_PINS.typescriptEslintParser}`,
    '--package',
    `@typescript-eslint/eslint-plugin@${ESLINT_PACKAGE_PINS.typescriptEslintPlugin}`,
    '--package',
    `@eslint/js@${ESLINT_CONFIG_RUNTIME_PINS.eslintJs}`,
    '--package',
    `globals@${ESLINT_CONFIG_RUNTIME_PINS.globals}`,
    '--',
    'eslint',
    ...args
  ]);
  return {
    command: resolved.command,
    invocationArgs: resolved.args,
    baseEnv: resolved.baseEnv,
    spawnOptions
  };
}

export function parseStdoutReport(
  stdout: string,
  start: number
):
  | { ok: true; report: ParsedReport; parsedOutput: boolean }
  | { ok: false; result: EslintRunResult } {
  if (stdout.trim().length === 0) {
    return {
      ok: true,
      report: { findings: [], checkedFiles: 0, ignoredFiles: 0 },
      parsedOutput: false
    };
  }
  try {
    return { ok: true, report: parseEslintReport(stdout), parsedOutput: true };
  } catch {
    return {
      ok: false,
      result: emptyResult('execution-failed', start, stdout, {
        reason: `eslint stdout was not valid JSON (${stdout.length} bytes)`
      })
    };
  }
}

export interface MissingResultInput {
  readonly result: SpawnSyncReturns<string | NonSharedBuffer>;
  readonly findings: EslintFinding[];
  readonly parsedOutput: boolean;
  readonly stdout: string;
  readonly start: number;
}

export function eslintMissingResult(input: MissingResultInput): EslintRunResult | null {
  const { result, findings, parsedOutput, stdout, start } = input;
  // eslint exits 2 with an empty stdout when the scope matched no file at all.
  // That is an empty population (§2.41), not a missing toolchain.
  const stderr = typeof result.stderr === 'string' ? result.stderr : '';
  const noFilesMatched = /No files matching the pattern/.test(stderr);
  if (result.status !== 0 && findings.length === 0 && !parsedOutput && !noFilesMatched) {
    return emptyResult('eslint-missing', start, stderr.length > 0 ? stderr : stdout);
  }
  return null;
}

export function buildSuccessResult(params: {
  findings: EslintFinding[];
  waived: EslintFinding[];
  redLine: EslintRunResult['redLine'];
  checkedFiles: number;
  ignoredFiles: number;
  rawOutput: string;
  start: number;
  baselineEmpty: boolean;
  diffOnly: boolean;
  baselineFileProvided: boolean;
}): EslintRunResult {
  const finalState: EslintState =
    params.baselineEmpty && params.diffOnly && params.baselineFileProvided
      ? 'baseline-missing'
      : 'ok';
  return {
    state: finalState,
    findings: params.findings,
    summary: summarize(params.findings),
    durationMs: Date.now() - params.start,
    rawOutput: params.rawOutput,
    checkedFiles: params.checkedFiles,
    ignoredFiles: params.ignoredFiles,
    baselineWaived: params.waived,
    redLine: params.redLine
  };
}
