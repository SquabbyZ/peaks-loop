// tests/unit/cli/commands/worktree-lease-gc-command.test.ts
//
// `peaks worktree gc`: store-missing and ok gc results, option forwarding,
// dry-run suppression of metrics, store-reading failures, malformed warnings,
// per-lease observability emission and the GC_FAILED envelope/exit code.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  projectRoot: '/mock/project',
  sessionId: 'sid-default',
  listResult: null as unknown,
  listThrows: false,
  listDirs: [] as string[],
  runGcInputs: [] as Array<Record<string, unknown>>,
  runGcResult: null as unknown,
  runGcThrows: false,
  emitted: [] as Array<Record<string, unknown>>,
  effectsNow: [] as number[]
}));

vi.mock('peaks-loop-workspace-runtime', () => ({
  defaultStateRoot: (projectRoot: string) => `${projectRoot}/state`,
  sessionRuntimeDir: ({ stateRoot, sessionId }: { stateRoot: string; sessionId: string }) =>
    `${stateRoot}/sessions/${sessionId}`,
  leaseStoreDir: (dir: string) => `${dir}/worktree-leases`,
  listLeasesSync: (storeDir: string) => {
    control.listDirs.push(storeDir);
    if (control.listThrows) throw new Error('store read boom');
    return control.listResult;
  },
  runGc: (input: Record<string, unknown>, effects: unknown) => {
    control.runGcInputs.push({ ...input, effects });
    if (control.runGcThrows) throw new Error('sweep boom');
    return control.runGcResult;
  }
}));

vi.mock('../../../../src/cli/commands/worktree-lease-effects.js', () => ({
  leaseEffects: (now: number) => {
    control.effectsNow.push(now);
    return { now };
  }
}));

vi.mock('../../../../src/cli/commands/worktree-lease-session.js', () => ({
  resolveProjectRoot: (options: { project?: string }) => options.project ?? control.projectRoot,
  resolveSessionId: (options: { session?: string }) => options.session ?? control.sessionId,
  joinPathSession: (projectRoot: string, sessionId: string) =>
    `${projectRoot}/state/sessions/${sessionId}`
}));

vi.mock('../../../../src/services/observability/observability-service.js', () => ({
  emitLeaseEvent: (event: Record<string, unknown>) => {
    control.emitted.push(event);
  }
}));

import { registerWorktreeLeaseGcCommand } from '../../../../src/cli/commands/worktree-lease-gc-command.js';

declareDimensions('tests/unit/cli/commands/worktree-lease-gc-command.test.ts', [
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
  data?: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.projectRoot = '/mock/project';
  control.sessionId = 'sid-default';
  control.listResult = okList([]);
  control.listThrows = false;
  control.listDirs = [];
  control.runGcInputs = [];
  control.runGcResult = okGc({ candidates: 0, swept: [] });
  control.runGcThrows = false;
  control.emitted = [];
  control.effectsNow = [];
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

function lease(leaseId: string, rid = 'RID-1', role = 'rd'): Record<string, unknown> {
  return {
    leaseId,
    rid,
    role,
    path: `/wt/${leaseId}`,
    branch: `branch-${leaseId}`,
    createdAt: 1,
    expiresAt: 2,
    purpose: 'test',
    status: 'released',
    consumedBySubAgents: []
  };
}

function okList(leases: Array<Record<string, unknown>>): Record<string, unknown> {
  return { kind: 'ok', leases, errors: [] };
}

function sweptEntry(leaseId: string): Record<string, unknown> {
  return {
    leaseId,
    path: `/wt/${leaseId}`,
    previousStatus: 'released',
    gitWorktreeRemoveFailed: false
  };
}

function okGc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'ok',
    storeDir: '/store',
    dryRun: false,
    candidates: 1,
    swept: [sweptEntry('L1')],
    errors: [],
    ...overrides
  };
}

function parseEnvelope(captured: CapturedIo): Envelope | null {
  try {
    return JSON.parse(captured.text()) as Envelope;
  } catch {
    return null;
  }
}

async function runGc(args: readonly string[]): Promise<{
  captured: CapturedIo;
  envelope: Envelope | null;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const worktree = program.command('worktree');
  registerWorktreeLeaseGcCommand(worktree, io);
  await program.parseAsync(['worktree', 'gc', ...args], { from: 'user' });
  return {
    captured,
    envelope: parseEnvelope(captured),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(behavior) sweep inputs and metric emission', () => {
  it('when a matching lease is swept, should forward options, emit one event and warn on malformed files', async () => {
    // given: an ok store lease, a swept lease and one malformed lease error
    // when: worktree gc runs with --lease-id, --project and --session
    // then: the options are forwarded, one metric is emitted and the warning is carried
    control.listResult = okList([lease('L1', 'RID-7', 'qa')]);
    control.runGcResult = okGc({
      candidates: 1,
      swept: [sweptEntry('L1')],
      errors: [{ file: 'bad.json', error: 'unexpected token' }]
    });
    const { envelope } = await runGc([
      '--project',
      '/proj',
      '--session',
      'sid-9',
      '--lease-id',
      'L1',
      '--json'
    ]);
    const input = control.runGcInputs[0] ?? {};
    expect(input).toMatchObject({
      projectRoot: '/proj',
      stateRoot: '/proj/state',
      sessionId: 'sid-9',
      leaseId: 'L1',
      dryRun: false
    });
    expect(control.listDirs[0]).toBe('/proj/state/sessions/sid-9/worktree-leases');
    expect(envelope?.ok).toBe(true);
    expect(envelope?.command).toBe('worktree.gc');
    expect(envelope?.data).toMatchObject({
      sessionId: 'sid-9',
      projectRoot: '/proj',
      dryRun: false,
      candidates: 1
    });
    expect(envelope?.warnings).toEqual(['Malformed lease: bad.json (unexpected token)']);
    expect(envelope?.nextActions[0]).toBe("Gc'd 1 lease(s).");
    expect(control.emitted).toEqual([
      {
        sessionId: 'sid-9',
        projectRoot: '/proj',
        kind: 'gc',
        leaseId: 'L1',
        rid: 'RID-7',
        role: 'qa'
      }
    ]);
    expect(control.effectsNow).toHaveLength(1);
  });

  it('when flags are omitted, should use default project and session and omit leaseId', async () => {
    // given: only the JSON flag and no project, session, lease-id or dry-run
    // when: worktree gc runs
    // then: defaults resolve and the runGc input has no leaseId key
    control.listResult = okList([lease('L1')]);
    control.runGcResult = okGc({ candidates: 0, swept: [] });
    const { envelope } = await runGc(['--json']);
    const input = control.runGcInputs[0] ?? {};
    expect(input['projectRoot']).toBe('/mock/project');
    expect(input['sessionId']).toBe('sid-default');
    expect('leaseId' in input).toBe(false);
    expect(input['dryRun']).toBe(false);
    expect(envelope?.ok).toBe(true);
    expect(control.emitted).toEqual([]);
    expect(envelope?.warnings).toEqual([]);
  });

  it('when --dry-run is set, should report the dry-run action and emit no metric', async () => {
    // given: an ok store and a dry-run gc result with one swept lease
    // when: worktree gc runs with --dry-run
    // then: dryRun is forwarded, the message says dry-run and no event is emitted
    control.listResult = okList([lease('L1')]);
    control.runGcResult = okGc({ dryRun: true, candidates: 1, swept: [sweptEntry('L1')] });
    const { envelope } = await runGc([
      '--dry-run',
      '--project',
      '/proj',
      '--session',
      'sid-9',
      '--json'
    ]);
    expect(control.runGcInputs[0]?.['dryRun']).toBe(true);
    expect(envelope?.data?.['dryRun']).toBe(true);
    expect(envelope?.nextActions[0]).toBe(
      '[dry-run] Would gc 1 lease(s); no filesystem changes were made.'
    );
    expect(control.emitted).toEqual([]);
  });

  it('when the store list is missing, should keep metric emission empty for swept entries', async () => {
    // given: a store-missing list result and a swept lease from runGc
    // when: worktree gc runs as JSON
    // then: the lease has no identity and no metric event is emitted
    control.listResult = { kind: 'store-missing', storeDir: '/none' };
    control.runGcResult = okGc({ swept: [sweptEntry('L1')] });
    const { envelope } = await runGc(['--json']);
    expect(envelope?.ok).toBe(true);
    expect(control.emitted).toEqual([]);
    expect((envelope?.data?.['swept'] as unknown[]).length).toBe(1);
  });

  it('when a swept lease is absent from the identity map, should skip only that metric', async () => {
    // given: store identity for L1 and a sweep result containing L1 and L2
    // when: worktree gc runs as JSON
    // then: only L1 emits a metric while both swept entries are reported
    control.listResult = okList([lease('L1')]);
    control.runGcResult = okGc({
      candidates: 2,
      swept: [sweptEntry('L1'), sweptEntry('L2')]
    });
    const { envelope } = await runGc(['--json']);
    expect(control.emitted).toHaveLength(1);
    expect(control.emitted[0]?.['leaseId']).toBe('L1');
    expect((envelope?.data?.['swept'] as unknown[]).length).toBe(2);
  });
});

describe('(integration) result envelopes', () => {
  it('when runGc reports store-missing, should return the storeMissing envelope', async () => {
    // given: runGc returning a store-missing result
    // when: worktree gc runs as JSON
    // then: the data reports storeMissing true and the next action names the store
    control.runGcResult = { kind: 'store-missing', storeDir: '/no/store' };
    const { envelope } = await runGc(['--project', '/proj', '--session', 'sid-9', '--json']);
    expect(envelope?.ok).toBe(true);
    expect(envelope?.data).toEqual({
      sessionId: 'sid-9',
      projectRoot: '/proj',
      swept: 0,
      storeMissing: true
    });
    expect(envelope?.nextActions[0]).toBe('No lease store at /no/store; nothing to gc.');
    expect(control.emitted).toEqual([]);
  });

  it('when runGc returns an unexpected kind, should emit no metric and still print the ok envelope', async () => {
    // given: a defensive non-ok, non-store-missing gc result kind
    // when: worktree gc runs as JSON
    // then: metric emission is skipped and the ok envelope still reports the fields
    control.listResult = okList([lease('L1')]);
    control.runGcResult = {
      kind: 'unexpected',
      storeDir: '/store',
      dryRun: false,
      candidates: 0,
      swept: [],
      errors: []
    };
    const { envelope } = await runGc(['--json']);
    expect(envelope?.ok).toBe(true);
    expect(envelope?.data?.['candidates']).toBe(0);
    expect(control.emitted).toEqual([]);
  });

  it('when no warnings exist, should print the success envelope without warning lines', async () => {
    // given: an ok gc result with no malformed lease errors and two swept leases
    // when: worktree gc runs as JSON
    // then: warnings stay empty and the swept entries are mapped
    control.listResult = okList([lease('L1'), lease('L2')]);
    control.runGcResult = okGc({
      candidates: 2,
      swept: [{ ...sweptEntry('L1'), gitWorktreeRemoveFailed: true }, sweptEntry('L2')],
      errors: []
    });
    const { envelope } = await runGc(['--json']);
    expect(envelope?.warnings).toEqual([]);
    expect(envelope?.data?.['swept']).toEqual([
      {
        leaseId: 'L1',
        path: '/wt/L1',
        prevStatus: 'released',
        gitWorktreeRemoveFailed: true
      },
      {
        leaseId: 'L2',
        path: '/wt/L2',
        prevStatus: 'released',
        gitWorktreeRemoveFailed: false
      }
    ]);
    expect(control.emitted).toHaveLength(2);
  });
});

describe('(a11y) GC_FAILED envelopes and exit codes', () => {
  it('when runGc throws, should report GC_FAILED and exit 1', async () => {
    // given: runGc throwing an error
    // when: worktree gc runs with --json
    // then: GC_FAILED carries the message and exit code 1
    control.runGcThrows = true;
    const { envelope, exitCode } = await runGc(['--session', 'sid-9', '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'worktree.gc',
      code: 'GC_FAILED',
      message: 'sweep boom'
    });
    expect(envelope?.data).toEqual({ sessionId: 'sid-9' });
    expect(envelope?.nextActions).toEqual([
      'Re-run after fixing the failure (see cause in the error message).'
    ]);
  });

  it('when reading the lease store throws, should also report GC_FAILED and exit 1', async () => {
    // given: the lease store read throwing an error
    // when: worktree gc runs with --json
    // then: the outer catch maps it to GC_FAILED with exit code 1
    control.listThrows = true;
    const { envelope, exitCode } = await runGc(['--json']);
    expect(exitCode).toBe(1);
    expect(envelope?.ok).toBe(false);
    expect(envelope?.code).toBe('GC_FAILED');
    expect(envelope?.message).toBe('store read boom');
    expect(control.runGcInputs).toEqual([]);
  });

  it('when gc fails without --json, should print the failure line to stderr', async () => {
    // given: a failing runGc without the JSON flag
    // when: worktree gc runs
    // then: stdout stays empty, stderr names GC_FAILED and the exit code is 1
    control.runGcThrows = true;
    const { captured, exitCode } = await runGc(['--session', 'sid-plain']);
    expect(exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('GC_FAILED: sweep boom');
    expect(captured.stderrText()).toContain(
      '- Re-run after fixing the failure (see cause in the error message).'
    );
  });
});
