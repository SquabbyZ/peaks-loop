// tests/unit/cli/commands/cron-scheduler-stop-command.test.ts
//
// `peaks cron-scheduler stop` through its registered Commander command: the
// no-pid-file outcome, SIGTERM success and failure, dead-pid handling,
// best-effort unlink failure, project-root resolution and the
// SCHEDULER_STOP_FAILED failure envelope.

import { Command } from 'commander';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/cron-scheduler-stop-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const fsControl = vi.hoisted(() => ({ failUnlink: false }));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    unlinkSync: ((filePath: Parameters<typeof actual.unlinkSync>[0]) => {
      if (fsControl.failUnlink) throw new Error('EBUSY: resource busy');
      return actual.unlinkSync(filePath);
    }) as typeof actual.unlinkSync
  };
});

import { registerCronSchedulerStopCommand } from '../../../../src/cli/commands/cron-scheduler-stop-command.js';

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

function pidFilePath(): string {
  return join(ws.path, '.peaks', 'cron', 'scheduler.pid');
}

function seedPid(pid: number): void {
  const file = pidFilePath();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, String(pid), 'utf8');
}

async function runStop(
  args: readonly string[]
): Promise<{ captured: CapturedIo; exitCode: number }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const root = new Command('cron-scheduler');
  root.exitOverride();
  registerCronSchedulerStopCommand(root, io);
  await root.parseAsync(['stop', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  return { captured, exitCode };
}

beforeEach(() => {
  ws = useTmpWorkspace('peaks-cron-stop-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  fsControl.failUnlink = false;
});

afterEach(() => {
  fsControl.failUnlink = false;
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
  cleanupTmpWorkspace();
});

describe('(behavior) scheduler stop without a pid file', () => {
  it('when no pid file exists in JSON mode, should report no-pid-file and exit 0', async () => {
    // given: a project root with no scheduler pid file
    // when: cron-scheduler stop runs with --json
    // then: the envelope reports no-pid-file and nothing to stop
    const run = await runStop(['--project', ws.path, '--json']);
    expect(run.exitCode).toBe(0);
    expect(run.captured.stderr).toEqual([]);
    expect(JSON.parse(run.captured.text())).toMatchObject({
      ok: true,
      command: 'cron-scheduler.stop',
      data: { projectRoot: ws.path, stopped: false, reason: 'no-pid-file' },
      nextActions: ['No scheduler pid file found; nothing to stop.']
    });
  });

  it('when no pid file exists in human mode, should print data and the next action', async () => {
    // given: a project root with no scheduler pid file
    // when: cron-scheduler stop runs without --json
    // then: stdout holds the data JSON followed by the next action line
    const run = await runStop(['--project', ws.path]);
    expect(run.exitCode).toBe(0);
    expect(run.captured.stderr).toEqual([]);
    expect(JSON.parse(run.captured.stdout[0] ?? '')).toMatchObject({
      stopped: false,
      reason: 'no-pid-file'
    });
    expect(run.captured.stdout[1]).toContain('next: No scheduler pid file found; nothing to stop.');
  });
});

describe('(integration) scheduler stop signalling paths', () => {
  it('when the pid is alive and SIGTERM succeeds, should signal and remove the pid file', async () => {
    // given: a pid file naming a pid that reports alive and accept SIGTERM
    // when: cron-scheduler stop runs with --json
    // then: process.kill receives 0 then SIGTERM, the pid file is removed and stopped is true
    seedPid(4242);
    const killCalls: Array<[number, string | number | undefined]> = [];
    vi.spyOn(process, 'kill').mockImplementation(((pid: number, signal?: string | number) => {
      killCalls.push([pid, signal]);
      return true;
    }) as never);
    const run = await runStop(['--project', ws.path, '--json']);
    expect(run.exitCode).toBe(0);
    expect(killCalls).toEqual([
      [4242, 0],
      [4242, 'SIGTERM']
    ]);
    expect(existsSync(pidFilePath())).toBe(false);
    expect(JSON.parse(run.captured.text())).toMatchObject({
      ok: true,
      command: 'cron-scheduler.stop',
      data: { projectRoot: ws.path, stopped: true, pid: 4242, pidFile: pidFilePath() },
      nextActions: ['Sent SIGTERM to pid 4242; pid file removed.']
    });
  });

  it('when SIGTERM throws, should report stopped false in human mode and remove the pid file', async () => {
    // given: a live pid whose SIGTERM call throws
    // when: cron-scheduler stop runs without --json
    // then: the pid file is still removed and stdout reports stopped false
    seedPid(4243);
    vi.spyOn(process, 'kill').mockImplementation(((_pid: number, signal?: string | number) => {
      if (signal === 'SIGTERM') throw new Error('EPERM');
      return true;
    }) as never);
    const run = await runStop(['--project', ws.path]);
    expect(run.exitCode).toBe(0);
    expect(existsSync(pidFilePath())).toBe(false);
    expect(JSON.parse(run.captured.stdout[0] ?? '')).toMatchObject({
      stopped: false,
      pid: 4243,
      pidFile: pidFilePath()
    });
    expect(run.captured.stdout[1]).toContain('pid 4243 was not alive; pid file removed.');
  });

  it('when the pid is dead, should report stopped false and remove the pid file', async () => {
    // given: a pid file naming a pid that process.kill reports gone
    // when: cron-scheduler stop runs with --json
    // then: no signal is sent and the pid file is removed
    seedPid(4244);
    const killSpy = vi.spyOn(process, 'kill').mockImplementation((() => {
      throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
    }) as never);
    const run = await runStop(['--project', ws.path, '--json']);
    expect(run.exitCode).toBe(0);
    expect(killSpy).toHaveBeenCalledTimes(1);
    expect(existsSync(pidFilePath())).toBe(false);
    expect(JSON.parse(run.captured.text())).toMatchObject({
      ok: true,
      data: { stopped: false, pid: 4244 },
      nextActions: ['pid 4244 was not alive; pid file removed.']
    });
  });

  it('when unlinking the pid file throws, should still report success', async () => {
    // given: a live pid and an unlinkSync that throws EBUSY
    // when: cron-scheduler stop runs with --json
    // then: the failure is swallowed best-effort and stopped remains true
    seedPid(4245);
    vi.spyOn(process, 'kill').mockImplementation((() => true) as never);
    fsControl.failUnlink = true;
    const run = await runStop(['--project', ws.path, '--json']);
    expect(run.exitCode).toBe(0);
    expect(existsSync(pidFilePath())).toBe(true);
    expect(JSON.parse(run.captured.text())).toMatchObject({
      ok: true,
      data: { stopped: true, pid: 4245 }
    });
  });
});

describe('(behavior) scheduler stop root resolution and failures', () => {
  it('when --project is omitted inside a git root, should resolve that git root', async () => {
    // given: the temp workspace carries a .git directory and a live pid file
    // when: cron-scheduler stop runs without --project
    // then: the pid is signalled and the envelope names the workspace root
    mkdirSync(join(ws.path, '.git'));
    seedPid(4343);
    vi.spyOn(process, 'kill').mockImplementation((() => true) as never);
    const run = await runStop(['--json']);
    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.captured.text())).toMatchObject({
      data: { projectRoot: ws.path, stopped: true, pid: 4343 }
    });
  });

  it('when --project is omitted with no marker, should fall back to cwd', async () => {
    // given: a fresh workspace with no git or project config marker
    // when: cron-scheduler stop runs without --project
    // then: the no-pid-file payload names cwd as the project root
    const run = await runStop(['--json']);
    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.captured.text())).toMatchObject({
      data: { projectRoot: ws.path, stopped: false, reason: 'no-pid-file' }
    });
  });

  it('when the pid file cannot be read, should fail SCHEDULER_STOP_FAILED in JSON', async () => {
    // given: a scheduler.pid path that is a directory instead of a file
    // when: cron-scheduler stop runs with --json
    // then: the failure envelope reports SCHEDULER_STOP_FAILED and exit is 1
    mkdirSync(pidFilePath(), { recursive: true });
    const run = await runStop(['--project', ws.path, '--json']);
    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.captured.text())).toMatchObject({
      ok: false,
      command: 'cron-scheduler.stop',
      code: 'SCHEDULER_STOP_FAILED',
      data: { projectRoot: ws.path },
      nextActions: ['Verify the pid file is readable / the process is yours.']
    });
  });

  it('when the pid file cannot be read in human mode, should write the failure to stderr', async () => {
    // given: a scheduler.pid path that is a directory instead of a file
    // when: cron-scheduler stop runs without --json
    // then: stdout stays empty, stderr carries the code and exit is 1
    mkdirSync(pidFilePath(), { recursive: true });
    const run = await runStop(['--project', ws.path]);
    expect(run.exitCode).toBe(1);
    expect(run.captured.stdout).toEqual([]);
    expect(run.captured.stderrText()).toContain('SCHEDULER_STOP_FAILED:');
    expect(run.captured.stderrText()).toContain(
      '- Verify the pid file is readable / the process is yours.'
    );
  });
});
