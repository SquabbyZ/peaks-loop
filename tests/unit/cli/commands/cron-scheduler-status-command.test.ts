// tests/unit/cli/commands/cron-scheduler-status-command.test.ts
//
// `peaks cron-scheduler status` through Commander: alive and dead pid states,
// due-task counts, schedule read fallback, project-root resolution, malformed
// pid handling and both JSON / human envelopes.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerCronSchedulerStatusCommand } from '../../../../src/cli/commands/cron-scheduler-status-command.js';

declareDimensions('tests/unit/cli/commands/cron-scheduler-status-command.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type ScheduleEntryFixture = {
  id: string;
  name: string;
  command: string;
  args: string[];
  intervalMs: number;
  lastRunAt: number | null;
  enabled: boolean;
  createdAt: number;
};

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: {
    projectRoot?: string;
    pid?: number | null;
    alive?: boolean;
    scheduleEntries?: number;
    dueTaskCount?: number;
  };
  nextActions: string[];
};

function writeAt(root: string, rel: string, content: string): void {
  const file = join(root, ...rel.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function entry(id: string, overrides: Partial<ScheduleEntryFixture> = {}): ScheduleEntryFixture {
  return {
    id,
    name: id,
    command: 'worktree',
    args: ['list'],
    intervalMs: 60_000,
    lastRunAt: null,
    enabled: true,
    createdAt: 1,
    ...overrides
  };
}

function writeSchedule(root: string, entries: ScheduleEntryFixture[]): void {
  writeAt(root, '.peaks/cron/schedule.json', JSON.stringify({ version: 1, entries }));
}

function writePid(root: string, pid: string | number): void {
  writeAt(root, '.peaks/cron/scheduler.pid', String(pid));
}

async function runStatus(args: string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number | undefined;
}> {
  const { io, captured } = makeCapturedIo();
  const cmd = new Command('cron-scheduler');
  cmd.exitOverride();
  cmd.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerCronSchedulerStatusCommand(cmd, io);
  await cmd.parseAsync(['status', ...args], { from: 'user' });
  return {
    stdout: captured.text(),
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined
  };
}

describe('peaks cron-scheduler status command', () => {
  const ws = withTmpWorkspacePerTest('peaks-cron-status-cmd-');

  beforeEach(() => {
    process.exitCode = 0;
  });

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('when the scheduler pid is alive, should count only due enabled tasks', async () => {
    // given: a live pid file and three schedule entries (one due, one future, one disabled)
    // when: cron-scheduler status runs with --project and --json
    // then: the envelope reports alive true, three entries and one due task
    const root = ws().path;
    writePid(root, process.pid);
    writeSchedule(root, [
      entry('due'),
      entry('future', { lastRunAt: Date.now(), intervalMs: 3_600_000 }),
      entry('disabled', { enabled: false })
    ]);
    const result = await runStatus(['--project', root, '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(envelope).toMatchObject({
      ok: true,
      command: 'cron-scheduler.status',
      data: {
        projectRoot: root,
        pid: process.pid,
        alive: true,
        scheduleEntries: 3,
        dueTaskCount: 1
      }
    });
    expect(envelope.nextActions[0]).toContain(`Scheduler alive at pid ${process.pid}`);
  });

  it('when no pid file exists, should report not running in human mode with zero due tasks', async () => {
    // given: a schedule entry but no scheduler pid file
    // when: cron-scheduler status runs without --json
    // then: stdout carries the data JSON and the not-running next line, exit 0
    const root = ws().path;
    writeSchedule(root, [entry('pending')]);
    const result = await runStatus(['--project', root]);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    const lines = result.stdout.split('\n');
    const data = JSON.parse(result.stdout.split('\nnext: ')[0] ?? '{}') as Envelope['data'];
    expect(data).toMatchObject({
      projectRoot: root,
      pid: null,
      alive: false,
      scheduleEntries: 1,
      dueTaskCount: 0
    });
    expect(lines.join('\n')).toContain('next: Scheduler is NOT running.');
  });

  it('when --project is omitted and cwd has a .git marker, should resolve the cwd as project root', async () => {
    // given: a temp cwd with a .git marker and no schedule or pid
    // when: cron-scheduler status runs with --json and no --project
    // then: the envelope names the cwd as projectRoot
    const root = ws().path;
    mkdirSync(join(root, '.git'), { recursive: true });
    const result = await runStatus(['--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(0);
    expect(String(envelope.data.projectRoot).toLowerCase()).toBe(root.toLowerCase());
    expect(envelope.data.alive).toBe(false);
    expect(envelope.data.scheduleEntries).toBe(0);
  });

  it('when --project is omitted and cwd has no project marker, should fall back to cwd', async () => {
    // given: a bare temp cwd with no .git, config or package marker
    // when: cron-scheduler status runs with --json
    // then: the cwd is still reported as the project root
    const root = ws().path;
    const result = await runStatus(['--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(0);
    expect(String(envelope.data.projectRoot).toLowerCase()).toBe(root.toLowerCase());
  });

  it('when the pid file holds invalid numbers, should treat the scheduler as not alive', async () => {
    // given: pid files holding a non-number and a zero
    // when: cron-scheduler status runs with --json for each value
    // then: each reports pid null and alive false
    const root = ws().path;
    writePid(root, 'abc');
    const nonNumber = JSON.parse(
      (await runStatus(['--project', root, '--json'])).stdout
    ) as Envelope;
    writePid(root, 0);
    const zero = JSON.parse((await runStatus(['--project', root, '--json'])).stdout) as Envelope;
    expect(nonNumber.data.pid).toBeNull();
    expect(nonNumber.data.alive).toBe(false);
    expect(zero.data.pid).toBeNull();
    expect(zero.data.alive).toBe(false);
  });

  it('when the pid file names a dead process, should report alive false and no due tasks', async () => {
    // given: a very large dead pid and a due schedule entry
    // when: cron-scheduler status runs with --project and --json
    // then: the pid is read but alive is false, so dueTaskCount stays zero
    const root = ws().path;
    writePid(root, 999_999_999);
    writeSchedule(root, [entry('due')]);
    const result = await runStatus(['--project', root, '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(0);
    expect(envelope.data).toMatchObject({
      pid: 999_999_999,
      alive: false,
      scheduleEntries: 1,
      dueTaskCount: 0
    });
  });

  it('when the schedule file is malformed and the scheduler is stopped, should degrade to zero entries', async () => {
    // given: malformed schedule.json and no scheduler pid file
    // when: cron-scheduler status runs with --project and --json
    // then: the inner catch reports zero schedule entries and success
    const root = ws().path;
    writeAt(root, '.peaks/cron/schedule.json', 'not valid json');
    const result = await runStatus(['--project', root, '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({ alive: false, scheduleEntries: 0, dueTaskCount: 0 });
  });

  it('when reading the pid file throws, should return SCHEDULER_STATUS_FAILED in JSON and exit 1', async () => {
    // given: a directory sitting where scheduler.pid belongs
    // when: cron-scheduler status runs with --project and --json
    // then: the outer catch returns the failure envelope naming the project root
    const root = ws().path;
    mkdirSync(join(root, '.peaks/cron/scheduler.pid'), { recursive: true });
    const result = await runStatus(['--project', root, '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SCHEDULER_STATUS_FAILED');
    expect(envelope.data.projectRoot).toBe(root);
    expect(envelope.nextActions).toEqual(['Verify the .peaks/cron/ directory exists.']);
  });

  it('when reading the pid file throws in human mode, should print the failure on stderr', async () => {
    // given: a directory at the pid file path and no --json flag
    // when: cron-scheduler status runs
    // then: stdout is empty and stderr names the failure code and action
    const root = ws().path;
    mkdirSync(join(root, '.peaks/cron/scheduler.pid'), { recursive: true });
    const result = await runStatus(['--project', root]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('SCHEDULER_STATUS_FAILED:');
    expect(result.stderr).toContain('- Verify the .peaks/cron/ directory exists.');
  });
});
