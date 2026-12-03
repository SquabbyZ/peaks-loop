// tests/unit/cli/code-run-24h-driver.test.ts
//
// REGRESSION. `peaks code run --24h` writes the shared 24h state directly. It
// used to move the run to 24H_ACTIVE with no guard and no caller identity — the
// reviewer measured it moving a run driven by peaks-race-design. This pins the
// shared ownership rule on that write path: a run already driven by another
// skill is refused, and a caller that enters from IDLE becomes the driver.
//
// Dimensions covered:
//   - behavior:    the guard on the code-run write path
//   - render:      the refusal envelope and the success envelope
//   - integration: a real project, lease and state file on disk
//   - a11y:        the refusal names the owning driver and the resolving action

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { registerCodeRunCommand } from '~/src/cli/commands/code-run-command';
import { emptySnapshot, read24hState, write24hState } from '~/src/services/24h-mode/store';
import type { State24hSnapshot } from '~/src/services/24h-mode/state';

declareDimensions('tests/unit/cli/code-run-24h-driver.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SID = '2026-12-03-session-code-run-24h';
const PRESENCE_SKILL = 'peaks-code';
const roots: string[] = [];

type Json = Record<string, unknown>;
type RunResult = { stdout: string; stderr: string; exitCode: number };

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-code-run-24h-'));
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

function seedPresence(root: string): void {
  const dir = join(root, '.peaks', '_runtime', SID, 'leases');
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString();
  writeFileSync(
    join(dir, `presence-caller-${PRESENCE_SKILL}.json`),
    JSON.stringify({
      callerId: 'caller-a',
      workflowId: 'wf-code-run',
      graphRef: 'graphs/wf-code-run.json',
      skill: PRESENCE_SKILL,
      depth: 0,
      startedAt: stamp,
      lastHeartbeat: stamp,
      status: 'running',
      schemaVersion: 1
    }),
    'utf8'
  );
}

function seedState(root: string, overrides: Partial<State24hSnapshot> = {}): void {
  write24hState(root, SID, {
    ...emptySnapshot(new Date('2026-12-03T08:00:00.000Z')),
    state: '24H_ACTIVE',
    ...overrides
  });
}

async function runCodeRun(root: string): Promise<RunResult> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerCodeRunCommand(program.command('code'), io);
  process.exitCode = 0;
  await program.parseAsync([
    'node',
    'peaks',
    'code',
    'run',
    'change-x',
    '--24h',
    '--tier',
    'T3',
    '--project',
    root,
    '--json'
  ]);
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  process.exitCode = 0;
  return { stdout: captured.text(), stderr: captured.stderrText(), exitCode };
}

function envelope(result: RunResult): Json {
  return JSON.parse(result.stdout) as Json;
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
  process.exitCode = 0;
});

describe('Scenario: behavior — code-run obeys the engagement-scoped ownership rule', () => {
  it('when another skill is the driver, should refuse and leave the run untouched', async () => {
    // given: an engaged run driven by peaks-race-design and a peaks-code presence
    // when: peaks code run --24h auto-engages
    // then: the write is refused with the named code and the run does not move
    const root = makeRoot();
    seedPresence(root);
    seedState(root, { driver: 'peaks-race-design', driverSince: '2026-12-03T09:00:00.000Z' });
    const result = await runCodeRun(root);
    expect(result.exitCode).toBe(1);
    expect(envelope(result)['code']).toBe('24H_DRIVER_CONFLICT');
    expect(read24hState(root, SID).driver).toBe('peaks-race-design');
    expect(read24hState(root, SID).state).toBe('24H_ACTIVE');
  });

  it('when the run is IDLE, should enter and record the caller as the driver', async () => {
    // given: an IDLE run and a peaks-code presence
    // when: peaks code run --24h auto-engages
    // then: the run enters 24H_ACTIVE and the presence skill owns it
    const root = makeRoot();
    seedPresence(root);
    seedState(root, { state: 'IDLE', driver: null, driverSince: null });
    const result = await runCodeRun(root);
    expect(result.exitCode).toBe(0);
    expect(envelope(result)['ok']).toBe(true);
    expect(read24hState(root, SID).state).toBe('24H_ACTIVE');
    expect(read24hState(root, SID).driver).toBe(PRESENCE_SKILL);
    expect(read24hState(root, SID).driverSince).not.toBeNull();
  });

  it('when the presence skill is already the driver, should still auto-engage', async () => {
    // given: an engaged run driven by peaks-code and a peaks-code presence
    // when: peaks code run --24h auto-engages
    // then: the driver keeps its run (no regression)
    const root = makeRoot();
    seedPresence(root);
    seedState(root, { state: 'USER_CONFIRM', driver: PRESENCE_SKILL });
    const result = await runCodeRun(root);
    expect(result.exitCode).toBe(0);
    expect(envelope(result)['ok']).toBe(true);
    expect(read24hState(root, SID).state).toBe('24H_ACTIVE');
    expect(read24hState(root, SID).driver).toBe(PRESENCE_SKILL);
  });
});

describe('Scenario: render — the refusal envelope carries the conflict and its action', () => {
  it('when the run has another driver, should name the driver and the takeover action', async () => {
    // given: an engaged run driven by peaks-race-design
    // when: peaks code run --24h is refused
    // then: the envelope names the owner and the resolving action
    const root = makeRoot();
    seedPresence(root);
    seedState(root, { driver: 'peaks-race-design', driverSince: '2026-12-03T09:00:00.000Z' });
    const result = await runCodeRun(root);
    const payload = envelope(result);
    expect(String(payload['error'])).toContain('peaks-race-design');
    expect(String(payload['error'])).toContain(PRESENCE_SKILL);
    expect(String(payload['nextActions'])).toContain('--take-over');
  });
});

describe('Scenario: integration — the decision reads the persisted state', () => {
  it('when the state file says a different driver, should not trust the presence alone', async () => {
    // given: a presence for peaks-code and a state file for peaks-race-design
    // when: peaks code run --24h reads both
    // then: the state file wins and the run is refused
    const root = makeRoot();
    seedPresence(root);
    seedState(root, { driver: 'peaks-race-design', driverSince: '2026-12-03T09:00:00.000Z' });
    const before = read24hState(root, SID);
    await runCodeRun(root);
    expect(read24hState(root, SID)).toEqual(before);
  });
});

describe('Scenario: a11y — the refusal addresses the caller, not the user', () => {
  it('when refused, should offer the --skill override and claim --take-over', async () => {
    // given: an engaged run driven by peaks-race-design
    // when: peaks code run --24h is refused
    // then: the next action is a caller instruction, not a user instruction
    const root = makeRoot();
    seedPresence(root);
    seedState(root, { driver: 'peaks-race-design', driverSince: '2026-12-03T09:00:00.000Z' });
    const payload = envelope(await runCodeRun(root));
    const text = `${String(payload['error'])} ${String(payload['nextActions'])}`;
    expect(text).toContain('--skill');
    expect(text).toContain('where the command supports it');
    expect(text).toContain('claim');
    expect(text).not.toMatch(/\bthe user (should|must) (run|type)\b/i);
  });
});
