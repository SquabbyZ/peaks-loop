// tests/unit/services/24h-mode/handoff-scenario.test.ts
//
// WHAT THIS PINS. One session has ONE 24h state, and the skill driving it is
// recorded on that state. A handoff moves only the driver: the state, attempts
// and counters follow the work. A skill that is no longer the driver is refused
// on every state change, and the refusal names the one action that resolves it.
// With no driver recorded, the existing transition behaviour is unchanged.
//
// Dimensions covered:
//   - behavior:    the handoff keeps the run; the guard refuses the old driver
//   - render:      the refusal's envelope carries the named code and next action
//   - integration: real CLI commands against a real state file on disk
//   - a11y:        the refusal tells the caller which action resolves it

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { registerSession24hModeCommand } from '~/src/cli/commands/session-24h-mode';
import { emptySnapshot, read24hState, write24hState } from '~/src/services/24h-mode/store';
import type { State24hSnapshot } from '~/src/services/24h-mode/state';

declareDimensions('tests/unit/services/24h-mode/handoff-scenario.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SID = '2026-12-02-session-24h-handoff';
const roots: string[] = [];

type Json = Record<string, unknown>;
type RunResult = { stdout: string; stderr: string; exitCode: number };

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-24h-handoff-'));
  roots.push(root);
  mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
  writeFileSync(join(root, '.peaks', 'config.json'), JSON.stringify({ schemaVersion: 1 }), 'utf8');
  writeFileSync(
    join(root, '.peaks', '_runtime', 'session.json'),
    JSON.stringify({ sessionId: SID, projectRoot: root }),
    'utf8'
  );
  return root;
}

/** A live presence lease, so the caller can be identified without `--skill`. */
function seedLease(root: string, skill: string): void {
  const dir = join(root, '.peaks', '_runtime', SID, 'leases');
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString();
  writeFileSync(
    join(dir, 'presence-caller-a-wf-a.json'),
    JSON.stringify(
      {
        callerId: 'caller-a',
        workflowId: 'wf-a',
        graphRef: 'graphs/wf-a.json',
        skill,
        depth: 0,
        startedAt: stamp,
        lastHeartbeat: stamp,
        status: 'running',
        schemaVersion: 1
      },
      null,
      2
    ),
    'utf8'
  );
}

/** A lease whose heartbeat is old enough that the presence read filters it out. */
function seedStaleLease(root: string, skill: string): void {
  const dir = join(root, '.peaks', '_runtime', SID, 'leases');
  mkdirSync(dir, { recursive: true });
  const stamp = '2026-01-01T00:00:00.000Z';
  writeFileSync(
    join(dir, 'presence-caller-a-wf-a.json'),
    JSON.stringify(
      {
        callerId: 'caller-a',
        workflowId: 'wf-a',
        graphRef: 'graphs/wf-a.json',
        skill,
        depth: 0,
        startedAt: stamp,
        lastHeartbeat: stamp,
        status: 'running',
        schemaVersion: 1
      },
      null,
      2
    ),
    'utf8'
  );
}

function seedState(root: string, overrides: Partial<State24hSnapshot> = {}): void {
  write24hState(root, SID, {
    ...emptySnapshot(new Date('2026-12-02T08:00:00.000Z')),
    state: '24H_ACTIVE',
    attempts: { ...emptySnapshot().attempts, prd_direction_change: 2 },
    monotonicGuards: 2,
    autoCompactCount: 3,
    checkpoints: 4,
    ...overrides
  });
}

async function run24h(root: string, args: readonly string[]): Promise<RunResult> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerSession24hModeCommand(program.command('session'), io);
  process.exitCode = 0;
  await program.parseAsync([
    'node',
    'peaks',
    'session',
    '24h-mode',
    ...args,
    '--project',
    root,
    '--json'
  ]);
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  process.exitCode = 0;
  return { stdout: captured.text(), stderr: captured.stderrText(), exitCode };
}

function okEnvelope(result: RunResult): Json {
  return JSON.parse(result.stdout) as Json;
}

function errorEnvelope(result: RunResult): Json {
  return JSON.parse(result.stderr.trim()) as Json;
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
  process.exitCode = 0;
});

describe('Scenario: behavior — a handoff moves the driver and keeps the run', () => {
  it('when skill A engages and hands off to skill B, should keep state and attempts and refuse A afterwards', async () => {
    // given: an IDLE run with recorded attempts and no driver
    // when: A claims, engages 24h, B takes over, and A tries to move the state
    // then: B owns the unchanged run, and A is no longer allowed to move it
    const root = makeRoot();
    seedState(root, { state: 'IDLE', driver: null, driverSince: null });
    const claimedA = await run24h(root, ['claim', '--skill', 'peaks-race-design']);
    const engaged = await run24h(root, [
      'transition',
      '--state',
      '24H_ACTIVE',
      '--skill',
      'peaks-race-design'
    ]);
    const beforeHandoff = read24hState(root, SID);
    const claimedB = await run24h(root, ['claim', '--skill', 'peaks-code', '--take-over']);
    const afterHandoff = read24hState(root, SID);
    const refused = await run24h(root, [
      'transition',
      '--state',
      'WAITING_USER',
      '--skill',
      'peaks-race-design'
    ]);
    expect(okEnvelope(claimedA)['ok']).toBe(true);
    expect(okEnvelope(engaged)['ok']).toBe(true);
    expect(okEnvelope(claimedB)['ok']).toBe(true);
    expect(afterHandoff.driver).toBe('peaks-code');
    expect({
      ...afterHandoff,
      driver: beforeHandoff.driver,
      driverSince: beforeHandoff.driverSince
    }).toEqual(beforeHandoff);
    expect(afterHandoff.state).toBe('24H_ACTIVE');
    expect(afterHandoff.attempts).toEqual(beforeHandoff.attempts);
    expect(refused.exitCode).toBe(1);
    expect(errorEnvelope(refused)['code']).toBe('24H_DRIVER_CONFLICT');
    expect(read24hState(root, SID).state).toBe('24H_ACTIVE');
  });

  it('when no driver is recorded, should keep the existing transition behaviour', async () => {
    // given: a state file with no driver
    // when: a transition runs with no caller identity
    // then: it succeeds as before and records no driver
    const root = makeRoot();
    seedState(root, { state: 'IDLE', driver: null, driverSince: null });
    const result = await run24h(root, ['transition', '--state', '24H_ACTIVE']);
    expect(okEnvelope(result)['ok']).toBe(true);
    expect((okEnvelope(result)['data'] as Json)['state']).toBe('24H_ACTIVE');
    expect(read24hState(root, SID).driver).toBeNull();
  });

  it('when a second skill transitions out of IDLE after a claim, should let the transitioner become driver', async () => {
    // given: an IDLE run whose driver was claimed by skill A
    // when: skill B moves the run out of IDLE
    // then: the claim did not lock the run and B is the driver
    const root = makeRoot();
    seedState(root, { state: 'IDLE', driver: null, driverSince: null });
    const claimed = await run24h(root, ['claim', '--skill', 'peaks-race-design']);
    const entered = await run24h(root, [
      'transition',
      '--state',
      '24H_ACTIVE',
      '--skill',
      'peaks-code'
    ]);
    expect(okEnvelope(claimed)['ok']).toBe(true);
    expect(okEnvelope(entered)['ok']).toBe(true);
    expect(read24hState(root, SID).state).toBe('24H_ACTIVE');
    expect(read24hState(root, SID).driver).toBe('peaks-code');
  });

  it('when skill A engages and skill B transitions, should refuse B', async () => {
    // given: an IDLE run that skill A moves into 24H_ACTIVE
    // when: skill B moves the engaged run
    // then: A owns the run and B is refused
    const root = makeRoot();
    seedState(root, { state: 'IDLE', driver: null, driverSince: null });
    const engaged = await run24h(root, [
      'transition',
      '--state',
      '24H_ACTIVE',
      '--skill',
      'peaks-race-design'
    ]);
    const refused = await run24h(root, [
      'transition',
      '--state',
      'WAITING_USER',
      '--skill',
      'peaks-code'
    ]);
    expect(okEnvelope(engaged)['ok']).toBe(true);
    expect(read24hState(root, SID).driver).toBe('peaks-race-design');
    expect(refused.exitCode).toBe(1);
    expect(errorEnvelope(refused)['code']).toBe('24H_DRIVER_CONFLICT');
    expect(read24hState(root, SID).state).toBe('24H_ACTIVE');
  });
});

describe('Scenario: render — the refusal names its code and the resolving action', () => {
  it('when a non-driver resets the run, should refuse with the named code and takeover action', async () => {
    // given: a run driven by skill A
    // when: skill B resets without a takeover
    // then: the state is untouched and the refusal names the conflict
    const root = makeRoot();
    seedState(root, { driver: 'peaks-race-design', driverSince: '2026-12-02T09:00:00.000Z' });
    const refused = await run24h(root, ['reset', '--skill', 'peaks-code']);
    const error = errorEnvelope(refused);
    expect(refused.exitCode).toBe(1);
    expect(error['code']).toBe('24H_DRIVER_CONFLICT');
    expect(String(error['nextActions'])).toContain('--take-over');
    expect(read24hState(root, SID).state).toBe('24H_ACTIVE');
    expect(read24hState(root, SID).driver).toBe('peaks-race-design');
  });
});

describe('Scenario: behavior — the recorded driver keeps its authority', () => {
  it('when the driver resets, should wipe the run and clear the driver', async () => {
    // given: a run driven by skill A
    // when: skill A resets
    // then: the fresh snapshot is IDLE with no driver
    const root = makeRoot();
    seedState(root, { driver: 'peaks-race-design', driverSince: '2026-12-02T09:00:00.000Z' });
    const result = await run24h(root, ['reset', '--skill', 'peaks-race-design']);
    expect(okEnvelope(result)['ok']).toBe(true);
    expect(read24hState(root, SID).state).toBe('IDLE');
    expect(read24hState(root, SID).driver).toBeNull();
    expect(read24hState(root, SID).driverSince).toBeNull();
  });

  it('when --skill is omitted, should identify the caller from the active presence skill', async () => {
    // given: a run driven by peaks-code and an active presence for peaks-code
    // when: the transition omits --skill
    // then: the presence skill is accepted as the driver
    const root = makeRoot();
    seedState(root, { driver: 'peaks-code', driverSince: '2026-12-02T09:00:00.000Z' });
    seedLease(root, 'peaks-code');
    const result = await run24h(root, ['transition', '--state', 'WAITING_USER']);
    expect(okEnvelope(result)['ok']).toBe(true);
    expect(read24hState(root, SID).state).toBe('WAITING_USER');
  });

  it('when the active presence skill is not the driver, should refuse the transition', async () => {
    // given: a run driven by peaks-race-design and an active presence for peaks-code
    // when: the transition omits --skill
    // then: the presence skill is not the driver and the change is refused
    const root = makeRoot();
    seedState(root, {
      driver: 'peaks-race-design',
      driverSince: '2026-12-02T09:00:00.000Z'
    });
    seedLease(root, 'peaks-code');
    const refused = await run24h(root, ['transition', '--state', 'WAITING_USER']);
    const error = errorEnvelope(refused);
    expect(refused.exitCode).toBe(1);
    expect(error['code']).toBe('24H_DRIVER_CONFLICT');
    expect(String(error['error'])).toContain('peaks-code');
    expect(String(error['error'])).toContain('--skill');
    expect(String(error['nextActions'])).toContain('--take-over');
    expect(read24hState(root, SID).state).toBe('24H_ACTIVE');
  });

  it('when no caller is resolvable and only a stale lease exists, should refuse with the --skill hint', async () => {
    // given: an engaged run driven by peaks-race-design and only a stale presence lease
    // when: the transition omits --skill
    // then: no caller is resolved and the refusal names the code, --skill and takeover
    const root = makeRoot();
    seedState(root, {
      driver: 'peaks-race-design',
      driverSince: '2026-12-02T09:00:00.000Z'
    });
    seedStaleLease(root, 'peaks-code');
    const refused = await run24h(root, ['transition', '--state', 'WAITING_USER']);
    const error = errorEnvelope(refused);
    expect(refused.exitCode).toBe(1);
    expect(error['code']).toBe('24H_DRIVER_CONFLICT');
    expect(String(error['error'])).toContain('--skill');
    expect(String(error['nextActions'])).toContain('--take-over');
    expect(read24hState(root, SID).state).toBe('24H_ACTIVE');
  });
});

describe('Scenario: a11y — the takeover action is the only way forward', () => {
  it('when a non-driver claims with --take-over, should succeed and leave state and attempts intact', async () => {
    // given: a run driven by skill A with recorded attempts
    // when: skill B claims with the action the refusal named
    // then: the driver moves and the run is otherwise unchanged
    const root = makeRoot();
    seedState(root, { driver: 'peaks-race-design', driverSince: '2026-12-02T09:00:00.000Z' });
    const before = read24hState(root, SID);
    const result = await run24h(root, ['claim', '--skill', 'peaks-code', '--take-over']);
    expect(okEnvelope(result)['ok']).toBe(true);
    const after = read24hState(root, SID);
    expect(after.driver).toBe('peaks-code');
    expect({ ...after, driver: before.driver, driverSince: before.driverSince }).toEqual(before);
  });

  it('when the claimed skill is blank, should use one driver-invalid code', async () => {
    // given: a run with no driver
    // when: a blank skill name is claimed
    // then: the refusal is the one driver-invalid code, not a second spelling
    const root = makeRoot();
    seedState(root, { state: 'IDLE', driver: null, driverSince: null });
    const refused = await run24h(root, ['claim', '--skill', '   ']);
    expect(refused.exitCode).toBe(1);
    expect(errorEnvelope(refused)['code']).toBe('24H_DRIVER_INVALID');
  });

  it('when the state file is corrupt, should report a read failure not a write failure', async () => {
    // given: a corrupt 24h state file
    // when: a claim reads it
    // then: the refusal names the read step
    const root = makeRoot();
    const written = write24hState(root, SID, {
      ...emptySnapshot(new Date('2026-12-02T08:00:00.000Z')),
      state: 'IDLE'
    });
    writeFileSync(written.path, '{ not json', 'utf8');
    const refused = await run24h(root, ['claim', '--skill', 'peaks-code']);
    expect(refused.exitCode).toBe(1);
    expect(errorEnvelope(refused)['code']).toBe('24H_STATE_READ_FAILED');
  });
});
