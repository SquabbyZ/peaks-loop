// tests/unit/cli/commands/quality-toolchain-commands.test.ts
//
// `peaks quality api|e2e|ui|doctor` CLI wiring: option mapping, pass and
// not-run envelopes, exit codes, failure mapping and doctor JSON / human
// render. The tool runner and doctor service are injected so every branch of
// the command layer is reachable without spawning external tools.

import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { QualityInputError } from '../../../../src/services/quality/quality-types.js';
import type {
  ToolDoctorReport,
  ToolRunReport
} from '../../../../src/services/quality/quality-tool-types.js';

declareDimensions('tests/unit/cli/commands/quality-toolchain-commands.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type RunCall = { id: string; projectRoot: string; options: Record<string, unknown> };

const control = vi.hoisted(() => ({
  runImpl: null as null | ((call: RunCall) => Promise<unknown>),
  doctorImpl: null as null | ((root: string) => unknown),
  runCalls: [] as RunCall[],
  doctorCalls: [] as string[]
}));

vi.mock('../../../../src/services/quality/quality-tool-adapters.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/quality/quality-tool-adapters.js')
    >();
  return {
    ...actual,
    runQualityTool: async (
      input: Parameters<typeof actual.runQualityTool>[0]
    ): Promise<unknown> => {
      const call: RunCall = {
        id: input.id,
        projectRoot: input.projectRoot,
        options: { ...input.options }
      };
      control.runCalls.push(call);
      if (control.runImpl === null) throw new Error('runQualityTool stub not configured');
      return control.runImpl(call);
    }
  };
});

vi.mock('../../../../src/services/quality/quality-tool-doctor.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/quality/quality-tool-doctor.js')
    >();
  return {
    ...actual,
    runToolDoctor: (input: { projectRoot?: string } = {}): unknown => {
      const root = input.projectRoot ?? '';
      control.doctorCalls.push(root);
      if (control.doctorImpl === null) throw new Error('runToolDoctor stub not configured');
      return control.doctorImpl(root);
    }
  };
});

import { registerToolchainCommands } from '../../../../src/cli/commands/quality-toolchain-commands.js';

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
};

function runReport(overrides: Partial<ToolRunReport> = {}): ToolRunReport {
  return {
    schemaVersion: 'quality-tool-run/1',
    tool: { id: 'hoppscotch', version: '0.31.4' },
    status: 'pass',
    exitCode: 0,
    reasonCode: null,
    message: 'ok',
    evidencePath: null,
    outputPath: null,
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  };
}

function doctorReport(status: 'ready' | 'not-run'): ToolDoctorReport {
  const ready = status === 'ready';
  return {
    schemaVersion: 'quality-tool-doctor/1',
    status,
    summary: ready
      ? 'READY: 1/1 required tools available'
      : 'NOT-RUN: required tool(s) unavailable',
    rows: [
      {
        id: 'lighthouse',
        label: 'Lighthouse + Chrome',
        kind: 'required',
        external: false,
        status: ready ? 'ready' : 'blocked',
        version: ready ? '13.8.0' : null,
        remediation: ready ? 'available' : 'Lighthouse is missing'
      },
      {
        id: 'hoppscotch',
        label: 'Hoppscotch CLI',
        kind: 'optional',
        external: false,
        status: 'not-run',
        version: null,
        remediation: 'optional add-on'
      }
    ],
    checkedAt: '2026-01-01T00:00:00.000Z'
  };
}

async function runToolchain(args: string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number | undefined;
}> {
  const { io, captured } = makeCapturedIo();
  const quality = new Command('quality');
  quality.exitOverride();
  quality.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerToolchainCommands(quality, io);
  await quality.parseAsync(args, { from: 'user' });
  return {
    stdout: captured.text(),
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined
  };
}

describe('peaks quality toolchain commands', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-toolchain-cmd-');

  afterEach(() => {
    process.exitCode = undefined;
    control.runImpl = null;
    control.doctorImpl = null;
    control.runCalls.length = 0;
    control.doctorCalls.length = 0;
  });

  it('when the api wrapper passes, should map every hoppscotch option and exit 0', async () => {
    // given: a runner returning a pass report
    // when: quality api runs with collection, env, junit, delay, iterations and reuse
    // then: the runner receives the mapped options and the envelope reports QUALITY_TOOL_PASS
    const root = ws().path;
    control.runImpl = async () => runReport();
    const result = await runToolchain([
      'api',
      '--collection',
      'c.yaml',
      '--env',
      'e.yaml',
      '--junit',
      'j.xml',
      '--delay',
      '25',
      '--iterations',
      '3',
      '--reuse',
      'ev.json',
      '--project',
      root,
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(envelope).toMatchObject({
      ok: true,
      command: 'quality.tool.api',
      code: 'QUALITY_TOOL_PASS',
      data: { status: 'pass' }
    });
    expect(control.runCalls[0]).toMatchObject({
      id: 'hoppscotch',
      projectRoot: root,
      options: {
        collection: 'c.yaml',
        env: 'e.yaml',
        junit: 'j.xml',
        delayMs: 25,
        iterations: 3,
        reuse: 'ev.json'
      }
    });
  });

  it('when e2e passes with no files and no --project, should default files to empty and root to cwd', async () => {
    // given: a runner returning a pass report and a temp cwd
    // when: quality e2e runs with only --json
    // then: the runner sees an empty files array and the cwd as project root
    control.runImpl = async () => runReport({ tool: { id: 'e2e', version: '0.26.1' } });
    const result = await runToolchain(['e2e', '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(0);
    expect(envelope.code).toBe('QUALITY_TOOL_PASS');
    expect(envelope.command).toBe('quality.tool.e2e');
    expect(control.runCalls[0]).toMatchObject({
      id: 'e2e',
      projectRoot: process.cwd(),
      options: { files: [] }
    });
  });

  it('when e2e receives files and flags, should map them into the runner options', async () => {
    // given: a runner returning a pass report
    // when: quality e2e runs with files, config, grep, tag, headed and allow-external
    // then: every flag reaches the runner options and the exit code is 0
    const root = ws().path;
    control.runImpl = async () => runReport({ tool: { id: 'e2e', version: '0.26.1' } });
    const result = await runToolchain([
      'e2e',
      'specs/a.ts',
      '--config',
      'e2e.json',
      '--grep',
      'smoke',
      '--tag',
      'fast',
      '--headed',
      '--allow-external',
      '--project',
      root,
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    expect(control.runCalls[0]).toMatchObject({
      id: 'e2e',
      projectRoot: root,
      options: {
        files: ['specs/a.ts'],
        config: 'e2e.json',
        grep: 'smoke',
        tag: 'fast',
        headed: true,
        allowExternal: true
      }
    });
  });

  it('when the ui wrapper passes, should map the midscene input and options', async () => {
    // given: a runner returning a pass report
    // when: quality ui runs with an input, config, result dir, reporter and consent
    // then: the mapped options reach the runner and the envelope is a pass
    const root = ws().path;
    control.runImpl = async () => runReport({ tool: { id: 'midscene', version: '1.19.2' } });
    const result = await runToolchain([
      'ui',
      'case.yaml',
      '--config',
      'm.yaml',
      '--result-dir',
      'out',
      '--reporter',
      'verbose',
      '--allow-external',
      '--project',
      root,
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(0);
    expect(envelope.command).toBe('quality.tool.ui');
    expect(envelope.code).toBe('QUALITY_TOOL_PASS');
    expect(control.runCalls[0]).toMatchObject({
      id: 'midscene',
      projectRoot: root,
      options: {
        input: 'case.yaml',
        config: 'm.yaml',
        resultDir: 'out',
        reporter: 'verbose',
        allowExternal: true
      }
    });
  });

  it('when the runner reports not-run with a reason, should fail with that reason code and exit 2', async () => {
    // given: a runner returning a not-run report with QUALITY_TOOL_MISSING
    // when: quality api runs with --json
    // then: the failure envelope carries the reason code and exits 2
    control.runImpl = async () =>
      runReport({
        status: 'not-run',
        exitCode: null,
        reasonCode: 'QUALITY_TOOL_MISSING',
        message: 'tool missing'
      });
    const result = await runToolchain(['api', '--collection', 'c.yaml', '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(2);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QUALITY_TOOL_MISSING');
    expect(envelope.message).toBe('tool missing');
    expect(envelope.data.status).toBe('not-run');
  });

  it('when the runner reports a blocked run without a reason code, should default to QUALITY_TOOL_NOT_RUN', async () => {
    // given: a runner returning a blocked report whose reasonCode is null
    // when: quality ui runs with --json
    // then: both envelope code and fail code fall back to QUALITY_TOOL_NOT_RUN
    control.runImpl = async () =>
      runReport({ status: 'blocked', reasonCode: null, message: 'blocked' });
    const result = await runToolchain(['ui', 'case.yaml', '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(2);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QUALITY_TOOL_NOT_RUN');
  });

  it('when the runner throws a QualityInputError, should surface its code and exit 2', async () => {
    // given: a runner that throws a QualityInputError
    // when: quality api runs with --json
    // then: the envelope carries the QualityInputError code and a not-run status
    control.runImpl = async () => {
      throw new QualityInputError('QUALITY_TOOL_OPTION_REQUIRED', 'collection required');
    };
    const result = await runToolchain(['api', '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(2);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QUALITY_TOOL_OPTION_REQUIRED');
    expect(envelope.message).toBe('collection required');
    expect(envelope.data).toEqual({ status: 'not-run' });
  });

  it('when the runner throws a generic error in human mode, should print the failure to stderr', async () => {
    // given: a runner that throws a plain Error
    // when: quality e2e runs without --json
    // then: the failure is rendered on stderr with the generic code and exit 2
    control.runImpl = async () => {
      throw new Error('boom');
    };
    const result = await runToolchain(['e2e']);
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('QUALITY_TOOL_ERROR: boom');
  });

  it('when the doctor is ready, should return QUALITY_TOOL_READY in JSON and exit 0', async () => {
    // given: a doctor report with status ready
    // when: quality doctor runs with --project and --json
    // then: the envelope reports READY, the root was passed and exit is 0
    const root = ws().path;
    control.doctorImpl = () => doctorReport('ready');
    const result = await runToolchain(['doctor', '--project', root, '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(0);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'quality.doctor',
      code: 'QUALITY_TOOL_READY',
      data: { status: 'ready' }
    });
    expect(control.doctorCalls).toEqual([root]);
  });

  it('when the doctor is not-run in JSON mode, should fail with QUALITY_TOOL_NOT_RUN and exit 2', async () => {
    // given: a doctor report with status not-run
    // when: quality doctor runs with --json
    // then: the failure envelope carries the summary and exits 2
    control.doctorImpl = () => doctorReport('not-run');
    const result = await runToolchain(['doctor', '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(2);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QUALITY_TOOL_NOT_RUN');
    expect(envelope.message).toContain('NOT-RUN');
  });

  it('when the doctor runs in human mode, should print one line per row plus the summary', async () => {
    // given: a not-run doctor report with a blocked and an optional row
    // when: quality doctor runs without --json from the temp cwd
    // then: each formatted row and the summary reach stdout with exit 2
    control.doctorImpl = () => doctorReport('not-run');
    const result = await runToolchain(['doctor']);
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toContain('BLOCKED lighthouse');
    expect(result.stdout).toContain('OPTIONAL hoppscotch');
    expect(result.stdout).toContain('NOT-RUN: required tool(s) unavailable');
    expect(control.doctorCalls[0]).toBe(process.cwd());
  });
});
