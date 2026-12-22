// tests/unit/cli/commands/lint-commands-branches.test.ts
//
// Branch coverage for `peaks lint`: timeout validation, option forwarding,
// envelope state mapping, the allow-empty population warning, the red-line
// markdown summary, the baseline timeout path, and the detect-eslint soft-fail.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import type {
  EslintRunOptions,
  EslintRunResult
} from '../../../../src/services/lint/eslint-runner-types.js';

declareDimensions('tests/unit/cli/commands/lint-commands-branches.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  runEslint: vi.fn(),
  detectEslint: vi.fn()
}));

vi.mock('../../../../src/services/lint/detect-eslint.js', () => ({
  detectEslint: (...args: unknown[]) => control.detectEslint(...args)
}));

vi.mock('../../../../src/services/lint/eslint-runner.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/lint/eslint-runner.js')>();
  return {
    ...actual,
    runEslint: (...args: unknown[]) => control.runEslint(...args)
  };
});

import { registerLintCommands } from '../../../../src/cli/commands/lint-commands.js';

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

function makeResult(overrides: Partial<EslintRunResult> = {}): EslintRunResult {
  return {
    state: 'ok',
    findings: [],
    summary: { error: 0, warn: 0, info: 0 },
    durationMs: 1,
    rawOutput: '[]',
    checkedFiles: 1,
    ignoredFiles: 0,
    baselineWaived: [],
    redLine: [],
    ...overrides
  };
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

async function runLint(
  args: readonly string[]
): Promise<{ captured: CapturedIo; exitCode: string | number | null | undefined }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerLintCommands(program, io);
  process.exitCode = 0;
  await program.parseAsync(['lint', ...args], { from: 'user' });
  return { captured, exitCode: process.exitCode };
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  ws = useTmpWorkspace('peaks-lint-branches-');
  control.runEslint.mockReset();
  control.detectEslint.mockReset();
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

describe('(behavior) option validation and state mapping', () => {
  it('when --timeout-ms is not a positive integer, should fail INVALID_TIMEOUT before the runner', async () => {
    // given: a lint check invocation with a non-numeric timeout
    // when: the check action parses the timeout
    // then: INVALID_TIMEOUT is printed and runEslint is never called
    const { captured, exitCode } = await runLint(['check', '--timeout-ms', 'abc']);

    expect(control.runEslint).not.toHaveBeenCalled();
    expect(String(exitCode)).toBe('0');
    expect(captured.stdout.join('\n')).toBe('');
    expect(captured.stderr.join('\n')).toContain(
      'INVALID_TIMEOUT: --timeout-ms must be a positive integer; received "abc"'
    );
  });

  it('when --timeout-ms is zero, should reject it as non-positive', async () => {
    // given: a lint check invocation with a zero timeout
    // when: the check action parses the timeout
    // then: the INVALID_TIMEOUT JSON envelope names the invalid flag
    const { captured } = await runLint(['check', '--timeout-ms', '0', '--json']);

    expect(control.runEslint).not.toHaveBeenCalled();
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'code.lint',
      code: 'INVALID_TIMEOUT',
      data: { state: 'execution-failed' }
    });
    expect(envelope.message).toContain('received "0"');
  });

  it('when check receives every forwarding option, should pass each one to the runner', async () => {
    // given: a runner result for a populated scope
    // when: check runs with scope, config, baseline, allow-empty and timeout
    // then: the runner receives exactly those translated option names
    control.runEslint.mockReturnValue(makeResult({ state: 'ok', checkedFiles: 2 }));
    const { captured } = await runLint([
      'check',
      '--scope',
      'src',
      '--config',
      'cfg.cjs',
      '--baseline-file',
      'base.json',
      '--allow-empty',
      '--timeout-ms',
      '1234',
      '--json'
    ]);

    expect(control.runEslint).toHaveBeenCalledTimes(1);
    const options = (control.runEslint.mock.calls[0]?.[0] ?? {}) as EslintRunOptions;
    expect(options.cwd.toLowerCase()).toBe(ws.path.toLowerCase());
    expect(options).toMatchObject({
      scope: 'src',
      configPath: 'cfg.cjs',
      baselineFile: 'base.json',
      allowEmpty: true,
      timeoutMs: 1234
    });
    expect(envelopeOf(captured).ok).toBe(true);
  });

  it('when check receives no optional flags, should forward only the cwd', async () => {
    // given: a runner result for a clean run
    // when: check runs with only --json
    // then: no scope, config, baseline, allowEmpty or timeout keys are added
    control.runEslint.mockReturnValue(makeResult());
    await runLint(['check', '--json']);

    const options = (control.runEslint.mock.calls[0]?.[0] ?? {}) as EslintRunOptions;
    expect(options).toEqual({ cwd: process.cwd() });
  });

  it('when check sees baseline-missing, should report success with that state', async () => {
    // given: a runner result in the baseline-missing state
    // when: check runs in JSON mode
    // then: the envelope is ok and carries the baseline-missing data
    control.runEslint.mockReturnValue(makeResult({ state: 'baseline-missing', checkedFiles: 3 }));
    const { captured } = await runLint(['check', '--json']);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data['state']).toBe('baseline-missing');
    expect(envelope.warnings).toEqual([]);
  });

  it('when check sees a failed state with a reason, should include the reason suffix', async () => {
    // given: a runner result in execution-failed with a reason
    // when: check runs in JSON mode
    // then: the failure code converts underscores and the message names the reason
    control.runEslint.mockReturnValue(
      makeResult({
        state: 'execution-failed',
        checkedFiles: 0,
        reason: 'eslint stdout was not valid JSON'
      })
    );
    const { captured } = await runLint(['check', '--json']);

    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'code.lint',
      code: 'EXECUTION_FAILED',
      message: 'peaks code lint state: execution-failed — eslint stdout was not valid JSON'
    });
    expect(envelope.nextActions).toHaveLength(1);
  });

  it('when check sees a failed state without a reason, should omit the reason suffix', async () => {
    // given: a runner result in eslint-missing with no reason field
    // when: check runs in JSON mode
    // then: the message stops at the state name
    control.runEslint.mockReturnValue(makeResult({ state: 'eslint-missing', checkedFiles: 0 }));
    const { captured } = await runLint(['check', '--json']);

    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'ESLINT_MISSING',
      message: 'peaks code lint state: eslint-missing'
    });
  });

  it('when an opted-in empty population is reported, should attach the population warning', async () => {
    // given: a runner result with checkedFiles 0 returned under allow-empty
    // when: check runs with --allow-empty
    // then: the envelope is ok but warns that the finding count says nothing
    control.runEslint.mockReturnValue(makeResult({ state: 'ok', checkedFiles: 0 }));
    const { captured } = await runLint(['check', '--allow-empty', '--json']);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.warnings).toEqual([
      'checkedFiles=0 — the requested scope examined no files, so its finding count says nothing (--allow-empty opted in).'
    ]);
  });
});

describe('(render) red-line markdown summary', () => {
  it('when --red-line runs with an empty baseline, should write the lint-clean summary', async () => {
    // given: a runner result with no baseline red-line entries
    // when: check runs with --red-line in JSON mode
    // then: the summary file is written with the clean message and ruleIds []
    control.runEslint.mockReturnValue(makeResult({ checkedFiles: 1, redLine: [] }));
    const { captured } = await runLint(['check', '--red-line', '--json']);

    const envelope = envelopeOf(captured);
    const summary = envelope.data['redLineSummary'] as { path: string; ruleIds: string[] };
    expect(summary.ruleIds).toEqual([]);
    expect(summary.path).toBe(join(ws.path, '.peaks', 'memory', 'lint-redline-summary.md'));
    expect(existsSync(summary.path)).toBe(true);
    const content = readFileSync(summary.path, 'utf8');
    expect(content).toContain('# Lint red-line summary');
    expect(content).toContain(
      'No baseline violations recorded — project is lint-clean against the current baseline.'
    );
  });

  it('when --red-line runs with violations, should singularize one count and list top files', async () => {
    // given: runner red-line entries with a count of one and two
    // when: check runs with --red-line
    // then: the markdown uses "occurrence" / "occurrences" and prints each top file
    control.runEslint.mockReturnValue(
      makeResult({
        checkedFiles: 4,
        redLine: [
          { ruleId: 'rule-one', count: 1, topFiles: [{ file: 'src/a.ts', count: 1 }] },
          {
            ruleId: 'rule-two',
            count: 2,
            topFiles: [
              { file: 'src/b.ts', count: 2 },
              { file: 'src/c.ts', count: 1 }
            ]
          }
        ]
      })
    );
    const { captured } = await runLint(['check', '--red-line', '--json']);

    const envelope = envelopeOf(captured);
    const summary = envelope.data['redLineSummary'] as { path: string; ruleIds: string[] };
    expect(summary.ruleIds).toEqual(['rule-one', 'rule-two']);
    const content = readFileSync(summary.path, 'utf8');
    expect(content).toContain('- `rule-one`: 1 occurrence\n    - src/a.ts (1)');
    expect(content).toContain('- `rule-two`: 2 occurrences');
    expect(content).toContain('    - src/b.ts (2)');
    expect(content).toContain('    - src/c.ts (1)');
  });

  it('when detect-eslint is not ready in JSON mode, should print a failure envelope with state data', async () => {
    // given: a detect result in the npx-failed state
    // when: lint detect-eslint runs in JSON mode
    // then: the envelope code is NPX_FAILED, ok false and exit stays soft-zero
    control.detectEslint.mockReturnValue({
      state: 'npx-failed',
      npxAvailable: false,
      pinnedVersions: {},
      warnings: ['npx is not on PATH'],
      nextActions: ['install node']
    });
    const { captured, exitCode } = await runLint(['detect-eslint', '--json']);

    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'code.lint.detect-eslint',
      code: 'NPX_FAILED',
      message: 'eslint is not ready: npx-failed',
      warnings: [],
      nextActions: ['install node']
    });
    expect(envelope.data).toMatchObject({ state: 'npx-failed', npxAvailable: false });
    expect(String(exitCode)).toBe('0');
  });
});

describe('(integration) baseline wiring and valid detect-eslint', () => {
  it('when detect-eslint is ready, should print its warnings and next actions in an ok envelope', async () => {
    // given: a ready detect result carrying a warning and a next action
    // when: lint detect-eslint runs in JSON mode
    // then: the ok envelope carries both arrays through
    control.detectEslint.mockReturnValue({
      state: 'ready',
      npxAvailable: true,
      pinnedVersions: { eslint: '1' },
      warnings: ['registry slow'],
      nextActions: ['retry later']
    });
    const { captured } = await runLint(['detect-eslint', '--json']);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.warnings).toEqual(['registry slow']);
    expect(envelope.nextActions).toEqual(['retry later']);
    expect(envelope.data['state']).toBe('ready');
  });

  it('when baseline gets an invalid timeout, should reject it before the runner', async () => {
    // given: a lint baseline invocation with a zero timeout
    // when: the baseline action parses the timeout
    // then: INVALID_TIMEOUT is reported for code.lint.baseline
    const { captured } = await runLint(['baseline', '--timeout-ms', '0', '--json']);

    expect(control.runEslint).not.toHaveBeenCalled();
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'code.lint.baseline',
      code: 'INVALID_TIMEOUT'
    });
  });

  it('when baseline receives every forwarding option, should pass them with diffOnly false', async () => {
    // given: a runner result in a failed state so no baseline file is written
    // when: lint baseline runs with scope, config, baseline-file, allow-empty and timeout
    // then: the runner receives the named options and the baseline failure envelope
    control.runEslint.mockReturnValue(
      makeResult({ state: 'execution-failed', reason: 'boom', checkedFiles: 0 })
    );
    const { captured } = await runLint([
      'baseline',
      '--scope',
      'lib',
      '--config',
      'c.cjs',
      '--baseline-file',
      'b.json',
      '--allow-empty',
      '--timeout-ms',
      '500',
      '--json'
    ]);

    const options = (control.runEslint.mock.calls[0]?.[0] ?? {}) as EslintRunOptions;
    expect(options).toMatchObject({
      diffOnly: false,
      baselineFile: 'b.json',
      scope: 'lib',
      configPath: 'c.cjs',
      allowEmpty: true,
      timeoutMs: 500
    });
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'code.lint.baseline',
      code: 'EXECUTION_FAILED'
    });
  });

  it('when baseline gets no optional flags, should use the default baseline file', async () => {
    // given: a runner result in a failed state
    // when: lint baseline runs with only --json
    // then: the runner receives the default baseline path and omits the other flags
    control.runEslint.mockReturnValue(
      makeResult({ state: 'execution-failed', reason: 'x', checkedFiles: 0 })
    );
    await runLint(['baseline', '--json']);

    const options = (control.runEslint.mock.calls[0]?.[0] ?? {}) as EslintRunOptions;
    expect(options).toEqual({
      cwd: process.cwd(),
      diffOnly: false,
      baselineFile: '.peaks/lint/baseline.json'
    });
  });

  it('when lint rules is invoked without files, should refuse with NO_FILES', async () => {
    // given: a registered lint command tree
    // when: the rules subcommand runs with no file arguments
    // then: emitRules refuses with NO_FILES and sets exit code 1
    const { captured, exitCode } = await runLint(['rules', '--json']);

    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'code.lint.rules',
      code: 'NO_FILES'
    });
    expect(exitCode).toBe(1);
  });
});

describe('(a11y) human-readable diagnostics', () => {
  it('when detect-eslint fails without --json, should write the failure to stderr', async () => {
    // given: a detect result in the npx-failed state
    // when: lint detect-eslint runs without --json
    // then: stderr names the normalized code and the reason
    control.detectEslint.mockReturnValue({
      state: 'npx-failed',
      npxAvailable: false,
      pinnedVersions: {},
      warnings: [],
      nextActions: ['install node']
    });
    const { captured } = await runLint(['detect-eslint']);

    expect(captured.stdout.join('\n')).toBe('');
    expect(captured.stderr.join('\n')).toContain('NPX_FAILED: eslint is not ready: npx-failed');
    expect(captured.stderr.join('\n')).toContain('- install node');
  });
});
