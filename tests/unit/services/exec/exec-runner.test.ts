// tests/unit/services/exec/exec-runner.test.ts
//
// Node fallback runner and exec service end-to-end behavior: real concurrency,
// serialGroup exclusion, per-task timeout and process-tree reaping (including
// grandchildren), normal-exit orphan sweep, cancellation, logs, env/cwd, and
// failure/error status roll-up.
// Dimensions covered: behavior, integration, render, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { executeExecRun } from '../../../../src/services/exec/exec-service.js';
import type { ExecTaskResult } from '../../../../src/services/exec/exec-types.js';

declareDimensions('tests/unit/services/exec/exec-runner.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-exec-runner-'));
  roots.push(root);
  return root;
}

function writeManifest(root: string, value: unknown): string {
  const file = join(root, `manifest-${String(Date.now())}-${String(Math.random()).slice(2)}.json`);
  writeFileSync(file, JSON.stringify(value), 'utf8');
  return file;
}

function writeScript(root: string, name: string, content: string): string {
  const file = join(root, name);
  writeFileSync(file, content, 'utf8');
  return file;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function waitDead(pid: number, timeoutMs = 6000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!processAlive(pid)) return true;
    await sleep(50);
  }
  return !processAlive(pid);
}

function markerScript(start: string, end: string, ms: number): string {
  return [
    `require('node:fs').writeFileSync(${JSON.stringify(start)}, String(Date.now()));`,
    `setTimeout(() => require('node:fs').writeFileSync(${JSON.stringify(end)}, String(Date.now())), ${String(ms)});`
  ].join('');
}

function markerTask(id: string, start: string, end: string, ms: number): object {
  return {
    id,
    argv: [process.execPath, '-e', markerScript(start, end, ms)],
    timeoutMs: 10000
  };
}

async function runNode(
  root: string,
  manifest: unknown
): Promise<Awaited<ReturnType<typeof executeExecRun>>> {
  return executeExecRun({
    projectRoot: root,
    manifestPath: writeManifest(root, manifest),
    runner: 'node',
    sessionId: 'test-session'
  });
}

const SPAWN_TREE = `
const { spawn } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
writeFileSync(process.argv[2], String(child.pid));
setInterval(() => {}, 1000);
`;

const SPAWN_ORPHAN = `
const { spawn } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
writeFileSync(process.argv[2], String(child.pid));
process.exit(0);
`;

function removeRoot(root: string): void {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

afterEach(() => {
  while (roots.length > 0) removeRoot(roots.pop() as string);
});

describe('(behavior) status roll-up, env, cwd and cancellation', () => {
  it('when tasks pass, fail and cannot start, should roll each status into the report and summary', async () => {
    // given: a nested cwd with an env override, a failing exit code, and a missing executable
    // when: the Node runner executes all three tasks
    // then: summary counts, exit codes, error text and captured logs match each outcome
    const root = makeRoot();
    mkdirSync(join(root, 'nested'), { recursive: true });
    const manifest = {
      schemaVersion: 1,
      jobs: 3,
      tasks: [
        {
          id: 'ok',
          cwd: 'nested',
          argv: [
            process.execPath,
            '-e',
            'console.log(process.cwd()); console.error(process.env.PEAKS_EXEC_TEST_ENV)'
          ],
          env: { PEAKS_EXEC_TEST_ENV: 'from-manifest' },
          timeoutMs: 5000
        },
        { id: 'bad', argv: [process.execPath, '-e', 'process.exit(3)'], timeoutMs: 5000 },
        { id: 'missing', argv: ['definitely-missing-executable-peaks-exec'], timeoutMs: 5000 }
      ]
    };
    const result = await runNode(root, manifest);
    const report = result.report;
    expect(report).not.toBeNull();
    expect(report?.status).toBe('fail');
    expect(report?.runner).toBe('node');
    expect(report?.summary).toEqual({
      total: 3,
      passed: 1,
      failed: 1,
      timedOut: 0,
      errored: 1,
      cancelled: 0
    });
    const byId = new Map((report?.tasks ?? []).map((task) => [task.id, task]));
    const ok = byId.get('ok') as ExecTaskResult;
    expect(ok.status).toBe('pass');
    expect(ok.exitCode).toBe(0);
    expect(readFileSync(ok.stdoutPath, 'utf8').trim()).toContain('nested');
    expect(readFileSync(ok.stderrPath, 'utf8')).toContain('from-manifest');
    expect(byId.get('bad')?.exitCode).toBe(3);
    expect(byId.get('bad')?.status).toBe('fail');
    expect(byId.get('missing')?.status).toBe('error');
    expect(String(byId.get('missing')?.error)).toContain(
      'definitely-missing-executable-peaks-exec'
    );
    expect(existsSync(result.summaryPath ?? '')).toBe(true);
  }, 20000);

  it('when the abort signal is already aborted, should cancel every task without spawning', async () => {
    // given: an aborted AbortController and a two-task manifest
    // when: the Node runner starts
    // then: both tasks are cancelled and no log files are created
    const root = makeRoot();
    const controller = new AbortController();
    controller.abort();
    const file = writeManifest(root, {
      schemaVersion: 1,
      jobs: 2,
      tasks: [
        { id: 'a', argv: [process.execPath, '-e', 'setTimeout(() => {}, 500)'], timeoutMs: 5000 },
        { id: 'b', argv: [process.execPath, '-e', 'setTimeout(() => {}, 500)'], timeoutMs: 5000 }
      ]
    });
    const result = await executeExecRun({
      projectRoot: root,
      manifestPath: file,
      runner: 'node',
      sessionId: 'test-session',
      signal: controller.signal
    });
    expect(result.report?.summary).toEqual({
      total: 2,
      passed: 0,
      failed: 0,
      timedOut: 0,
      errored: 0,
      cancelled: 2
    });
    for (const task of result.report?.tasks ?? []) {
      expect(task.status).toBe('cancelled');
      expect(existsSync(task.stdoutPath)).toBe(false);
    }
  });
});

describe('(integration) real concurrency, serialGroup, timeout and orphan reaping', () => {
  it('when jobs is 2, should run two independent tasks with overlapping wall windows', async () => {
    // given: two 600ms marker tasks under a jobs=2 manifest
    // when: the Node runner executes them
    // then: both pass and their recorded start/end intervals overlap
    const root = makeRoot();
    const aStart = join(root, 'a.start');
    const aEnd = join(root, 'a.end');
    const bStart = join(root, 'b.start');
    const bEnd = join(root, 'b.end');
    const result = await runNode(root, {
      schemaVersion: 1,
      jobs: 2,
      tasks: [markerTask('a', aStart, aEnd, 600), markerTask('b', bStart, bEnd, 600)]
    });
    expect(result.report?.summary.passed).toBe(2);
    const starts = [Number(readFileSync(aStart, 'utf8')), Number(readFileSync(bStart, 'utf8'))];
    const ends = [Number(readFileSync(aEnd, 'utf8')), Number(readFileSync(bEnd, 'utf8'))];
    expect(Math.max(...starts)).toBeLessThan(Math.min(...ends));
  }, 20000);

  it('when two tasks share a serialGroup, should not overlap even with free job slots', async () => {
    // given: two 250ms marker tasks in the same serialGroup under jobs=2
    // when: the Node runner executes them
    // then: both pass and one interval ends before the other starts
    const root = makeRoot();
    const aStart = join(root, 's1.start');
    const aEnd = join(root, 's1.end');
    const bStart = join(root, 's2.start');
    const bEnd = join(root, 's2.end');
    const result = await runNode(root, {
      schemaVersion: 1,
      jobs: 2,
      tasks: [
        { ...markerTask('s1', aStart, aEnd, 250), serialGroup: 'shared' },
        { ...markerTask('s2', bStart, bEnd, 250), serialGroup: 'shared' }
      ]
    });
    expect(result.report?.summary.passed).toBe(2);
    const firstStart = Number(readFileSync(aStart, 'utf8'));
    const firstEnd = Number(readFileSync(aEnd, 'utf8'));
    const secondStart = Number(readFileSync(bStart, 'utf8'));
    const secondEnd = Number(readFileSync(bEnd, 'utf8'));
    expect(firstEnd <= secondStart || secondEnd <= firstStart).toBe(true);
  }, 20000);

  it('when a task times out with a grandchild running, should kill the whole process tree', async () => {
    // given: a script that spawns a long-lived grandchild and records its pid
    // when: the task is run with a short timeout
    // then: the task reports timeout and the grandchild is no longer alive
    const root = makeRoot();
    const script = writeScript(root, 'spawn-tree.cjs', SPAWN_TREE);
    const pidFile = join(root, 'tree.child.pid');
    const result = await runNode(root, {
      schemaVersion: 1,
      jobs: 1,
      tasks: [{ id: 'tree', argv: [process.execPath, script, pidFile], timeoutMs: 1200 }]
    });
    expect(result.report?.summary.timedOut).toBe(1);
    expect(result.report?.tasks[0]?.status).toBe('timeout');
    const pid = Number(readFileSync(pidFile, 'utf8'));
    expect(await waitDead(pid)).toBe(true);
  }, 20000);

  it('when a parent exits after spawning a grandchild, should reap the orphan on normal exit', async () => {
    // given: a script that spawns a long-lived grandchild, records its pid and exits 0
    // when: the task completes normally
    // then: the task passes and the grandchild has already been cleaned up
    const root = makeRoot();
    const script = writeScript(root, 'spawn-orphan.cjs', SPAWN_ORPHAN);
    const pidFile = join(root, 'orphan.child.pid');
    const result = await runNode(root, {
      schemaVersion: 1,
      jobs: 1,
      tasks: [{ id: 'orphan', argv: [process.execPath, script, pidFile], timeoutMs: 5000 }]
    });
    expect(result.report?.tasks[0]?.status).toBe('pass');
    const pid = Number(readFileSync(pidFile, 'utf8'));
    expect(await waitDead(pid)).toBe(true);
  }, 20000);
});

describe('(render) plan and report artifact shape', () => {
  it('when a run completes, should persist matching plan.json and summary.json files', async () => {
    // given: a two-task manifest with one passing task
    // when: the Node runner completes through the service
    // then: plan.json, summary.json and per-task log files all exist with consistent data
    const root = makeRoot();
    const manifest = {
      schemaVersion: 1,
      jobs: 1,
      tasks: [
        { id: 'one', argv: [process.execPath, '-e', 'console.log("hello-log")'], timeoutMs: 5000 }
      ]
    };
    const result = await runNode(root, manifest);
    expect(result.dryRun).toBe(false);
    expect(result.runner).toBe('node');
    expect(result.outDir.startsWith(root)).toBe(true);
    expect(result.outDir).toContain('test-session');
    const planOnDisk = JSON.parse(readFileSync(result.planPath, 'utf8')) as Record<string, unknown>;
    expect(planOnDisk).toMatchObject({ schemaVersion: 1, jobs: 1 });
    const summaryOnDisk = JSON.parse(readFileSync(result.summaryPath ?? '', 'utf8')) as unknown;
    expect(summaryOnDisk).toEqual(result.report);
    const task = result.report?.tasks[0] as ExecTaskResult;
    expect(Buffer.byteLength('hello-log\n')).toBe(task.stdoutBytes);
    expect(existsSync(task.stdoutPath)).toBe(true);
    expect(existsSync(task.stderrPath)).toBe(true);
    expect(Object.keys(result)).toEqual(
      expect.arrayContaining([
        'runnerPreference',
        'runner',
        'fallbackReason',
        'dryRun',
        'outDir',
        'planPath',
        'summaryPath',
        'plan',
        'report'
      ])
    );
  }, 20000);
});

describe('(a11y) readable error outcomes', () => {
  it('when a command cannot be spawned, should surface the command name and writable logs', async () => {
    // given: a task whose executable does not exist
    // when: the Node runner executes it
    // then: the task is marked error with a readable message and both log paths exist
    const root = makeRoot();
    const result = await runNode(root, {
      schemaVersion: 1,
      jobs: 1,
      tasks: [{ id: 'nope', argv: ['no-such-peaks-exec-binary'], timeoutMs: 5000 }]
    });
    const task = result.report?.tasks[0] as ExecTaskResult;
    expect(task.status).toBe('error');
    expect(String(task.error)).toContain('no-such-peaks-exec-binary');
    expect(existsSync(task.stdoutPath)).toBe(true);
    expect(existsSync(task.stderrPath)).toBe(true);
    expect(result.report?.status).toBe('fail');
  });
});
