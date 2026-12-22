// tests/unit/cli/commands/cron-scheduler-start-command.test.ts
//
// `peaks cron-scheduler start` through its registered Commander command: the
// detached spawn arguments and env, pid-file writing, idempotent refusal for a
// live pid, restart after a dead pid, project-root resolution and the
// SCHEDULER_START_FAILED failure envelope. Child spawning is replaced so no
// daemon process is ever created.

import { Command } from 'commander';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/cron-scheduler-start-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const cpControl = vi.hoisted(() => ({
  spawnImpl: null as null | ((...args: unknown[]) => unknown)
}));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    spawn: ((...args: unknown[]) => {
      if (cpControl.spawnImpl === null) {
        throw new Error('spawn should not have been called');
      }
      return cpControl.spawnImpl(...args);
    }) as typeof actual.spawn
  };
});

import { registerCronSchedulerStartCommand } from '../../../../src/cli/commands/cron-scheduler-start-command.js';
import { findSchedulerEntryPoint } from '../../../../src/cli/commands/cron-scheduler-shared.js';

type SpawnCall = {
  command: string;
  args: string[];
  options: Record<string, unknown>;
};

function makeChild(pid: unknown): { pid: unknown; unref: ReturnType<typeof vi.fn> } {
  return { pid, unref: vi.fn() };
}

function makeSpawnMock(pid: unknown): {
  mock: ReturnType<typeof vi.fn>;
  calls: SpawnCall[];
  child: { pid: unknown; unref: ReturnType<typeof vi.fn> };
} {
  const calls: SpawnCall[] = [];
  const child = makeChild(pid);
  const mock = vi.fn((command: string, args: string[], options: Record<string, unknown>) => {
    calls.push({ command, args: [...args], options });
    return child;
  });
  cpControl.spawnImpl = (...args: unknown[]) =>
    mock(args[0] as string, args[1] as string[], args[2] as Record<string, unknown>);
  return { mock, calls, child };
}

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

function pidFilePath(): string {
  return join(ws.path, '.peaks', 'cron', 'scheduler.pid');
}

function seedPid(pid: number | string): void {
  const file = pidFilePath();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, String(pid), 'utf8');
}

function ensureCronDir(): void {
  mkdirSync(join(ws.path, '.peaks', 'cron'), { recursive: true });
}

async function runStart(
  args: readonly string[]
): Promise<{ captured: CapturedIo; exitCode: number }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const root = new Command('cron-scheduler');
  root.exitOverride();
  registerCronSchedulerStartCommand(root, io);
  await root.parseAsync(['start', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  return { captured, exitCode };
}

beforeEach(() => {
  ws = useTmpWorkspace('peaks-cron-start-');
  ensureCronDir();
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  cpControl.spawnImpl = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
  cleanupTmpWorkspace();
});

describe('(behavior) and (integration) scheduler start spawning', () => {
  it('when no scheduler is running and spawn succeeds, should write the pid file and report it', async () => {
    // given: a project root with no scheduler pid file and a spawn returning pid 4321
    // when: cron-scheduler start runs with --json
    // then: the detached spawn options are passed, the pid file is written and the envelope names the pid
    const spawn = makeSpawnMock(4321);
    const run = await runStart(['--project', ws.path, '--json']);
    expect(run.exitCode).toBe(0);
    expect(run.captured.stderr).toEqual([]);
    const envelope = JSON.parse(run.captured.text()) as {
      ok: boolean;
      command: string;
      data: Record<string, unknown>;
      nextActions: string[];
    };
    expect(envelope).toMatchObject({
      ok: true,
      command: 'cron-scheduler.start',
      data: {
        projectRoot: ws.path,
        started: true,
        pid: 4321,
        pidFile: pidFilePath()
      }
    });
    expect(envelope.nextActions[0]).toContain('Scheduler started at pid 4321');
    expect(existsSync(pidFilePath())).toBe(true);
    expect(readFileSync(pidFilePath(), 'utf8')).toBe('4321');
    expect(spawn.child.unref).toHaveBeenCalledTimes(1);
    expect(spawn.mock).toHaveBeenCalledTimes(1);
    const call = spawn.calls[0];
    expect(call?.command).toBe(process.execPath);
    expect(call?.args).toEqual([findSchedulerEntryPoint(), '--project', ws.path]);
    expect(call?.options).toMatchObject({
      cwd: ws.path,
      stdio: 'ignore',
      detached: true,
      windowsHide: true
    });
    expect(call?.options.env).toMatchObject({
      PEAKS_CRON_SCHEDULER: '1',
      PEAKS_CRON_SCHEDULER_DAEMON: '1'
    });
  });

  it('when spawn succeeds in human mode, should print the data JSON and next actions', async () => {
    // given: a project root with no scheduler pid file and a spawn returning pid 5555
    // when: cron-scheduler start runs without --json
    // then: data and both next actions reach stdout with exit 0
    makeSpawnMock(5555);
    const run = await runStart(['--project', ws.path]);
    expect(run.exitCode).toBe(0);
    expect(run.captured.stderr).toEqual([]);
    expect(run.captured.stdout).toHaveLength(3);
    expect(JSON.parse(run.captured.stdout[0] ?? '')).toMatchObject({ started: true, pid: 5555 });
    expect(run.captured.stdout[1]).toContain('next: Scheduler started at pid 5555');
    expect(run.captured.stdout[2]).toContain('next: Use `peaks cron-scheduler status`');
  });

  it('when an alive pid already exists, should refuse to start a second scheduler in JSON', async () => {
    // given: a pid file pointing at this live test process
    // when: cron-scheduler start runs with --json
    // then: the already-running envelope is printed and spawn is never called
    seedPid(process.pid);
    const spawn = makeSpawnMock(9999);
    const run = await runStart(['--project', ws.path, '--json']);
    expect(run.exitCode).toBe(0);
    expect(spawn.mock).not.toHaveBeenCalled();
    expect(JSON.parse(run.captured.text())).toMatchObject({
      ok: true,
      command: 'cron-scheduler.start',
      data: {
        projectRoot: ws.path,
        started: false,
        alreadyRunning: true,
        existingPid: process.pid
      }
    });
  });

  it('when an alive pid already exists in human mode, should print the refusal data and next actions', async () => {
    // given: a pid file pointing at this live test process
    // when: cron-scheduler start runs without --json
    // then: stdout carries the refusal payload and restart hint with exit 0
    seedPid(process.pid);
    const spawn = makeSpawnMock(9999);
    const run = await runStart(['--project', ws.path]);
    expect(run.exitCode).toBe(0);
    expect(spawn.mock).not.toHaveBeenCalled();
    expect(JSON.parse(run.captured.stdout[0] ?? '')).toMatchObject({
      started: false,
      alreadyRunning: true,
      existingPid: process.pid
    });
    expect(run.captured.stdout[1]).toContain(
      `next: Scheduler already running at pid ${process.pid}`
    );
  });

  it('when the pid file holds a dead pid, should start a fresh scheduler', async () => {
    // given: a pid file with a pid reported as gone by process.kill
    // when: cron-scheduler start runs with --json
    // then: the dead pid is replaced by the newly spawned pid
    seedPid(424242);
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
    });
    const spawn = makeSpawnMock(7777);
    const run = await runStart(['--project', ws.path, '--json']);
    expect(run.exitCode).toBe(0);
    expect(killSpy).toHaveBeenCalled();
    expect(spawn.mock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(run.captured.text())).toMatchObject({
      ok: true,
      data: { started: true, pid: 7777 }
    });
    expect(readFileSync(pidFilePath(), 'utf8')).toBe('7777');
  });
});

describe('(behavior) scheduler start root resolution and failures', () => {
  it('when --project is omitted in a git workspace, should resolve the git root', async () => {
    // given: the temp workspace carries a .git directory
    // when: cron-scheduler start runs without --project
    // then: the envelope and spawn argument name the workspace root
    mkdirSync(join(ws.path, '.git'));
    const spawn = makeSpawnMock(8888);
    const run = await runStart(['--json']);
    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.captured.text())).toMatchObject({
      data: { projectRoot: ws.path, started: true, pid: 8888 }
    });
    expect(spawn.calls[0]?.args).toEqual([findSchedulerEntryPoint(), '--project', ws.path]);
  });

  it('when --project is omitted with no marker, should fall back to the current directory', async () => {
    // given: a fresh workspace with no git or project config marker
    // when: cron-scheduler start runs without --project
    // then: the envelope names cwd as the project root
    const spawn = makeSpawnMock(8989);
    const run = await runStart(['--json']);
    expect(run.exitCode).toBe(0);
    expect(spawn.mock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(run.captured.text())).toMatchObject({
      data: { projectRoot: ws.path, started: true, pid: 8989 }
    });
  });

  it('when spawn returns no pid, should fail SCHEDULER_START_FAILED in JSON and exit 1', async () => {
    // given: a spawn result without a numeric pid
    // when: cron-scheduler start runs with --json
    // then: the failure envelope carries the error and the required next actions
    makeSpawnMock(undefined);
    const run = await runStart(['--project', ws.path, '--json']);
    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.captured.text())).toMatchObject({
      ok: false,
      command: 'cron-scheduler.start',
      code: 'SCHEDULER_START_FAILED',
      message: 'spawn returned no pid',
      data: { projectRoot: ws.path },
      nextActions: [
        'Verify the peaks-cron-scheduler.js entry point is on disk.',
        'Check that the .peaks/cron/ directory is writable.'
      ]
    });
  });

  it('when spawn returns no pid in human mode, should write the failure to stderr and exit 1', async () => {
    // given: a spawn result without a numeric pid
    // when: cron-scheduler start runs without --json
    // then: stdout stays empty, stderr carries the code and exit is 1
    makeSpawnMock(undefined);
    const run = await runStart(['--project', ws.path]);
    expect(run.exitCode).toBe(1);
    expect(run.captured.stdout).toEqual([]);
    expect(run.captured.stderrText()).toContain('SCHEDULER_START_FAILED: spawn returned no pid');
    expect(run.captured.stderrText()).toContain(
      '- Verify the peaks-cron-scheduler.js entry point is on disk.'
    );
  });

  it('when the pid file cannot be read, should fail SCHEDULER_START_FAILED without spawning', async () => {
    // given: a scheduler.pid path that is a directory instead of a file
    // when: cron-scheduler start runs with --json
    // then: the read failure becomes a failure envelope and spawn is never called
    mkdirSync(pidFilePath(), { recursive: true });
    const spawn = makeSpawnMock(1234);
    const run = await runStart(['--project', ws.path, '--json']);
    expect(run.exitCode).toBe(1);
    expect(spawn.mock).not.toHaveBeenCalled();
    expect(JSON.parse(run.captured.text())).toMatchObject({
      ok: false,
      command: 'cron-scheduler.start',
      code: 'SCHEDULER_START_FAILED'
    });
  });
});
