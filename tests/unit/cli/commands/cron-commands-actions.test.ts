// tests/unit/cli/commands/cron-commands-actions.test.ts
//
// The three `peaks cron` action handlers (init / list / run) against a real
// temp schedule.json: built-in entry creation, due/nextDueAt annotation and
// sort, -id vs due-target selection, run outcome reporting, lastRunAt
// persistence, cwd root resolution, and malformed-schedule failures.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import type {
  RunRecord,
  ScheduleEntry
} from '../../../../src/cli/commands/cron-commands-schedule.js';

type RunTaskFn = (projectRoot: string, task: ScheduleEntry) => RunRecord;

const runTaskSpy = vi.hoisted(() => vi.fn<RunTaskFn>());

vi.mock('../../../../src/cli/commands/cron-commands.js', () => ({
  runTask: (projectRoot: string, task: ScheduleEntry) => runTaskSpy(projectRoot, task)
}));

import {
  handleCronInit,
  handleCronList,
  handleCronRun
} from '../../../../src/cli/commands/cron-commands-actions.js';
import {
  readSchedule,
  schedulePath,
  SCHEDULE_VERSION,
  writeSchedule
} from '../../../../src/cli/commands/cron-commands-schedule.js';

declareDimensions('tests/unit/cli/commands/cron-commands-actions.test.ts', [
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

type AnnotatedEntry = ScheduleEntry & { due: boolean; nextDueAt: number };

const NOW = 1_000_000_000_000;
const roots: string[] = [];
let savedExitCode: typeof process.exitCode;
let previousCwd: string;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  previousCwd = process.cwd();
  runTaskSpy.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  process.chdir(previousCwd);
  process.exitCode = savedExitCode;
  runTaskSpy.mockReset();
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function makeProject(): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'peaks-cron-actions-')));
  roots.push(root);
  return root;
}

function entry(overrides: Partial<ScheduleEntry> = {}): ScheduleEntry {
  return {
    id: 'task-1',
    name: 'Task one',
    command: 'worktree',
    args: ['list'],
    intervalMs: 1_000,
    lastRunAt: null,
    enabled: true,
    createdAt: 1,
    ...overrides
  };
}

function writeEntries(project: string, entries: readonly ScheduleEntry[]): void {
  writeSchedule(project, { version: SCHEDULE_VERSION, entries });
}

function writeMalformed(project: string): void {
  mkdirSync(join(project, '.peaks', 'cron'), { recursive: true });
  writeFileSync(schedulePath(project), '{not-json', 'utf8');
}

function runRecord(taskId: string, overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id: `rec-${taskId}`,
    taskId,
    startedAt: 1,
    finishedAt: 2,
    exitCode: 0,
    stderr: '',
    ...overrides
  };
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

async function withCwd<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  process.chdir(dir);
  try {
    return await fn();
  } finally {
    process.chdir(previousCwd);
  }
}

type CronOptions = { project?: string; id?: string; json?: boolean };
type CronHandler = (io: ReturnType<typeof makeCapturedIo>['io'], options: CronOptions) => void;

function runHandler(handler: CronHandler, options: CronOptions): CapturedIo {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  handler(io, options);
  return captured;
}

describe('(behavior) cron init', () => {
  it('when the schedule is missing, should add the built-in lease-gc-daily entry', () => {
    // given: a temp project without a schedule file
    // when: cron init runs in JSON mode
    // then: one entry is added and written with the built-in command and interval
    const project = makeProject();
    const captured = runHandler(handleCronInit, { project, json: true });
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'cron.init',
      data: {
        projectRoot: project,
        schedulePath: schedulePath(project),
        totalEntries: 1,
        added: 1
      }
    });
    expect(envelope.nextActions).toEqual([
      "Added 1 built-in task(s). Use 'peaks cron list' to inspect."
    ]);
    const stored = readSchedule(project).entries;
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      id: 'lease-gc-daily',
      command: 'worktree',
      args: ['list'],
      enabled: true,
      lastRunAt: null
    });
    expect(process.exitCode).toBe(0);
  });

  it('when the built-in entry already exists, should report added 0 and keep the file', () => {
    // given: a schedule already holding lease-gc-daily with a fixed createdAt
    // when: cron init runs again
    // then: added is 0 and the pre-existing entry is untouched
    const project = makeProject();
    writeEntries(project, [entry({ id: 'lease-gc-daily', createdAt: 123 })]);
    const captured = runHandler(handleCronInit, { project, json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.data).toMatchObject({ totalEntries: 1, added: 0 });
    expect(envelope.nextActions).toEqual([
      'Schedule already contains the built-in tasks; no change made.'
    ]);
    expect(readSchedule(project).entries[0]?.createdAt).toBe(123);
  });

  it('when the schedule is malformed, should fail CRON_INIT_FAILED and exit 1', () => {
    // given: a project whose schedule.json is not valid JSON
    // when: cron init runs in JSON mode
    // then: the failure names the malformed file, echoes the project and exits 1
    const project = makeProject();
    writeMalformed(project);
    const captured = runHandler(handleCronInit, { project, json: true });
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'cron.init',
      code: 'CRON_INIT_FAILED',
      data: { projectRoot: project }
    });
    expect(envelope.message).toContain('schedule.json malformed');
    expect(envelope.nextActions).toEqual([
      'Verify the project root is a peaks-loop project (.peaks/ exists).',
      'Check filesystem permissions.'
    ]);
    expect(process.exitCode).toBe(1);
  });

  it('when --project is omitted, should resolve cwd with and without a git marker', async () => {
    // given: a git-marked cwd and a bare cwd
    // when: cron init runs without --project in each
    // then: the marker root and the cwd fallback are both reported as projectRoot
    const marked = makeProject();
    mkdirSync(join(marked, '.git'));
    const markedCaptured = await withCwd(marked, async () =>
      runHandler(handleCronInit, { json: true })
    );
    const markedEnvelope = envelopeOf(markedCaptured);
    expect(String(markedEnvelope.data.projectRoot).toLowerCase()).toBe(
      resolve(marked).toLowerCase()
    );
    expect(readSchedule(marked).entries).toHaveLength(1);

    const bare = makeProject();
    const bareCaptured = await withCwd(bare, async () =>
      runHandler(handleCronInit, { json: true })
    );
    const bareEnvelope = envelopeOf(bareCaptured);
    expect(String(bareEnvelope.data.projectRoot).toLowerCase()).toBe(resolve(bare).toLowerCase());
  });
});

describe('(behavior) cron list annotation', () => {
  it('when entries span due states, should annotate due and nextDueAt and sort by nextDueAt', () => {
    // given: five entries covering enabled/disabled, null/past lastRunAt and fresh intervals
    // when: cron list runs in JSON mode under a fixed clock
    // then: each entry gets the right due/nextDueAt, the list is sorted and due count is 2
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    const project = makeProject();
    writeEntries(project, [
      entry({ id: 'enabled-null', lastRunAt: null, intervalMs: 5_000 }),
      entry({ id: 'enabled-due-past', lastRunAt: NOW - 20_000, intervalMs: 10_000 }),
      entry({ id: 'enabled-fresh', lastRunAt: NOW - 1_000, intervalMs: 10_000 }),
      entry({ id: 'disabled-null', enabled: false, lastRunAt: null, intervalMs: 1_000 }),
      entry({ id: 'disabled-past', enabled: false, lastRunAt: NOW - 99_999, intervalMs: 1_000 })
    ]);
    const captured = runHandler(handleCronList, { project, json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('cron.list');
    expect(envelope.data.schedulePath).toBe(schedulePath(project));
    const annotated = envelope.data.entries as AnnotatedEntry[];
    expect(annotated).toHaveLength(5);
    const byId = new Map(annotated.map((item) => [item.id, item]));
    expect(byId.get('enabled-null')).toMatchObject({ due: true, nextDueAt: NOW });
    expect(byId.get('enabled-due-past')).toMatchObject({
      due: true,
      nextDueAt: NOW - 10_000
    });
    expect(byId.get('enabled-fresh')).toMatchObject({
      due: false,
      nextDueAt: NOW + 9_000
    });
    expect(byId.get('disabled-null')).toMatchObject({ due: false, nextDueAt: NOW });
    expect(byId.get('disabled-past')).toMatchObject({
      due: false,
      nextDueAt: NOW - 98_999
    });
    const nextDue = annotated.map((item) => item.nextDueAt);
    expect(nextDue).toEqual([...nextDue].sort((a, b) => a - b));
    expect(envelope.nextActions).toEqual(['5 task(s); 2 due now.']);
    expect(process.exitCode).toBe(0);
  });

  it('when the schedule file is missing, should list zero entries and zero due', () => {
    // given: a temp project with no schedule file
    // when: cron list runs in JSON mode
    // then: the envelope succeeds with an empty list and a zero-task next action
    const project = makeProject();
    const captured = runHandler(handleCronList, { project, json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({ projectRoot: project, entries: [] });
    expect(envelope.nextActions).toEqual(['0 task(s); 0 due now.']);
  });

  it('when the schedule is malformed, should fail CRON_LIST_FAILED and exit 1', () => {
    // given: a project whose schedule.json is not valid JSON
    // when: cron list runs in JSON mode
    // then: the failure carries CRON_LIST_FAILED and the cron init hint
    const project = makeProject();
    writeMalformed(project);
    const captured = runHandler(handleCronList, { project, json: true });
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'cron.list',
      code: 'CRON_LIST_FAILED',
      data: { projectRoot: project }
    });
    expect(envelope.message).toContain('schedule.json malformed');
    expect(envelope.nextActions).toEqual([
      "If schedule.json is missing, run 'peaks cron init' first."
    ]);
    expect(process.exitCode).toBe(1);
  });

  it('when --project is omitted, should resolve cwd with and without a git marker', async () => {
    // given: a git-marked cwd holding one entry and a bare cwd with no schedule
    // when: cron list runs without --project in each
    // then: both report their resolved projectRoot and succeed
    const marked = makeProject();
    mkdirSync(join(marked, '.git'));
    writeEntries(marked, [entry({ id: 'cwd-task' })]);
    const markedCaptured = await withCwd(marked, async () =>
      runHandler(handleCronList, { json: true })
    );
    expect(String(envelopeOf(markedCaptured).data.projectRoot).toLowerCase()).toBe(
      resolve(marked).toLowerCase()
    );

    const bare = makeProject();
    const bareCaptured = await withCwd(bare, async () =>
      runHandler(handleCronList, { json: true })
    );
    expect(String(envelopeOf(bareCaptured).data.projectRoot).toLowerCase()).toBe(
      resolve(bare).toLowerCase()
    );
  });
});

describe('(behavior) cron run execution and outcomes', () => {
  it('when no tasks are due, should report ran 0 without invoking runTask', () => {
    // given: a schedule whose only entry is disabled
    // when: cron run runs in JSON mode without --id
    // then: nothing runs and the no-due next action is returned
    const project = makeProject();
    writeEntries(project, [entry({ id: 'disabled', enabled: false })]);
    const captured = runHandler(handleCronRun, { project, json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('cron.run');
    expect(envelope.data).toMatchObject({ projectRoot: project, ran: 0, records: [] });
    expect(envelope.nextActions).toEqual(['No due tasks; nothing to run.']);
    expect(runTaskSpy).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
  });

  it('when --id names a missing task, should report ran 0 without invoking runTask', () => {
    // given: a schedule with one due entry and a different requested id
    // when: cron run runs with --id missing
    // then: the filter finds nothing and the no-due next action is returned
    const project = makeProject();
    writeEntries(project, [entry({ id: 'present' })]);
    const captured = runHandler(handleCronRun, { project, id: 'missing', json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.data).toMatchObject({ ran: 0, records: [] });
    expect(envelope.nextActions).toEqual(['No due tasks; nothing to run.']);
    expect(runTaskSpy).not.toHaveBeenCalled();
  });

  it('when due tasks succeed, should run each, persist lastRunAt and report the count', () => {
    // given: two due tasks and a runTask returning clean records with finishedAt preset
    // when: cron run runs in JSON mode without --id
    // then: both run, each schedule entry is stamped and the outcome reports two successes
    const project = makeProject();
    writeEntries(project, [entry({ id: 't1' }), entry({ id: 't2' })]);
    const finishedAt = 5_000;
    runTaskSpy.mockImplementation((_root, task) => runRecord(task.id, { finishedAt, exitCode: 0 }));
    const captured = runHandler(handleCronRun, { project, json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({ projectRoot: project, ran: 2 });
    expect((envelope.data.records as RunRecord[]).length).toBe(2);
    expect(envelope.warnings).toEqual([]);
    expect(envelope.nextActions).toEqual(['Ran 2 task(s); 2 succeeded.']);
    expect(runTaskSpy).toHaveBeenCalledTimes(2);
    expect(runTaskSpy.mock.calls[0]?.[0]).toBe(project);
    const stored = readSchedule(project).entries;
    expect(stored.find((item) => item.id === 't1')?.lastRunAt).toBe(finishedAt);
    expect(stored.find((item) => item.id === 't2')?.lastRunAt).toBe(finishedAt);
    expect(process.exitCode).toBe(0);
  });

  it('when --id names a due task, should run only that task and stamp only it', () => {
    // given: two due tasks and a requested id of t2
    // when: cron run runs with --id t2
    // then: runTask sees only t2 and t1 keeps its null lastRunAt
    const project = makeProject();
    writeEntries(project, [entry({ id: 't1' }), entry({ id: 't2' })]);
    const finishedAt = 7_000;
    runTaskSpy.mockImplementation((_root, task) => runRecord(task.id, { finishedAt }));
    const captured = runHandler(handleCronRun, { project, id: 't2', json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.data).toMatchObject({ ran: 1 });
    expect(envelope.nextActions).toEqual(['Ran 1 task(s); 1 succeeded.']);
    expect(runTaskSpy).toHaveBeenCalledTimes(1);
    expect(runTaskSpy.mock.calls[0]?.[1]?.id).toBe('t2');
    const stored = readSchedule(project).entries;
    expect(stored.find((item) => item.id === 't2')?.lastRunAt).toBe(finishedAt);
    expect(stored.find((item) => item.id === 't1')?.lastRunAt).toBeNull();
    expect(process.exitCode).toBe(0);
  });

  it('when a task fails with long stderr, should truncate the warning and exit 1', () => {
    // given: two due tasks where bad exits 2 with 250 chars of stderr
    // when: cron run runs in JSON mode
    // then: the warning carries the first 200 stderr chars, counts 1 success and exits 1
    const project = makeProject();
    writeEntries(project, [entry({ id: 'ok' }), entry({ id: 'bad' })]);
    const longStderr = 'e'.repeat(250);
    runTaskSpy.mockImplementation((_root, task) =>
      runRecord(task.id, {
        exitCode: task.id === 'bad' ? 2 : 0,
        stderr: task.id === 'bad' ? longStderr : ''
      })
    );
    const captured = runHandler(handleCronRun, { project, json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({ ran: 2 });
    expect(envelope.warnings).toEqual([`Task bad failed (exit=2): ${'e'.repeat(200)}`]);
    expect(envelope.nextActions).toEqual(['Ran 2 task(s); 1 succeeded.']);
    expect(process.exitCode).toBe(1);
  });

  it('when the schedule is malformed, should fail CRON_RUN_FAILED and exit 1', () => {
    // given: a project whose schedule.json is not valid JSON
    // when: cron run runs in JSON mode
    // then: the failure carries CRON_RUN_FAILED and the cron init hint and runs nothing
    const project = makeProject();
    writeMalformed(project);
    const captured = runHandler(handleCronRun, { project, json: true });
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'cron.run',
      code: 'CRON_RUN_FAILED',
      data: { projectRoot: project }
    });
    expect(envelope.message).toContain('schedule.json malformed');
    expect(envelope.nextActions).toEqual([
      "If schedule.json is missing, run 'peaks cron init' first."
    ]);
    expect(runTaskSpy).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it('when --project is omitted, should resolve cwd with and without a git marker', async () => {
    // given: a git-marked cwd with one due task and a bare cwd with no schedule
    // when: cron run runs without --project in each
    // then: the first runs one task under the marker root and the second runs zero
    const marked = makeProject();
    mkdirSync(join(marked, '.git'));
    writeEntries(marked, [entry({ id: 'cwd-task' })]);
    runTaskSpy.mockImplementation((_root, task) => runRecord(task.id));
    const markedCaptured = await withCwd(marked, async () =>
      runHandler(handleCronRun, { json: true })
    );
    const markedEnvelope = envelopeOf(markedCaptured);
    expect(String(markedEnvelope.data.projectRoot).toLowerCase()).toBe(
      resolve(marked).toLowerCase()
    );
    expect(markedEnvelope.data.ran).toBe(1);

    const bare = makeProject();
    const bareCaptured = await withCwd(bare, async () => runHandler(handleCronRun, { json: true }));
    const bareEnvelope = envelopeOf(bareCaptured);
    expect(String(bareEnvelope.data.projectRoot).toLowerCase()).toBe(resolve(bare).toLowerCase());
    expect(bareEnvelope.data.ran).toBe(0);
  });
});
