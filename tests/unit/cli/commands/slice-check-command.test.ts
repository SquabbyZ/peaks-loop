// tests/unit/cli/commands/slice-check-command.test.ts
//
// `peaks slice check`: option forwarding, canonical project-root resolution,
// ready vs failed boundary warnings, JSON/text envelopes, missing-rid hint
// fallback and the caught SLICE_CHECK_FAILED failure path.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  canonicalCalls: [] as string[],
  canonicalResult: '/canonical/project',
  canonicalThrows: null as string | null,
  sliceCalls: [] as Array<Record<string, unknown>>,
  sliceResult: null as unknown,
  sliceThrows: null as string | null
}));

vi.mock('../../../../src/services/config/config-service.js', () => ({
  resolveCanonicalProjectRoot: (startPath: string) => {
    control.canonicalCalls.push(startPath);
    if (control.canonicalThrows !== null) throw new Error(control.canonicalThrows);
    return control.canonicalResult;
  }
}));

vi.mock('../../../../src/services/slice/slice-check-service.js', () => ({
  sliceCheck: async (options: Record<string, unknown>) => {
    control.sliceCalls.push(options);
    if (control.sliceThrows !== null) throw new Error(control.sliceThrows);
    return control.sliceResult;
  }
}));

import { registerSliceCheckCommand } from '../../../../src/cli/commands/slice-check-command.js';

declareDimensions('tests/unit/cli/commands/slice-check-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

type Stage = {
  name: string;
  description: string;
  status: 'pass' | 'fail' | 'skipped';
  durationMs: number;
  detail?: string;
};

let savedExitCode: typeof process.exitCode;

function passStages(): Stage[] {
  return [
    { name: 'typecheck', description: 'tsc', status: 'pass', durationMs: 1 },
    { name: 'unit-tests', description: 'vitest', status: 'pass', durationMs: 2 }
  ];
}

function baseResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    projectRoot: '/canonical/project',
    rid: 'REQ-1',
    stages: passStages(),
    unitTestsRunMode: 'changed',
    boundaryReady: true,
    totalDurationMs: 3,
    nextActions: ['peaks request transition REQ-1 --role rd --state qa-handoff'],
    ...overrides
  };
}

function failedStages(): Stage[] {
  return [
    { name: 'typecheck', description: 'tsc', status: 'fail', durationMs: 1, detail: 'TS error' },
    {
      name: 'unit-tests',
      description: 'vitest',
      status: 'fail',
      durationMs: 2,
      detail: '2 failed'
    },
    { name: 'review', description: 'fanout', status: 'pass', durationMs: 3 }
  ];
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.canonicalCalls.length = 0;
  control.canonicalResult = '/canonical/project';
  control.canonicalThrows = null;
  control.sliceCalls.length = 0;
  control.sliceResult = baseResult();
  control.sliceThrows = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

async function runCheck(args: readonly string[]): Promise<{
  captured: CapturedIo;
  envelope: Envelope;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const slice = program.command('slice');
  registerSliceCheckCommand(slice, io);
  process.exitCode = 0;
  await program.parseAsync(['slice', 'check', ...args], { from: 'user' });
  let envelope: Envelope;
  try {
    envelope = JSON.parse(captured.text()) as Envelope;
  } catch {
    envelope = { ok: false, command: '', data: {}, warnings: [], nextActions: [] };
  }
  return {
    captured,
    envelope,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(behavior) slice check option forwarding', () => {
  it('when a check succeeds, should forward the canonical root and default flags', async () => {
    // given: a passing slice-check result
    // when: slice check runs with --project, --rid and --json
    // then: the canonical root and false flags are forwarded and exit is 0
    const { envelope, exitCode } = await runCheck([
      '--project',
      '/nested/dir',
      '--rid',
      'REQ-1',
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(control.canonicalCalls).toEqual(['/nested/dir']);
    expect(control.sliceCalls[0]).toEqual({
      projectRoot: '/canonical/project',
      rid: 'REQ-1',
      refreshFanout: false,
      runTests: false,
      skipTests: false,
      allowPreExistingFailures: false
    });
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('slice.check');
    expect(envelope.warnings).toEqual([]);
    expect(envelope.nextActions).toEqual([
      'peaks request transition REQ-1 --role rd --state qa-handoff'
    ]);
  });

  it('when every flag is set, should forward each flag as true', async () => {
    // given: a passing slice-check result
    // when: slice check runs with all four boolean flags enabled
    // then: every flag reaches the service as true
    await runCheck([
      '--project',
      '/proj',
      '--rid',
      'REQ-2',
      '--refresh-fanout',
      '--run-tests',
      '--skip-tests',
      '--allow-pre-existing-failures',
      '--json'
    ]);
    expect(control.sliceCalls[0]).toMatchObject({
      rid: 'REQ-2',
      refreshFanout: true,
      runTests: true,
      skipTests: true,
      allowPreExistingFailures: true
    });
  });

  it('when --rid is absent or empty, should omit the rid key from the service input', async () => {
    // given: a passing result and no real --rid value
    // when: slice check runs without --rid and then with an empty --rid
    // then: neither call passes a rid property
    await runCheck(['--project', '/proj', '--json']);
    await runCheck(['--project', '/proj', '--rid', '', '--json']);
    expect('rid' in (control.sliceCalls[0] ?? {})).toBe(false);
    expect('rid' in (control.sliceCalls[1] ?? {})).toBe(false);
  });
});

describe('(render) slice check envelopes', () => {
  it('when stages fail, should add the failure-count warning and exit 1', async () => {
    // given: a result with two failing stages out of three
    // when: slice check runs as JSON
    // then: the ok envelope carries the boundary warning and exit is 1
    control.sliceResult = baseResult({
      stages: failedStages(),
      boundaryReady: false,
      nextActions: ['Fix typecheck: TS error', 'Fix unit-tests: 2 failed']
    });
    const { envelope, exitCode } = await runCheck(['--project', '/proj', '--json']);
    expect(exitCode).toBe(1);
    expect(envelope.ok).toBe(true);
    expect(envelope.warnings).toEqual([
      '2 of 3 stages failed. 边界 NOT ready -- fix the failures and re-run, or proceed at your own risk.'
    ]);
    expect(envelope.nextActions).toEqual(['Fix typecheck: TS error', 'Fix unit-tests: 2 failed']);
  });

  it('when output is not JSON and stages fail, should print data to stdout and warnings to stderr', async () => {
    // given: a failing result and no --json flag
    // when: slice check runs
    // then: stdout carries the payload, stderr carries the warning and exit is 1
    control.sliceResult = baseResult({
      stages: failedStages(),
      boundaryReady: false,
      nextActions: ['Fix typecheck: TS error', 'Fix unit-tests: 2 failed']
    });
    const { captured, exitCode } = await runCheck(['--project', '/proj']);
    expect(exitCode).toBe(1);
    expect(captured.stderrText()).toContain(
      'warning: 2 of 3 stages failed. 边界 NOT ready -- fix the failures and re-run, or proceed at your own risk.'
    );
    const payload = JSON.parse(captured.stdout[0] ?? '{}') as Record<string, unknown>;
    expect(payload['boundaryReady']).toBe(false);
    expect(captured.text()).toContain('next: Fix typecheck: TS error');
  });

  it('when output is not JSON and the check passes, should print only the payload', async () => {
    // given: a passing result and no --json flag
    // when: slice check runs
    // then: stdout carries the payload with no stderr warning and exit is 0
    const { captured, exitCode } = await runCheck(['--project', '/proj', '--rid', 'REQ-1']);
    expect(exitCode).toBe(0);
    expect(captured.stderrText()).toBe('');
    const payload = JSON.parse(captured.stdout[0] ?? '{}') as Record<string, unknown>;
    expect(payload['boundaryReady']).toBe(true);
  });
});

describe('(integration) slice check failure handling', () => {
  it('when the service throws with a rid, should report SLICE_CHECK_FAILED and exit 1', async () => {
    // given: sliceCheck throwing an error and a supplied rid
    // when: slice check runs as JSON with --project
    // then: the failure envelope carries the error, project root and rid hint
    control.sliceThrows = 'slice check exploded';
    const { envelope, exitCode } = await runCheck([
      '--project',
      '/proj',
      '--rid',
      'REQ-9',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'slice.check',
      code: 'SLICE_CHECK_FAILED',
      message: 'slice check exploded',
      data: { projectRoot: '/proj' }
    });
    expect(envelope.nextActions).toEqual([
      'Verify the project path is a peaks repo and --rid names a slice (letters, digits, dots, underscores or dashes): REQ-9'
    ]);
  });

  it('when the service throws without a rid or project, should use the no-rid hint and default root', async () => {
    // given: sliceCheck throwing and no --rid or --project flags
    // when: slice check runs as JSON
    // then: projectRoot defaults to "." and the hint says no --rid given
    control.sliceThrows = 'no rid';
    const { envelope, exitCode } = await runCheck(['--json']);
    expect(exitCode).toBe(1);
    expect(envelope.data).toEqual({ projectRoot: '.' });
    expect(envelope.nextActions[0]).toContain(': (no --rid given)');
    expect(control.canonicalCalls).toEqual(['.']);
  });

  it('when the project-root resolver throws, should map it to SLICE_CHECK_FAILED', async () => {
    // given: resolveCanonicalProjectRoot throwing before the service is called
    // when: slice check runs as JSON
    // then: the failure envelope is produced and sliceCheck is never invoked
    control.canonicalThrows = 'root failed';
    const { envelope, exitCode } = await runCheck(['--project', '/proj', '--json']);
    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('SLICE_CHECK_FAILED');
    expect(envelope.message).toBe('root failed');
    expect(control.sliceCalls).toEqual([]);
  });
});

describe('(a11y) human-facing check failure output', () => {
  it('when the service throws without --json, should print the failure to stderr', async () => {
    // given: sliceCheck throwing and no JSON flag
    // when: slice check runs with a rid
    // then: stdout stays empty and stderr names SLICE_CHECK_FAILED and the hint
    control.sliceThrows = 'boom';
    const { captured, exitCode } = await runCheck(['--project', '/proj', '--rid', 'REQ-3']);
    expect(exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('SLICE_CHECK_FAILED: boom');
    expect(captured.stderrText()).toContain('--rid names a slice');
    expect(captured.stderrText()).toContain(': REQ-3');
  });
});
