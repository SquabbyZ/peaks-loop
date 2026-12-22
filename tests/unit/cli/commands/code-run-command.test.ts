// tests/unit/cli/commands/code-run-command.test.ts
//
// `peaks code run` 24h bridge branches: the --24h guard, explicit and bound
// session resolution, requested mode, auto-engage via tier/trigger, driver
// conflict, presence-mode warnings and the failure envelope on corrupt state.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/code-run-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

import { registerCodeRunCommand } from '../../../../src/cli/commands/code-run-command.js';
import {
  emptySnapshot,
  read24hState,
  write24hState,
  type State24hSnapshot
} from '../../../../src/services/24h-mode/index.js';

type Json = Record<string, unknown>;
type RunResult = { stdout: string; stderr: string; exitCode: number; envelope: Json };

const SID = '2026-12-23-session-code-run-cmd';
const PRESENCE_SKILL = 'peaks-code';
const roots: string[] = [];
let savedExitCode: typeof process.exitCode;
let previousCwd: string;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  previousCwd = process.cwd();
});

afterEach(() => {
  process.chdir(previousCwd);
  process.exitCode = savedExitCode;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(withBinding = false): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-code-run-cmd-'));
  roots.push(root);
  mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
  writeFileSync(join(root, '.peaks', 'config.json'), '{"schemaVersion":1}\n', 'utf8');
  if (withBinding) {
    writeFileSync(
      join(root, '.peaks', '_runtime', 'session.json'),
      JSON.stringify({ sessionId: SID, projectRoot: root }),
      'utf8'
    );
  }
  return root;
}

function seedPresence(root: string, skill = PRESENCE_SKILL): void {
  const dir = join(root, '.peaks', '_runtime', SID, 'leases');
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString();
  writeFileSync(
    join(dir, `presence-caller-${skill}.json`),
    JSON.stringify({
      callerId: 'caller-a',
      workflowId: 'wf-code-run',
      graphRef: 'graphs/wf-code-run.json',
      skill,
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
    ...emptySnapshot(new Date('2026-12-23T08:00:00.000Z')),
    state: '24H_ACTIVE',
    ...overrides
  });
}

async function runCodeRun(args: readonly string[]): Promise<RunResult> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command('code');
  program.exitOverride();
  registerCodeRunCommand(program, io);
  await program.parseAsync(['run', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  process.exitCode = 0;
  const stdout = captured.stdout.join('');
  return {
    stdout,
    stderr: captured.stderr.join(''),
    exitCode,
    envelope: JSON.parse(stdout) as Json
  };
}

describe('(behavior) requested-mode and session gates', () => {
  it('when --24h is given with an explicit session and no tier, should report requested mode', async () => {
    // given: a project root and an explicit session id, with no change id
    // when: code run runs in text mode without any tier or trigger
    // then: pretty JSON reports 24H_REQUESTED, a null change id and IDLE state
    const root = makeRoot();

    const run = await runCodeRun(['--24h', '--project', root, '--session-id', 'explicit-sid-1']);

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('\n  "ok": true');
    expect(run.envelope).toMatchObject({
      ok: true,
      data: {
        changeId: null,
        mode: '24H_REQUESTED',
        state: 'IDLE',
        brainstorming: 'reference-only',
        sessionId: 'explicit-sid-1'
      }
    });
    expect(String(run.envelope['next'])).toContain('brainstorming reference-only bridge');
  });

  it('when the project has a bound session, should resolve its session id and change id', async () => {
    // given: a project with a canonical session binding and a change id argument
    // when: code run runs with --24h in JSON mode
    // then: the requested envelope uses the bound session id and the change id
    const root = makeRoot(true);

    const run = await runCodeRun(['change-x', '--24h', '--project', root, '--json']);

    expect(run.exitCode).toBe(0);
    expect(run.envelope).toMatchObject({
      ok: true,
      data: {
        changeId: 'change-x',
        mode: '24H_REQUESTED',
        sessionId: SID
      }
    });
  });

  it('when no session id is supplied or bound, should refuse NO_ACTIVE_SESSION', async () => {
    // given: a project with no session binding and no --session-id
    // when: code run runs with --24h
    // then: the refusal names the missing session and exits 1
    const root = makeRoot();

    const run = await runCodeRun(['--24h', '--project', root, '--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      code: 'NO_ACTIVE_SESSION',
      message: 'no --session-id and no canonical binding'
    });
  });

  it('when --project is omitted, should use the current working directory', async () => {
    // given: a config-marked project used as cwd and an explicit session id
    // when: code run runs with --24h and no --project flag
    // then: requested mode reads the IDLE state from the cwd project
    const root = makeRoot();
    process.chdir(root);

    const run = await runCodeRun(['--24h', '--session-id', 'sid-cwd', '--json']);

    expect(run.exitCode).toBe(0);
    expect(run.envelope).toMatchObject({
      ok: true,
      data: { mode: '24H_REQUESTED', sessionId: 'sid-cwd', state: 'IDLE' }
    });
  });
});

describe('(render) auto-engage envelopes and option surface', () => {
  it('when the command is registered, should expose the 24h bridge options', () => {
    // given: a fresh code parent command
    // when: registerCodeRunCommand attaches run
    // then: the run command declares its flags and arguments
    const { io } = makeCapturedIo();
    const program = new Command('code');
    registerCodeRunCommand(program, io);
    const run = program.commands.find((command) => command.name() === 'run');
    expect(run?.options.map((option) => option.long)).toEqual([
      '--24h',
      '--tier',
      '--trigger',
      '--project',
      '--session-id',
      '--json'
    ]);
    expect(run?.registeredArguments.map((argument) => argument.name())).toEqual(['change-id']);
  });

  it('when tier T4 auto-engages without a presence lease, should report advisory warnings', async () => {
    // given: a bound IDLE session with no presence lease
    // when: code run runs with --tier T4
    // then: the state becomes active, trigger falls back to T4 and warnings explain the stamp miss
    const root = makeRoot(true);

    const run = await runCodeRun(['--24h', '--tier', 'T4', '--project', root, '--json']);

    const data = run.envelope['data'] as Json;
    expect(run.exitCode).toBe(0);
    expect(run.envelope['ok']).toBe(true);
    expect(data).toMatchObject({
      mode: '24H_ACTIVE',
      state: '24H_ACTIVE',
      autoEngaged: true,
      trigger: 'T4',
      changeId: null,
      sessionId: SID,
      presenceMode: { applied: false, mode: '24h', reason: 'no-in-flight-lease' }
    });
    expect(String((run.envelope['warnings'] as string[])[0])).toContain('was NOT recorded');
    expect((run.envelope['nextActions'] as string[]).length).toBeGreaterThan(0);
    const state = read24hState(root, SID);
    expect(state.state).toBe('24H_ACTIVE');
    expect(state.enteredFrom).toBe('IDLE');
    expect(state.exitCondition).toBeNull();
    expect(state.driver).toBeNull();
  });

  it('when trigger T3 auto-engages with a presence lease, should stamp presence mode 24h', async () => {
    // given: a bound IDLE session with a running peaks-code presence lease
    // when: code run runs with --trigger T3 and a change id
    // then: presence is stamped 24h, no advisory is emitted and peaks-code drives
    const root = makeRoot(true);
    seedPresence(root);

    const run = await runCodeRun([
      'change-trigger',
      '--24h',
      '--trigger',
      'T3',
      '--project',
      root,
      '--json'
    ]);

    const data = run.envelope['data'] as Json;
    expect(run.exitCode).toBe(0);
    expect(data).toMatchObject({
      changeId: 'change-trigger',
      mode: '24H_ACTIVE',
      trigger: 'T3',
      presenceMode: { applied: true, mode: '24h' }
    });
    expect(run.envelope['warnings']).toEqual([]);
    expect(run.envelope['nextActions']).toEqual([]);
    expect(read24hState(root, SID).driver).toBe(PRESENCE_SKILL);
  });

  it('when trigger T4 auto-engages, should also treat T4 as an auto-engage trigger', async () => {
    // given: a bound IDLE session with a peaks-code presence lease
    // when: code run runs with --trigger T4
    // then: the run becomes 24H_ACTIVE with trigger T4
    const root = makeRoot(true);
    seedPresence(root);

    const run = await runCodeRun(['--24h', '--trigger', 'T4', '--project', root, '--json']);

    expect(run.exitCode).toBe(0);
    expect((run.envelope['data'] as Json)['trigger']).toBe('T4');
    expect(read24hState(root, SID).state).toBe('24H_ACTIVE');
  });
});

describe('(integration) driver guard and state failures', () => {
  it('when another skill drivers the engaged run, should refuse 24H_DRIVER_CONFLICT', async () => {
    // given: an engaged run driven by peaks-race-design and a peaks-code presence
    // when: code run auto-engages with --tier T3
    // then: the conflict refusal exits 1 and leaves the state untouched
    const root = makeRoot(true);
    seedPresence(root);
    seedState(root, { driver: 'peaks-race-design', driverSince: '2026-12-23T09:00:00.000Z' });

    const run = await runCodeRun(['--24h', '--tier', 'T3', '--project', root, '--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      code: '24H_DRIVER_CONFLICT',
      sessionId: SID
    });
    expect(String(run.envelope['nextActions'])).toContain('--take-over');
    expect(read24hState(root, SID).driver).toBe('peaks-race-design');
  });

  it('when the 24h state file is corrupt, should report CODE_RUN_24H_FAILED with the session', async () => {
    // given: a malformed 24h-state.json for the explicit session
    // when: code run runs with --24h
    // then: the failure envelope carries the parse error and the session id
    const root = makeRoot();
    const dir = join(root, '.peaks', '_runtime', 'sid-corrupt');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '24h-state.json'), '{not-json', 'utf8');

    const run = await runCodeRun([
      '--24h',
      '--project',
      root,
      '--session-id',
      'sid-corrupt',
      '--json'
    ]);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      code: 'CODE_RUN_24H_FAILED',
      sessionId: 'sid-corrupt'
    });
    expect(String(run.envelope['message'])).toMatch(/JSON|Unexpected/i);
  });
});

describe('(a11y) the --24h requirement is stated plainly', () => {
  it('when --24h is omitted in text mode, should print a pretty refusal naming the flag', async () => {
    // given: a project and a change id but no --24h flag
    // when: code run runs in pretty output mode
    // then: the JSON payload explains that --24h is required and exits 1
    const root = makeRoot(true);

    const run = await runCodeRun(['change-x', '--project', root]);

    expect(run.exitCode).toBe(1);
    expect(run.stdout).toContain('\n  "ok": false');
    expect(run.envelope).toMatchObject({
      ok: false,
      code: 'CODE_RUN_24H_REQUIRED',
      message: 'code run requires --24h for this integration surface'
    });
    expect(run.stderr).toBe('');
  });
});
