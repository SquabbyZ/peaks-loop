// tests/unit/cli/commands/dispatch-isolation-lease-branches.test.ts
//
// Branch coverage for the dispatch isolation bridge: absent/empty isolation,
// unrecognised modes in JSON and text, worktree and container success handles,
// and both spawn-failure envelopes. The subprocess lease service is mocked at
// its boundary so no git worktree or docker container is created.
//
// Dimensions covered: behavior, render, integration, a11y.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

type SpawnArgs = {
  projectRoot: string;
  sessionId: string;
  rid: string;
  role: string;
  purpose: string;
};

const control = vi.hoisted(() => ({
  worktreeResult: null as {
    leaseId: string;
    path: string;
    branch: string;
    expiresAt: number;
  } | null,
  worktreeError: null as unknown,
  containerResult: null as { leaseId: string } | null,
  containerError: null as unknown,
  worktreeCalls: [] as SpawnArgs[],
  containerCalls: [] as SpawnArgs[]
}));

vi.mock('../../../../src/services/dispatch/isolation-lease.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/dispatch/isolation-lease.js')>();
  return {
    ...actual,
    spawnWorktreeLease: async (args: SpawnArgs) => {
      control.worktreeCalls.push({ ...args });
      if (control.worktreeError !== null) throw control.worktreeError;
      return (
        control.worktreeResult ?? {
          leaseId: 'wt-default',
          path: '/tmp/wt-default',
          branch: 'peaks/wt-default',
          expiresAt: 0
        }
      );
    },
    spawnContainerLease: async (args: SpawnArgs) => {
      control.containerCalls.push({ ...args });
      if (control.containerError !== null) throw control.containerError;
      return control.containerResult ?? { leaseId: 'ct-default' };
    }
  };
});

import {
  resolveIsolationLease,
  type IsolationLeaseInput
} from '../../../../src/cli/commands/dispatch-isolation-lease.js';

declareDimensions('tests/unit/cli/commands/dispatch-isolation-lease-branches.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.worktreeResult = null;
  control.worktreeError = null;
  control.containerResult = null;
  control.containerError = null;
  control.worktreeCalls = [];
  control.containerCalls = [];
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.worktreeResult = null;
  control.worktreeError = null;
  control.containerResult = null;
  control.containerError = null;
  control.worktreeCalls = [];
  control.containerCalls = [];
});

function makeInput(asJson = true, role = 'rd'): IsolationLeaseInput {
  return {
    projectRoot: '/tmp/project',
    sid: 'sid-1',
    rid: 'rid-1',
    role,
    batchId: 'batch-1',
    asJson
  };
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

const NULL_LEASE = {
  isolationMode: null,
  leaseId: null,
  worktreePath: null,
  worktreeBranch: null
};

describe('(behavior) absent and invalid isolation modes', () => {
  it('when isolation is absent or empty, should return the null lease without spawning', async () => {
    // given: dispatch options with no isolation and with an empty isolation string
    // when: resolveIsolationLease runs for each
    // then: both return the null-mode lease without touching either spawn service
    const { io, captured } = makeCapturedIo();
    const absent = await resolveIsolationLease(io, {}, makeInput());
    expect(absent).toEqual(NULL_LEASE);
    process.exitCode = 0;
    const empty = await resolveIsolationLease(io, { isolation: '' }, makeInput());
    expect(empty).toEqual(NULL_LEASE);
    expect(control.worktreeCalls).toHaveLength(0);
    expect(control.containerCalls).toHaveLength(0);
    expect(captured.text()).toBe('');
    expect(process.exitCode).toBe(0);
  });

  it('when isolation is unrecognised, should refuse INVALID_ISOLATION in JSON and text modes', async () => {
    // given: unsupported isolation values and JSON then text sinks
    // when: resolveIsolationLease runs for each
    // then: each returns null, exits 1 and prints the allowed modes without spawning
    const { io, captured } = makeCapturedIo();
    const jsonResult = await resolveIsolationLease(io, { isolation: 'vm' }, makeInput());
    expect(jsonResult).toBeNull();
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'sub-agent.dispatch',
      code: 'INVALID_ISOLATION',
      message: '--isolation only accepts "worktree" | "container" (got "vm")',
      data: { role: 'rd', toolCall: null, dispatchRecordPath: null }
    });
    expect(envelope.nextActions).toEqual([
      'Drop --isolation or pass --isolation worktree / --isolation container.'
    ]);
    expect(process.exitCode).toBe(1);
    expect(control.worktreeCalls).toHaveLength(0);
    expect(control.containerCalls).toHaveLength(0);

    process.exitCode = 0;
    const textSink = makeCapturedIo();
    const textResult = await resolveIsolationLease(
      textSink.io,
      { isolation: 'worktree-x' },
      makeInput(false, 'qa')
    );
    expect(textResult).toBeNull();
    expect(textSink.captured.stdout).toEqual([]);
    expect(textSink.captured.stderrText()).toContain(
      'INVALID_ISOLATION: --isolation only accepts "worktree" | "container" (got "worktree-x")'
    );
    expect(process.exitCode).toBe(1);
  });
});

describe('(integration) worktree isolation handles', () => {
  it('when isolation is worktree, should return the spawned lease handles', async () => {
    // given: a worktree spawn returning a lease id, path and branch
    // when: resolveIsolationLease runs with isolation worktree
    // then: the handles are returned and the spawn received the batch purpose
    control.worktreeResult = {
      leaseId: 'wt-1',
      path: '/wt/path',
      branch: 'peaks/wt',
      expiresAt: 123
    };
    const { io, captured } = makeCapturedIo();
    const lease = await resolveIsolationLease(io, { isolation: 'worktree' }, makeInput());
    expect(lease).toEqual({
      isolationMode: 'worktree',
      leaseId: 'wt-1',
      worktreePath: '/wt/path',
      worktreeBranch: 'peaks/wt'
    });
    expect(control.worktreeCalls).toHaveLength(1);
    expect(control.worktreeCalls[0]).toMatchObject({
      projectRoot: '/tmp/project',
      sessionId: 'sid-1',
      rid: 'rid-1',
      role: 'rd',
      purpose: 'auto-spawned by dispatch --isolation worktree (batch=batch-1)'
    });
    expect(control.containerCalls).toHaveLength(0);
    expect(captured.text()).toBe('');
    expect(process.exitCode).toBe(0);
  });

  it('when the worktree spawn throws, should report ISOLATION_SPAWN_FAILED', async () => {
    // given: spawnWorktreeLease rejecting with a git error
    // when: resolveIsolationLease runs with isolation worktree
    // then: the failure envelope names the code, role and retry action and exits 1
    control.worktreeError = new Error('git worktree add failed');
    const { io, captured } = makeCapturedIo();
    const lease = await resolveIsolationLease(io, { isolation: 'worktree' }, makeInput());
    expect(lease).toBeNull();
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'sub-agent.dispatch',
      code: 'ISOLATION_SPAWN_FAILED',
      message: 'git worktree add failed',
      data: { role: 'rd', toolCall: null, dispatchRecordPath: null }
    });
    expect(envelope.nextActions).toHaveLength(1);
    expect(envelope.nextActions[0]).toContain('retry without --isolation');
    expect(process.exitCode).toBe(1);
  });
});

describe('(a11y) container isolation handles and failure', () => {
  it('when isolation is container, should return the container lease id', async () => {
    // given: a container spawn returning a lease id
    // when: resolveIsolationLease runs with isolation container
    // then: a container lease with null worktree fields is returned and no worktree spawns
    control.containerResult = { leaseId: 'ct-1' };
    const { io, captured } = makeCapturedIo();
    const lease = await resolveIsolationLease(io, { isolation: 'container' }, makeInput());
    expect(lease).toEqual({
      isolationMode: 'container',
      leaseId: 'ct-1',
      worktreePath: null,
      worktreeBranch: null
    });
    expect(control.containerCalls).toHaveLength(1);
    expect(control.containerCalls[0]).toMatchObject({
      projectRoot: '/tmp/project',
      sessionId: 'sid-1',
      rid: 'rid-1',
      role: 'rd',
      purpose: 'auto-spawned by dispatch --isolation container (batch=batch-1)'
    });
    expect(control.worktreeCalls).toHaveLength(0);
    expect(captured.text()).toBe('');
    expect(process.exitCode).toBe(0);
  });

  it('when the container spawn throws, should report ISOLATION_CONTAINER_SPAWN_FAILED', async () => {
    // given: spawnContainerLease rejecting with a docker error
    // when: resolveIsolationLease runs with isolation container
    // then: the failure envelope names the container code and both recovery actions
    control.containerError = new Error('docker daemon unavailable');
    const { io, captured } = makeCapturedIo();
    const lease = await resolveIsolationLease(io, { isolation: 'container' }, makeInput());
    expect(lease).toBeNull();
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'sub-agent.dispatch',
      code: 'ISOLATION_CONTAINER_SPAWN_FAILED',
      message: 'docker daemon unavailable',
      data: { role: 'rd', toolCall: null, dispatchRecordPath: null }
    });
    expect(envelope.nextActions).toHaveLength(2);
    expect(envelope.nextActions.join(' ')).toContain('docker daemon');
    expect(process.exitCode).toBe(1);
  });
});
