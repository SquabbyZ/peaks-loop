// tests/unit/cli/commands/session-24h-mode-transition.test.ts
//
// Branch coverage for the `peaks session 24h-mode transition` action: target
// and exit-condition validation, active-slice parsing and fallback, presence
// advisory on 24H_ACTIVE, driver conflicts, session resolution and state
// read/write failures.

import { Command } from 'commander';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import { registerSession24hModeCommand } from '../../../../src/cli/commands/session-24h-mode.js';
import { run24hTransition } from '../../../../src/cli/commands/session-24h-mode-transition.js';
import {
  emptySnapshot,
  read24hState,
  write24hState
} from '../../../../src/services/24h-mode/store.js';
import type { State24hSnapshot } from '../../../../src/services/24h-mode/state.js';

declareDimensions('tests/unit/cli/commands/session-24h-mode-transition.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const SID = '2026-12-22-session-24h-transition';
const roots: string[] = [];

type Run = { stdout: string; stderr: string; exitCode: number };

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-24h-transition-'));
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

function seedState(root: string, overrides: Partial<State24hSnapshot> = {}): void {
  write24hState(root, SID, {
    ...emptySnapshot(new Date('2026-12-22T08:00:00.000Z')),
    state: '24H_ACTIVE',
    ...overrides
  });
}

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

async function run24h(root: string, args: readonly string[], json = true): Promise<Run> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerSession24hModeCommand(program.command('session'), io);
  await program.parseAsync([
    'node',
    'peaks',
    'session',
    '24h-mode',
    ...args,
    '--project',
    root,
    ...(json ? ['--json'] : [])
  ]);
  return {
    stdout: captured.text(),
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

beforeEach(() => {
  process.exitCode = 0;
  withEnv('PEAKS_CALLER_ID', undefined);
  withEnv('CLAUDE_CODE_SESSION_ID', undefined);
});

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
  process.exitCode = 0;
});

describe('behavior — transitions parse slices and preserve or set exit conditions', () => {
  it('when active slices are supplied with blanks and newlines, should trim and filter them', async () => {
    // given: an engaged snapshot with old slices and a legacy exit condition
    // when: transition to USER_CONFIRM supplies a messy list and a valid exit condition
    // then: the new list is clean, the legacy exit condition is kept and presenceMode is null
    const root = makeRoot();
    seedState(root, {
      state: '24H_ACTIVE',
      activeSlices: ['old'],
      exitCondition: 'legacy-condition'
    });

    const run = await run24h(root, [
      'transition',
      '--state',
      'USER_CONFIRM',
      '--active-slices',
      'rid-1, ,rid-2\nrid-3,',
      '--exit-condition',
      'all_triggers_resolved'
    ]);

    expect(run.exitCode).toBe(0);
    const envelope = JSON.parse(run.stdout) as {
      ok: boolean;
      data: {
        state: string;
        enteredFrom: string;
        activeSlices: string[];
        exitCondition: string | null;
        presenceMode: unknown;
        path: string;
      };
      warnings: string[];
      nextActions: string[];
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({
      state: 'USER_CONFIRM',
      enteredFrom: '24H_ACTIVE',
      activeSlices: ['rid-1', 'rid-2', 'rid-3'],
      exitCondition: 'legacy-condition',
      presenceMode: null
    });
    expect(envelope.warnings).toEqual([]);
    expect(envelope.nextActions).toEqual([]);
    expect(read24hState(root, SID).state).toBe('USER_CONFIRM');
  });

  it('when no active slices are supplied, should fall back to the existing snapshot slices', async () => {
    // given: a snapshot carrying two active slices
    // when: a transition runs without --active-slices and with plain output
    // then: the existing slices survive and the pretty JSON is printed
    const root = makeRoot();
    seedState(root, { state: '24H_ACTIVE', activeSlices: ['keep-a', 'keep-b'] });

    const run = await run24h(root, ['transition', '--state', 'IDLE'], false);

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('\n');
    const envelope = JSON.parse(run.stdout) as {
      data: { activeSlices: string[]; state: string };
    };
    expect(envelope.data.state).toBe('IDLE');
    expect(envelope.data.activeSlices).toEqual(['keep-a', 'keep-b']);
  });

  it('when transitioning to HANDOFF with a valid exit condition, should persist the condition', async () => {
    // given: an engaged snapshot with no exit condition
    // when: transition to HANDOFF supplies a valid exit condition
    // then: the snapshot records HANDOFF and that condition
    const root = makeRoot();
    seedState(root, { state: '24H_ACTIVE', exitCondition: null });

    const run = await run24h(root, [
      'transition',
      '--state',
      'HANDOFF',
      '--exit-condition',
      'user_abort'
    ]);

    expect(run.exitCode).toBe(0);
    const envelope = JSON.parse(run.stdout) as { ok: boolean; data: Record<string, unknown> };
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({
      state: 'HANDOFF',
      exitCondition: 'user_abort',
      presenceMode: null
    });
  });

  it('when entering 24H_ACTIVE with a running lease, should stamp the lease and record the presence driver', async () => {
    // given: an IDLE snapshot and an active presence lease for peaks-code
    // when: the transition enters 24H_ACTIVE
    // then: the presence stamp applies and the lease skill becomes the recorded driver
    const root = makeRoot();
    seedState(root, { state: 'IDLE', driver: null, driverSince: null });
    seedLease(root, 'peaks-code');

    const run = await run24h(root, ['transition', '--state', '24H_ACTIVE']);

    expect(run.exitCode).toBe(0);
    const envelope = JSON.parse(run.stdout) as {
      ok: boolean;
      data: {
        presenceMode: { applied: boolean; mode: string; updated: number };
        driver: string | null;
      };
      warnings: string[];
      nextActions: string[];
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.presenceMode).toMatchObject({ applied: true, mode: '24h', updated: 1 });
    expect(envelope.data.driver).toBe('peaks-code');
    expect(envelope.warnings).toEqual([]);
    expect(envelope.nextActions).toEqual([]);
    const leaseFile = join(
      root,
      '.peaks',
      '_runtime',
      SID,
      'leases',
      'presence-caller-a-wf-a.json'
    );
    expect(readFileSync(leaseFile, 'utf8')).toContain('"mode": "24h"');
  });

  it('when entering 24H_ACTIVE with no lease, should report the no-in-flight-lease advisory', async () => {
    // given: an IDLE snapshot and no presence lease
    // when: the transition enters 24H_ACTIVE
    // then: the failed stamp is surfaced as a warning and next action
    const root = makeRoot();
    seedState(root, { state: 'IDLE', driver: null, driverSince: null });

    const run = await run24h(root, ['transition', '--state', '24H_ACTIVE']);

    const envelope = JSON.parse(run.stdout) as {
      data: { presenceMode: { applied: boolean; reason?: string } };
      warnings: string[];
      nextActions: string[];
    };
    expect(envelope.data.presenceMode).toMatchObject({
      applied: false,
      reason: 'no-in-flight-lease'
    });
    expect(envelope.warnings).toHaveLength(1);
    expect(envelope.warnings[0]).toContain('no-in-flight-lease');
    expect(envelope.nextActions.length).toBeGreaterThan(0);
  });
});

describe('render — refusals for invalid transition inputs', () => {
  it('when --state is not a known state, should fail with INVALID_STATE and list valid states', async () => {
    // given: an IDLE snapshot
    // when: transition receives a bogus state
    // then: it exits 1 with the invalid-state code and leaves the snapshot untouched
    const root = makeRoot();
    seedState(root, { state: 'IDLE' });

    const run = await run24h(root, ['transition', '--state', 'bogus']);

    expect(run.exitCode).toBe(1);
    const error = JSON.parse(run.stderr.trim()) as { code: string; error: string };
    expect(error.code).toBe('INVALID_STATE');
    expect(error.error).toContain('IDLE, BRAINSTORM, USER_CONFIRM, 24H_ACTIVE');
    expect(read24hState(root, SID).state).toBe('IDLE');
  });

  it('when --state is omitted on a direct call, should fail with INVALID_STATE and mention undefined', async () => {
    // given: a project and session
    // when: run24hTransition is called with no state in the sub-options
    // then: it reports INVALID_STATE for undefined and exits 1
    const root = makeRoot();
    const { io, captured } = makeCapturedIo();
    process.exitCode = 0;

    await run24hTransition(io, { project: root, sessionId: SID, json: true }, {});

    const error = JSON.parse(captured.stderrText().trim()) as { code: string; error: string };
    expect(error.code).toBe('INVALID_STATE');
    expect(error.error).toContain('(got undefined)');
    expect(process.exitCode).toBe(1);
  });

  it('when --exit-condition is bogus, should fail with INVALID_EXIT_CONDITION', async () => {
    // given: a valid target state
    // when: transition passes an unknown exit condition
    // then: it exits 1 with the exit-condition code
    const root = makeRoot();
    seedState(root, { state: 'IDLE' });

    const run = await run24h(root, [
      'transition',
      '--state',
      'IDLE',
      '--exit-condition',
      'not-a-condition'
    ]);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stderr.trim())).toMatchObject({ code: 'INVALID_EXIT_CONDITION' });
  });

  it('when transitioning to HANDOFF without an exit condition, should fail with HANDOFF_REQUIRES_EXIT_CONDITION', async () => {
    // given: an engaged snapshot
    // when: transition requests HANDOFF with no exit condition
    // then: it exits 1 and the stored state remains engaged
    const root = makeRoot();
    seedState(root, { state: '24H_ACTIVE' });

    const run = await run24h(root, ['transition', '--state', 'HANDOFF']);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stderr.trim())).toMatchObject({
      code: 'HANDOFF_REQUIRES_EXIT_CONDITION'
    });
    expect(read24hState(root, SID).state).toBe('24H_ACTIVE');
  });

  it('when an invalid state is printed without --json, should write a human error line to stderr', async () => {
    // given: a bogus state and plain output mode
    // when: transition runs
    // then: stderr carries the code prefix and exit code is 1
    const root = makeRoot();

    const run = await run24h(root, ['transition', '--state', 'bogus'], false);

    expect(run.exitCode).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('INVALID_STATE:');
  });

  it('when no session id is supplied and no binding exists, should fail with NO_ACTIVE_SESSION', async () => {
    // given: a project root with no canonical session binding
    // when: transition runs without --session-id
    // then: it exits 1 with the no-active-session code
    const root = mkdtempSync(join(tmpdir(), 'peaks-24h-no-session-'));
    roots.push(root);

    const run = await run24h(root, ['transition', '--state', 'IDLE']);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stderr.trim())).toMatchObject({
      ok: false,
      code: 'NO_ACTIVE_SESSION'
    });
  });
});

describe('integration — driver conflict, write failure and project fallback', () => {
  it('when a non-driver transitions an engaged run, should print the driver conflict in human form', async () => {
    // given: a run driven by peaks-code
    // when: peaks-rd attempts a transition without --json
    // then: the human stderr names the conflict and state stays unchanged
    const root = makeRoot();
    seedState(root, {
      state: '24H_ACTIVE',
      driver: 'peaks-code',
      driverSince: '2026-12-22T08:00:00.000Z'
    });

    const run = await run24h(
      root,
      ['transition', '--state', 'WAITING_USER', '--skill', 'peaks-rd'],
      false
    );

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('24H_DRIVER_CONFLICT:');
    expect(run.stderr).toContain('→ ');
    expect(read24hState(root, SID).state).toBe('24H_ACTIVE');
  });

  it('when the 24h state file is corrupt, should fail with 24H_STATE_WRITE_FAILED', async () => {
    // given: a corrupt 24h-state.json file
    // when: transition reads and attempts to move the state
    // then: the error path reports the write-failed code and exits 1
    const root = makeRoot();
    seedState(root, { state: 'IDLE' });
    const statePath = join(root, '.peaks', '_runtime', SID, '24h-state.json');
    writeFileSync(statePath, '{ not json', 'utf8');

    const run = await run24h(root, ['transition', '--state', 'IDLE']);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stderr.trim())).toMatchObject({
      ok: false,
      code: '24H_STATE_WRITE_FAILED'
    });
  });

  it('when project is omitted on a direct call with an invalid state, should resolve cwd without writing', async () => {
    // given: no project option and an invalid target state
    // when: run24hTransition runs with an explicit session id
    // then: the cwd fallback resolves and the invalid state stops before any write
    const { io, captured } = makeCapturedIo();
    process.exitCode = 0;

    await run24hTransition(io, { sessionId: SID, json: true }, { state: 'not-a-state' });

    expect(JSON.parse(captured.stderrText().trim())).toMatchObject({ code: 'INVALID_STATE' });
    expect(process.exitCode).toBe(1);
  });
});
