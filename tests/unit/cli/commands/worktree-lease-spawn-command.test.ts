// tests/unit/cli/commands/worktree-lease-spawn-command.test.ts
//
// `peaks worktree spawn`: TTL parsing (valid, empty, non-numeric, non-positive,
// infinite), branch forwarding, spawn input shaping, role default TTL,
// success/failure envelopes in JSON and text, metric emission and the
// caught-exception path.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  projectRoot: '/mock/project',
  sessionId: 'sid-default',
  ttlCalls: [] as string[],
  spawnInputs: [] as Array<Record<string, unknown>>,
  spawnResult: null as unknown,
  spawnThrows: null as string | null,
  effectsNow: [] as number[],
  emitted: [] as Array<Record<string, unknown>>
}));

vi.mock('peaks-loop-workspace-runtime', () => ({
  defaultStateRoot: (projectRoot: string) => `${projectRoot}/state`,
  ttlForRole: (role: string) => {
    control.ttlCalls.push(role);
    if (role === 'rd') return 1800000;
    if (role === 'qa') return 900000;
    return 3600000;
  },
  runSpawn: (input: Record<string, unknown>, effects: unknown) => {
    control.spawnInputs.push({ ...input, effects });
    if (control.spawnThrows !== null) throw new Error(control.spawnThrows);
    return control.spawnResult;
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
  resolveSessionId: (options: { session?: string }) => options.session ?? control.sessionId
}));

vi.mock('../../../../src/services/observability/observability-service.js', () => ({
  emitLeaseEvent: (event: Record<string, unknown>) => {
    control.emitted.push(event);
  }
}));

import { registerWorktreeLeaseSpawnCommand } from '../../../../src/cli/commands/worktree-lease-spawn-command.js';

declareDimensions('tests/unit/cli/commands/worktree-lease-spawn-command.test.ts', [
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

let savedExitCode: typeof process.exitCode;

function makeLease(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    leaseId: 'lease-abc',
    rid: 'REQ-1',
    role: 'rd',
    path: '/mock/project/state/sessions/sid-default/worktrees/lease-abc',
    branch: 'peaks/req-1',
    createdAt: 1000,
    expiresAt: 2000,
    purpose: 'spawn test',
    status: 'active',
    consumedBySubAgents: [],
    ...overrides
  };
}

function okSpawn(ttlMs = 1800000): Record<string, unknown> {
  return {
    kind: 'ok',
    lease: makeLease(),
    leaseFile: '/mock/project/state/sessions/sid-default/worktree-leases/lease-abc.json',
    ttlMs
  };
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.projectRoot = '/mock/project';
  control.sessionId = 'sid-default';
  control.ttlCalls.length = 0;
  control.spawnInputs.length = 0;
  control.spawnResult = okSpawn();
  control.spawnThrows = null;
  control.effectsNow.length = 0;
  control.emitted.length = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

async function runSpawnCli(args: readonly string[]): Promise<{
  captured: CapturedIo;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const worktree = program.command('worktree');
  registerWorktreeLeaseSpawnCommand(worktree, io);
  process.exitCode = 0;
  await program.parseAsync(['worktree', 'spawn', ...args], { from: 'user' });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('(behavior) spawn input shaping and TTL parsing', () => {
  it('when defaults apply, should use the role TTL and omit the branch key', async () => {
    // given: required flags only and a successful spawn result
    // when: worktree spawn runs as JSON
    // then: the role default TTL is used, branch is omitted and metrics emit once
    const { captured, exitCode } = await runSpawnCli([
      '--rid',
      'REQ-1',
      '--role',
      'rd',
      '--purpose',
      'spawn test',
      '--json'
    ]);
    expect(exitCode).toBe(0);
    const input = control.spawnInputs[0] ?? {};
    expect(input).toMatchObject({
      projectRoot: '/mock/project',
      stateRoot: '/mock/project/state',
      sessionId: 'sid-default',
      rid: 'REQ-1',
      role: 'rd',
      purpose: 'spawn test',
      ttlMs: 1800000
    });
    expect('branch' in input).toBe(false);
    expect(control.ttlCalls).toEqual(['rd']);
    expect(control.effectsNow).toHaveLength(1);
    expect(input['effects']).toEqual({ now: control.effectsNow[0] });
    expect(control.emitted).toEqual([
      {
        sessionId: 'sid-default',
        projectRoot: '/mock/project',
        kind: 'spawn',
        leaseId: 'lease-abc',
        rid: 'REQ-1',
        role: 'rd'
      }
    ]);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'worktree.spawn',
      data: {
        lease: makeLease(),
        sessionId: 'sid-default',
        projectRoot: '/mock/project',
        ttlMs: 1800000
      }
    });
    const actions = (envelope.data['nextActions'] as string[]) ?? [];
    expect(actions[0]).toBe(`Worktree path: ${String(makeLease()['path'])}`);
    expect(actions[1]).toBe('Branch: peaks/req-1');
    expect(actions[2]).toBe('Lease expires at: 1970-01-01T00:00:02.000Z');
    expect(actions).toHaveLength(5);
  });

  it('when project, session, branch and ttl are supplied, should forward them verbatim', async () => {
    // given: explicit project, session, branch and a positive TTL
    // when: worktree spawn runs as JSON
    // then: the overrides reach runSpawn and ttlForRole is not consulted
    control.spawnResult = okSpawn(1234);
    const { captured, exitCode } = await runSpawnCli([
      '--rid',
      'REQ-2',
      '--role',
      'qa',
      '--purpose',
      'custom spawn',
      '--project',
      '/proj',
      '--session',
      'sid-9',
      '--branch',
      'custom-branch',
      '--ttl',
      '1234',
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(control.spawnInputs[0]).toMatchObject({
      projectRoot: '/proj',
      stateRoot: '/proj/state',
      sessionId: 'sid-9',
      rid: 'REQ-2',
      role: 'qa',
      branch: 'custom-branch',
      ttlMs: 1234
    });
    expect(control.ttlCalls).toEqual([]);
    expect(parseEnvelope(captured).data['ttlMs']).toBe(1234);
  });

  it('when ttl is empty or invalid, should fall back to the role default TTL', async () => {
    // given: an empty TTL plus non-numeric, zero, negative and infinite spellings
    // when: worktree spawn runs once per spelling
    // then: each falls back to ttlForRole and the default TTL is forwarded
    for (const ttl of ['', 'abc', '0', '-5', 'Infinity']) {
      process.exitCode = 0;
      await runSpawnCli([
        '--rid',
        'REQ-3',
        '--role',
        'qa',
        '--purpose',
        'fallback ttl',
        '--ttl',
        ttl,
        '--json'
      ]);
      const input = control.spawnInputs[control.spawnInputs.length - 1] ?? {};
      expect(input['ttlMs']).toBe(900000);
      expect(control.ttlCalls[control.ttlCalls.length - 1]).toBe('qa');
    }
  });
});

describe('(render) spawn output modes', () => {
  it('when --json is omitted on success, should print the payload directly', async () => {
    // given: a successful spawn result and no JSON flag
    // when: worktree spawn runs
    // then: stdout carries the payload including lease and next actions
    const { captured, exitCode } = await runSpawnCli([
      '--rid',
      'REQ-1',
      '--role',
      'rd',
      '--purpose',
      'plain output'
    ]);
    expect(exitCode).toBe(0);
    const payload = JSON.parse(captured.stdout[0] ?? '{}') as Record<string, unknown>;
    expect(payload['sessionId']).toBe('sid-default');
    expect((payload['lease'] as Record<string, unknown>)['leaseId']).toBe('lease-abc');
    expect(Array.isArray(payload['nextActions'])).toBe(true);
    expect(captured.stderrText()).toBe('');
  });

  it('when runSpawn reports failed, should print the SPAWN_FAILED envelope and exit 1', async () => {
    // given: runSpawn returning a failed result
    // when: worktree spawn runs as JSON
    // then: the failure envelope carries rid, role, session and next actions
    control.spawnResult = { kind: 'failed', error: 'git worktree add failed' };
    const { captured, exitCode } = await runSpawnCli([
      '--rid',
      'REQ-4',
      '--role',
      'ui',
      '--purpose',
      'fail case',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'worktree.spawn',
      code: 'SPAWN_FAILED',
      message: 'git worktree add failed',
      data: { rid: 'REQ-4', role: 'ui', sessionId: 'sid-default' }
    });
    expect(envelope.nextActions).toEqual([
      'Verify `git worktree add` succeeded (output above).',
      'If the lease file was NOT written, retry; the lease directory is .peaks/_runtime/<sid>/worktree-leases/.',
      'For an existing branch, pass --branch <name> explicitly (the spawn refuses to overwrite an active branch).'
    ]);
    expect(control.emitted).toEqual([]);
  });
});

describe('(integration) runSpawn exceptions and state root', () => {
  it('when runSpawn throws, should catch it and report SPAWN_FAILED', async () => {
    // given: runSpawn throwing an unexpected error
    // when: worktree spawn runs as JSON
    // then: the caught message rides SPAWN_FAILED and exit is 1
    control.spawnThrows = 'unexpected git crash';
    const { captured, exitCode } = await runSpawnCli([
      '--rid',
      'REQ-5',
      '--role',
      'rd',
      '--purpose',
      'throw case',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'SPAWN_FAILED',
      message: 'unexpected git crash',
      data: { rid: 'REQ-5', role: 'rd', sessionId: 'sid-default' }
    });
    expect(control.emitted).toEqual([]);
    expect(control.spawnInputs).toHaveLength(1);
  });

  it('when project and session defaults resolve, should derive the state root beneath it', async () => {
    // given: resolver defaults for project root and session id
    // when: worktree spawn runs without project or session flags
    // then: the helper defaults feed projectRoot, stateRoot and sessionId
    control.projectRoot = '/derived/project';
    control.sessionId = 'derived-sid';
    await runSpawnCli(['--rid', 'REQ-6', '--role', 'ui', '--purpose', 'defaults', '--json']);
    expect(control.spawnInputs[0]).toMatchObject({
      projectRoot: '/derived/project',
      stateRoot: '/derived/project/state',
      sessionId: 'derived-sid'
    });
  });
});

describe('(a11y) human-facing spawn failure output', () => {
  it('when spawn fails without --json, should print the failure line and hints to stderr', async () => {
    // given: a failed spawn result and no JSON flag
    // when: worktree spawn runs
    // then: stdout stays empty and stderr prints SPAWN_FAILED plus every hint
    control.spawnResult = { kind: 'failed', error: 'branch exists' };
    const { captured, exitCode } = await runSpawnCli([
      '--rid',
      'REQ-7',
      '--role',
      'general-purpose',
      '--purpose',
      'text failure'
    ]);
    expect(exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('SPAWN_FAILED: branch exists');
    expect(captured.stderrText()).toContain(
      '- Verify `git worktree add` succeeded (output above).'
    );
    expect(captured.stderrText()).toContain(
      '- For an existing branch, pass --branch <name> explicitly (the spawn refuses to overwrite an active branch).'
    );
  });

  it('when the command is registered, should describe spawn and its options', () => {
    // given: a fresh commander program
    // when: registerWorktreeLeaseSpawnCommand installs the spawn command
    // then: required options and help text are present
    const program = new Command();
    const { io } = makeCapturedIo();
    const worktree = program.command('worktree');
    registerWorktreeLeaseSpawnCommand(worktree, io);
    const spawn = worktree.commands.find((cmd) => cmd.name() === 'spawn');
    const help = spawn?.helpInformation() ?? '';
    expect(help).toContain('--rid <rid>');
    expect(help).toContain('--role <role>');
    expect(help).toContain('--purpose <text>');
    expect(help).toContain('--ttl <ms>');
    expect(help).toContain('--branch <name>');
    expect(spawn?.description()).toContain('Spawn a worktree under');
  });
});
