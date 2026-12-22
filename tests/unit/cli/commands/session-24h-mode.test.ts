// tests/unit/cli/commands/session-24h-mode.test.ts
//
// `peaks session 24h-mode` state/attempts/reset sub-actions: snapshot reads,
// session resolution failures, corrupt-state failures, driver conflicts on
// reset, JSON and human output modes and the exported constants.
//
// Dimensions covered: behavior, integration, render, a11y.

import { Command } from 'commander';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import {
  SESSION_24H_MODE_CONSTANTS,
  registerSession24hModeCommand
} from '../../../../src/cli/commands/session-24h-mode.js';
import {
  emptyAttempts,
  emptySnapshot,
  read24hState,
  write24hState
} from '../../../../src/services/24h-mode/index.js';
import type { State24hSnapshot } from '../../../../src/services/24h-mode/state.js';

declareDimensions('tests/unit/cli/commands/session-24h-mode.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = '2026-12-22-session-24h-mode';
const roots: string[] = [];

type Run = { stdout: string; stderr: string; exitCode: number };

function makeRoot(withBinding = true): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-24h-mode-'));
  roots.push(root);
  if (withBinding) {
    mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
    writeFileSync(
      join(root, '.peaks', 'config.json'),
      JSON.stringify({ schemaVersion: 1 }),
      'utf8'
    );
    writeFileSync(
      join(root, '.peaks', '_runtime', 'session.json'),
      JSON.stringify({ sessionId: SID, projectRoot: root }),
      'utf8'
    );
  }
  return root;
}

function seedState(root: string, overrides: Partial<State24hSnapshot> = {}): void {
  write24hState(root, SID, {
    ...emptySnapshot(new Date('2026-12-22T08:00:00.000Z')),
    ...overrides
  });
}

function corruptState(root: string): void {
  const path = join(root, '.peaks', '_runtime', SID, '24h-state.json');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '{ not json', 'utf8');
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

async function invokeAction(
  action: string,
  parentOpts: Record<string, unknown>,
  subOpts: Record<string, unknown>
): Promise<Run> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  const session = program.command('session');
  registerSession24hModeCommand(session, io);
  const mode = session.commands.find((c) => c.name() === '24h-mode');
  const sub = mode?.commands.find((c) => c.name() === action);
  if (mode === undefined || sub === undefined) throw new Error(`${action} was not registered`);
  vi.spyOn(mode, 'opts').mockReturnValue(parentOpts);
  vi.spyOn(sub, 'opts').mockReturnValue(subOpts);
  const handler = (sub as unknown as { _actionHandler: (argv: unknown[]) => Promise<void> })
    ._actionHandler;
  await handler.call(sub, []);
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

describe('(behavior) state and attempts reads', () => {
  it('when the snapshot exists, should print the full snapshot for state', async () => {
    // given: a seeded engaged snapshot carrying a retry attempt count
    // when: 24h-mode state runs with --json
    // then: the envelope reports ok with the persisted state and attempts
    const root = makeRoot();
    seedState(root, {
      state: '24H_ACTIVE',
      attempts: { ...emptyAttempts(), 'sub-agent_stale_5min_x3': 2 }
    });

    const run = await run24h(root, ['state']);

    expect(run.exitCode).toBe(0);
    const envelope = JSON.parse(run.stdout) as {
      ok: boolean;
      data: { state: string; attempts: Record<string, number> };
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.state).toBe('24H_ACTIVE');
    expect(envelope.data.attempts['sub-agent_stale_5min_x3']).toBe(2);
  });

  it('when state runs without --json, should pretty-print the JSON envelope', async () => {
    // given: a seeded IDLE snapshot and plain output mode
    // when: 24h-mode state runs
    // then: stdout has the pretty envelope with a newline and exit code is 0
    const root = makeRoot();
    seedState(root, { state: 'IDLE' });

    const run = await run24h(root, ['state'], false);

    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe('');
    expect(run.stdout).toContain('\n');
    expect(JSON.parse(run.stdout) as { ok: boolean }).toMatchObject({ ok: true });
  });

  it('when attempts runs, should print only the state and attempts map', async () => {
    // given: a seeded snapshot with a blocker retry count
    // when: 24h-mode attempts runs with --json
    // then: the data carries exactly state and attempts with the stored count
    const root = makeRoot();
    seedState(root, {
      state: 'USER_CONFIRM',
      attempts: { ...emptyAttempts(), blocker_3_consecutive_slices: 3 }
    });

    const run = await run24h(root, ['attempts']);

    expect(run.exitCode).toBe(0);
    const envelope = JSON.parse(run.stdout) as {
      ok: boolean;
      data: { state: string; attempts: Record<string, number> };
    };
    expect(Object.keys(envelope.data).sort()).toEqual(['attempts', 'state']);
    expect(envelope.data.state).toBe('USER_CONFIRM');
    expect(envelope.data.attempts['blocker_3_consecutive_slices']).toBe(3);
  });

  it('when the state file is corrupt, should fail the state read with 24H_STATE_READ_FAILED', async () => {
    // given: a bound project whose 24h-state.json holds broken JSON
    // when: 24h-mode state runs with --json
    // then: stderr carries 24H_STATE_READ_FAILED and exit code is 1
    const root = makeRoot();
    corruptState(root);

    const run = await run24h(root, ['state']);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stderr) as { code: string }).toMatchObject({
      ok: false,
      code: '24H_STATE_READ_FAILED'
    });
  });

  it('when the state file is corrupt, should fail the attempts read with 24H_STATE_READ_FAILED', async () => {
    // given: a bound project whose 24h-state.json holds broken JSON
    // when: 24h-mode attempts runs with --json
    // then: stderr carries 24H_STATE_READ_FAILED and exit code is 1
    const root = makeRoot();
    corruptState(root);

    const run = await run24h(root, ['attempts']);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stderr) as { code: string }).toMatchObject({
      code: '24H_STATE_READ_FAILED'
    });
  });
});

describe('(behavior) reset sub-action', () => {
  it('when the driver matches the snapshot, should reset to a fresh IDLE snapshot', async () => {
    // given: an engaged snapshot driven by peaks-code with an attempt count
    // when: 24h-mode reset runs with --skill peaks-code
    // then: the output is a fresh IDLE snapshot with a path and the file is rewritten
    const root = makeRoot();
    seedState(root, {
      state: '24H_ACTIVE',
      driver: 'peaks-code',
      driverSince: '2026-12-22T08:00:00.000Z',
      attempts: { ...emptyAttempts(), prd_direction_change: 2 }
    });

    const run = await run24h(root, ['reset', '--skill', 'peaks-code']);

    expect(run.exitCode).toBe(0);
    const envelope = JSON.parse(run.stdout) as {
      ok: boolean;
      data: {
        state: string;
        driver: string | null;
        attempts: Record<string, number>;
        path: string;
      };
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.state).toBe('IDLE');
    expect(envelope.data.driver).toBeNull();
    expect(envelope.data.attempts['prd_direction_change']).toBe(0);
    expect(envelope.data.path).toContain('24h-state.json');
    expect(read24hState(root, SID).state).toBe('IDLE');
  });

  it('when a different skill resets an engaged run, should report the driver conflict in JSON', async () => {
    // given: an engaged snapshot driven by peaks-code
    // when: reset runs with --skill peaks-rd
    // then: stderr names the conflict and the snapshot stays engaged
    const root = makeRoot();
    seedState(root, {
      state: '24H_ACTIVE',
      driver: 'peaks-code',
      driverSince: '2026-12-22T08:00:00.000Z'
    });

    const run = await run24h(root, ['reset', '--skill', 'peaks-rd']);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stderr) as { code: string; nextActions: string[] }).toMatchObject({
      ok: false,
      code: '24H_DRIVER_CONFLICT'
    });
    expect(read24hState(root, SID).state).toBe('24H_ACTIVE');
  });

  it('when a conflicting reset runs without --json, should print the conflict in human form', async () => {
    // given: an engaged snapshot driven by peaks-code and human output mode
    // when: reset runs with --skill peaks-rd
    // then: stderr carries the conflict code, message and arrowed next action
    const root = makeRoot();
    seedState(root, {
      state: '24H_ACTIVE',
      driver: 'peaks-code',
      driverSince: '2026-12-22T08:00:00.000Z'
    });

    const run = await run24h(root, ['reset', '--skill', 'peaks-rd'], false);

    expect(run.exitCode).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('24H_DRIVER_CONFLICT:');
    expect(run.stderr).toContain('→ ');
  });

  it('when the state file is corrupt, should fail reset with 24H_STATE_WRITE_FAILED', async () => {
    // given: a bound project whose 24h-state.json holds broken JSON
    // when: reset runs with a matching skill
    // then: stderr carries 24H_STATE_WRITE_FAILED and exit code is 1
    const root = makeRoot();
    corruptState(root);

    const run = await run24h(root, ['reset', '--skill', 'peaks-code']);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stderr) as { code: string }).toMatchObject({
      code: '24H_STATE_WRITE_FAILED'
    });
  });
});

describe('(a11y) missing session resolution and constants', () => {
  it('when no session is bound, should fail state with NO_ACTIVE_SESSION in JSON', async () => {
    // given: a project root with no canonical session binding
    // when: 24h-mode state runs without --session-id
    // then: stderr carries NO_ACTIVE_SESSION and exit code is 1
    const root = makeRoot(false);

    const run = await run24h(root, ['state']);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stderr) as { code: string }).toMatchObject({
      ok: false,
      code: 'NO_ACTIVE_SESSION'
    });
  });

  it('when no session is bound, should fail attempts with NO_ACTIVE_SESSION', async () => {
    // given: a project root with no binding
    // when: 24h-mode attempts runs
    // then: the code is NO_ACTIVE_SESSION and exit code is 1
    const root = makeRoot(false);

    const run = await run24h(root, ['attempts']);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stderr) as { code: string }).toMatchObject({
      code: 'NO_ACTIVE_SESSION'
    });
  });

  it('when no session is bound, should fail reset with NO_ACTIVE_SESSION', async () => {
    // given: a project root with no binding
    // when: 24h-mode reset runs with a skill
    // then: the code is NO_ACTIVE_SESSION and exit code is 1
    const root = makeRoot(false);

    const run = await run24h(root, ['reset', '--skill', 'peaks-code']);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stderr) as { code: string }).toMatchObject({
      code: 'NO_ACTIVE_SESSION'
    });
  });

  it('when state fails without --json, should write the code prefix to stderr', async () => {
    // given: a project root with no binding and human output mode
    // when: 24h-mode state runs
    // then: stdout stays empty and stderr carries the code prefix
    const root = makeRoot(false);

    const run = await run24h(root, ['state'], false);

    expect(run.exitCode).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('NO_ACTIVE_SESSION:');
  });

  it('when the module constants are read, should expose states and exit conditions', () => {
    // given: the exported SESSION_24H_MODE_CONSTANTS object
    // when: its two fields are inspected
    // then: IDLE and HANDOFF are included and at least one exit condition exists
    expect(SESSION_24H_MODE_CONSTANTS.STATES).toContain('IDLE');
    expect(SESSION_24H_MODE_CONSTANTS.STATES).toContain('HANDOFF');
    expect(SESSION_24H_MODE_CONSTANTS.HANDOFF_EXIT_CONDITIONS.length).toBeGreaterThan(0);
  });

  it('when the project option is omitted on state, should fall back to the cwd', async () => {
    // given: a temp cwd and a direct state action with only a session id
    // when: the action handler runs without a project option
    // then: the cwd fallback reads an empty snapshot and prints ok
    const root = makeRoot(false);
    const previous = process.cwd();
    process.chdir(root);
    try {
      const run = await invokeAction('state', { sessionId: SID, json: true }, {});
      expect(run.exitCode).toBe(0);
      expect(JSON.parse(run.stdout) as { ok: boolean }).toMatchObject({ ok: true });
    } finally {
      process.chdir(previous);
    }
  });

  it('when the project option is omitted on attempts, should fall back to the cwd', async () => {
    // given: a temp cwd and a direct attempts action with only a session id
    // when: the action handler runs without a project option
    // then: the cwd fallback prints the empty snapshot attempts map
    const root = makeRoot(false);
    const previous = process.cwd();
    process.chdir(root);
    try {
      const run = await invokeAction('attempts', { sessionId: SID, json: true }, {});
      expect(run.exitCode).toBe(0);
      const envelope = JSON.parse(run.stdout) as {
        ok: boolean;
        data: { state: string; attempts: Record<string, number> };
      };
      expect(envelope.ok).toBe(true);
      expect(envelope.data.state).toBe('IDLE');
    } finally {
      process.chdir(previous);
    }
  });

  it('when the project option is omitted on reset, should write the fresh snapshot under the cwd', async () => {
    // given: a temp cwd and a direct reset action with only a session id and skill
    // when: the action handler runs without a project option
    // then: a fresh IDLE snapshot is written under the cwd and exit code is 0
    const root = makeRoot(false);
    const previous = process.cwd();
    process.chdir(root);
    try {
      const run = await invokeAction(
        'reset',
        { sessionId: SID, json: true },
        { skill: 'peaks-code' }
      );
      expect(run.exitCode).toBe(0);
      expect(JSON.parse(run.stdout) as { ok: boolean }).toMatchObject({ ok: true });
      expect(read24hState(root, SID).state).toBe('IDLE');
    } finally {
      process.chdir(previous);
    }
  });

  it('when transition runs through the registered command, should move the state', async () => {
    // given: a seeded IDLE snapshot and a bound session
    // when: 24h-mode transition targets WAITING_USER with a skill
    // then: the snapshot advances to WAITING_USER and exit code is 0
    const root = makeRoot();
    seedState(root, { state: 'IDLE' });

    const run = await run24h(root, [
      'transition',
      '--state',
      'WAITING_USER',
      '--skill',
      'peaks-code'
    ]);

    expect(run.exitCode).toBe(0);
    expect(read24hState(root, SID).state).toBe('WAITING_USER');
  });
});
