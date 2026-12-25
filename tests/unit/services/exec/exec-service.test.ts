// tests/unit/services/exec/exec-service.test.ts
//
// `peaks exec` service orchestration: dry-run plan writing, forced Node runs,
// Go-first selection and Node fallback, missing-Go refusal, session paths,
// error codes and report persistence.
// Dimensions covered: behavior, integration, render, a11y.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { HARD_CAP } from '../../../../src/services/dispatch/dispatch-waves.js';
import { resolveGoRunner } from '../../../../src/services/exec/exec-go-runner.js';
import { chooseDefaultJobs, executeExecRun } from '../../../../src/services/exec/exec-service.js';
import { ExecInputError, ExecRunnerError } from '../../../../src/services/exec/exec-types.js';

declareDimensions('tests/unit/services/exec/exec-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
const cleanEnv: NodeJS.ProcessEnv = { ...process.env, PEAKS_EXEC_BIN: '' };
const HAS_GO = spawnSync('go', ['version'], { windowsHide: true, encoding: 'utf8' }).status === 0;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-exec-service-'));
  roots.push(root);
  return root;
}

function writeManifest(root: string, value: unknown, name = 'manifest.json'): string {
  const file = join(root, name);
  writeFileSync(file, JSON.stringify(value), 'utf8');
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

describe('(behavior) dry-run, runner selection and refusal codes', () => {
  it('when dry-run is requested, should write plan.json and leave summary absent', async () => {
    // given: a valid manifest and dryRun=true
    // when: the service prepares the run
    // then: runner/report stay null, plan.json exists and summary.json does not
    const root = makeRoot();
    const manifest = writeManifest(root, {
      schemaVersion: 1,
      jobs: 2,
      tasks: [{ id: 'plan-only', argv: ['nonexistent-tool-xyz'], timeoutMs: 2000 }]
    });
    const result = await executeExecRun({
      projectRoot: root,
      manifestPath: manifest,
      runner: 'auto',
      dryRun: true,
      runId: 'run-dry',
      sessionId: 'test-session'
    });
    expect(result.dryRun).toBe(true);
    expect(result.runner).toBeNull();
    expect(result.report).toBeNull();
    expect(result.summaryPath).toBeNull();
    expect(existsSync(result.planPath)).toBe(true);
    expect(existsSync(join(result.outDir, 'summary.json'))).toBe(false);
    const plan = JSON.parse(readFileSync(result.planPath, 'utf8')) as Record<string, unknown>;
    expect(plan).toMatchObject({ schemaVersion: 1, runId: 'run-dry', jobs: 2 });
  });

  it('when runner=node is forced and a task fails, should return the failed report and persist summary', async () => {
    // given: a one-task manifest whose process exits 2
    // when: the service runs with the Node runner forced
    // then: the report is returned with fail status, exit code 2 and a summary file
    const root = makeRoot();
    const manifest = writeManifest(root, {
      schemaVersion: 1,
      tasks: [{ id: 'fail', argv: [process.execPath, '-e', 'process.exit(2)'], timeoutMs: 5000 }]
    });
    const result = await executeExecRun({
      projectRoot: root,
      manifestPath: manifest,
      runner: 'node',
      env: cleanEnv,
      sessionId: 'test-session'
    });
    expect(result.runnerPreference).toBe('node');
    expect(result.runner).toBe('node');
    expect(result.fallbackReason).toBeNull();
    expect(result.report?.status).toBe('fail');
    expect(result.report?.tasks[0]?.status).toBe('fail');
    expect(result.report?.tasks[0]?.exitCode).toBe(2);
    expect(existsSync(result.summaryPath ?? '')).toBe(true);
  }, 20000);

  it('when auto cannot find Go, should fall back to Node with a recorded reason', async () => {
    // given: a fresh project with an unusable Go command and no cached binary
    // when: the service runs in auto mode
    // then: the report runner is node and fallbackReason explains the Go failure
    const root = makeRoot();
    const manifest = writeManifest(root, {
      schemaVersion: 1,
      tasks: [
        { id: 'ok', argv: [process.execPath, '-e', 'console.log("fallback")'], timeoutMs: 5000 }
      ]
    });
    const result = await executeExecRun({
      projectRoot: root,
      manifestPath: manifest,
      runner: 'auto',
      env: cleanEnv,
      goCommand: 'missing-go-toolchain-xyz',
      sessionId: 'test-session'
    });
    expect(result.runnerPreference).toBe('auto');
    expect(result.runner).toBe('node');
    expect(result.fallbackReason).toContain('Go toolchain unavailable');
    expect(result.report?.status).toBe('pass');
  }, 20000);

  it('when runner=go is forced without a usable Go toolchain, should refuse instead of falling back', async () => {
    // given: a fresh project and an unusable Go command with runner forced to go
    // when: the service runs
    // then: it throws EXEC_GO_UNAVAILABLE and does not fall back to Node
    const root = makeRoot();
    const manifest = writeManifest(root, {
      schemaVersion: 1,
      tasks: [{ id: 'ok', argv: [process.execPath, '-e', '1'], timeoutMs: 5000 }]
    });
    let caught: unknown;
    try {
      await executeExecRun({
        projectRoot: root,
        manifestPath: manifest,
        runner: 'go',
        env: cleanEnv,
        goCommand: 'missing-go-toolchain-xyz',
        sessionId: 'test-session'
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ExecRunnerError);
    expect((caught as ExecRunnerError).code).toBe('EXEC_GO_UNAVAILABLE');
  });

  it('when inputs are invalid, should throw coded ExecInputError values', async () => {
    // given: a valid root with a missing manifest, an invalid runId and jobs=0
    // when: each service call is attempted
    // then: each throws ExecInputError with the specific code
    const root = makeRoot();
    const manifest = writeManifest(root, {
      schemaVersion: 1,
      tasks: [{ id: 'ok', argv: [process.execPath, '-e', '1'], timeoutMs: 5000 }]
    });
    const missing = await executeExecRun({ projectRoot: root, manifestPath: 'nope.json' }).catch(
      (error: unknown) => error
    );
    expect(missing).toBeInstanceOf(ExecInputError);
    expect((missing as ExecInputError).code).toBe('EXEC_MANIFEST_NOT_FOUND');
    const badId = await executeExecRun({
      projectRoot: root,
      manifestPath: manifest,
      dryRun: true,
      runId: '../escape'
    }).catch((error: unknown) => error);
    expect(badId).toBeInstanceOf(ExecInputError);
    expect((badId as ExecInputError).code).toBe('EXEC_RUN_ID_INVALID');
    const badJobs = await executeExecRun({
      projectRoot: root,
      manifestPath: manifest,
      dryRun: true,
      jobs: 0
    }).catch((error: unknown) => error);
    expect(badJobs).toBeInstanceOf(ExecInputError);
    expect((badJobs as ExecInputError).code).toBe('EXEC_MANIFEST_INVALID');
    const fromCwd = await executeExecRun({
      projectRoot: root,
      manifestPath: 'package.json',
      dryRun: true
    }).catch((error: unknown) => error);
    expect(fromCwd).toBeInstanceOf(ExecInputError);
    expect((fromCwd as ExecInputError).code).toBe('EXEC_MANIFEST_INVALID');
    expect(String((fromCwd as Error).message)).toContain('schemaVersion');
  });
});

describe('(behavior) adaptive default jobs from host memory', () => {
  it('when memory is healthy, should use the CPU-aware cap up to HARD_CAP', () => {
    // given: healthy snapshots with 4 cores and 16 cores
    // when: chooseDefaultJobs runs
    // then: the CPU count caps the default and HARD_CAP bounds it
    const fourCore = chooseDefaultJobs({ freeMemMb: 32768, totalMemMb: 65536, cpuCount: 4 });
    const manyCore = chooseDefaultJobs({ freeMemMb: 32768, totalMemMb: 65536, cpuCount: 16 });
    expect(fourCore).toBe(4);
    expect(manyCore).toBe(HARD_CAP);
  });

  it('when memory is tight, should lower jobs below the CPU-aware cap', () => {
    // given: a 16-core host with 5 GB free and then 1 GB free
    // when: chooseDefaultJobs runs on each snapshot
    // then: the memory headroom lowers the job count, down to 1 under reserve
    const tight = chooseDefaultJobs({ freeMemMb: 5120, totalMemMb: 16384, cpuCount: 16 });
    const critical = chooseDefaultJobs({ freeMemMb: 1024, totalMemMb: 16384, cpuCount: 16 });
    expect(tight).toBe(3);
    expect(critical).toBe(1);
  });

  it('when manifest or CLI jobs are given, should override the adaptive default', async () => {
    // given: a tight host snapshot and manifests with and without explicit jobs
    // when: dry-run resolves the plan with a manifest jobs value and an option jobs value
    // then: the explicit jobs win over the adaptive default of 3
    const root = makeRoot();
    const tightSnapshot = { freeMemMb: 5120, totalMemMb: 16384, cpuCount: 16 };
    const withJobs = writeManifest(
      root,
      {
        schemaVersion: 1,
        jobs: 5,
        tasks: [{ id: 'x', argv: ['nonexistent-tool-xyz'], timeoutMs: 1000 }]
      },
      'with-jobs.json'
    );
    const withoutJobs = writeManifest(
      root,
      {
        schemaVersion: 1,
        tasks: [{ id: 'x', argv: ['nonexistent-tool-xyz'], timeoutMs: 1000 }]
      },
      'without-jobs.json'
    );
    const fromManifest = await executeExecRun({
      projectRoot: root,
      manifestPath: withJobs,
      dryRun: true,
      runId: 'manifest-jobs',
      sessionId: 'test-session',
      systemSnapshot: tightSnapshot
    });
    const fromOption = await executeExecRun({
      projectRoot: root,
      manifestPath: withoutJobs,
      dryRun: true,
      jobs: 6,
      runId: 'option-jobs',
      sessionId: 'test-session',
      systemSnapshot: tightSnapshot
    });
    expect(fromManifest.plan.jobs).toBe(5);
    expect(fromOption.plan.jobs).toBe(6);
  });

  it('when no jobs are declared, should write a concrete integer jobs value into the plan', async () => {
    // given: a manifest without jobs and a tight host snapshot
    // when: the service runs dry-run and a forced Node run
    // then: plan.json and the Node report carry the adaptive integer within 1..HARD_CAP
    const root = makeRoot();
    const manifest = writeManifest(root, {
      schemaVersion: 1,
      tasks: [{ id: 'x', argv: [process.execPath, '-e', '1'], timeoutMs: 5000 }]
    });
    const tightSnapshot = { freeMemMb: 5120, totalMemMb: 16384, cpuCount: 16 };
    const dry = await executeExecRun({
      projectRoot: root,
      manifestPath: manifest,
      dryRun: true,
      runId: 'adaptive-dry',
      sessionId: 'test-session',
      systemSnapshot: tightSnapshot
    });
    const plan = JSON.parse(readFileSync(dry.planPath, 'utf8')) as Record<string, unknown>;
    expect(plan).toMatchObject({ schemaVersion: 1, jobs: 3 });
    expect(Number.isInteger(dry.plan.jobs)).toBe(true);
    expect(dry.plan.jobs).toBeGreaterThanOrEqual(1);
    expect(dry.plan.jobs).toBeLessThanOrEqual(HARD_CAP);
    const run = await executeExecRun({
      projectRoot: root,
      manifestPath: manifest,
      runner: 'node',
      env: cleanEnv,
      runId: 'adaptive-node',
      sessionId: 'test-session',
      systemSnapshot: tightSnapshot
    });
    expect(run.plan.jobs).toBe(3);
    expect(run.report?.jobs).toBe(3);
  }, 20000);
});

describe('(integration) Go resolver and Go-first execution', () => {
  it('when PEAKS_EXEC_BIN is set, should resolve that binary without invoking Go', async () => {
    // given: an existing fake binary path and PEAKS_EXEC_BIN pointing at it
    // when: resolveGoRunner runs
    // then: it returns the env binary as source=env
    const root = makeRoot();
    const fake = join(root, 'fake-exec');
    writeFileSync(fake, 'binary-placeholder', 'utf8');
    const resolved = await resolveGoRunner({
      sessionDir: join(root, 'session'),
      env: { ...process.env, PEAKS_EXEC_BIN: fake, PEAKS_EXEC_GO_BIN: 'missing-go' }
    });
    expect(resolved).toEqual({ ok: true, binaryPath: fake, source: 'env' });
    const missing = await resolveGoRunner({
      sessionDir: join(root, 'session'),
      env: { ...process.env, PEAKS_EXEC_BIN: join(root, 'missing-bin') }
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.reason).toContain('PEAKS_EXEC_BIN');
  });

  it.skipIf(!HAS_GO)(
    'when Go is available, should prefer the Go runner for concurrency and tree cleanup',
    async () => {
      // given: four tasks (two concurrent markers, a timeout tree, a normal-exit orphan)
      // when: the service runs in auto mode with a real Go toolchain
      // then: runner=go, markers overlap, and both grandchildren are dead
      const root = makeRoot();
      const aStart = join(root, 'ga.start');
      const aEnd = join(root, 'ga.end');
      const bStart = join(root, 'gb.start');
      const bEnd = join(root, 'gb.end');
      const treeScript = join(root, 'tree.cjs');
      const orphanScript = join(root, 'orphan.cjs');
      writeFileSync(treeScript, SPAWN_TREE, 'utf8');
      writeFileSync(orphanScript, SPAWN_ORPHAN, 'utf8');
      const treePid = join(root, 'tree.pid');
      const orphanPid = join(root, 'orphan.pid');
      const marker = (start: string, end: string): string =>
        `require('node:fs').writeFileSync(${JSON.stringify(start)}, String(Date.now()));` +
        `setTimeout(() => require('node:fs').writeFileSync(${JSON.stringify(end)}, String(Date.now())), 250);`;
      const manifest = writeManifest(root, {
        schemaVersion: 1,
        jobs: 2,
        tasks: [
          { id: 'ga', argv: [process.execPath, '-e', marker(aStart, aEnd)], timeoutMs: 10000 },
          { id: 'gb', argv: [process.execPath, '-e', marker(bStart, bEnd)], timeoutMs: 10000 },
          { id: 'tree', argv: [process.execPath, treeScript, treePid], timeoutMs: 1000 },
          { id: 'orphan', argv: [process.execPath, orphanScript, orphanPid], timeoutMs: 5000 }
        ]
      });
      const result = await executeExecRun({
        projectRoot: root,
        manifestPath: manifest,
        runner: 'auto',
        env: cleanEnv,
        goCommand: 'go',
        sessionId: 'test-session'
      });
      expect(result.runner).toBe('go');
      expect(result.fallbackReason).toBeNull();
      expect(result.plan.jobs).toBe(2);
      expect(result.report?.jobs).toBe(2);
      expect(result.report?.status).toBe('fail');
      expect(result.report?.summary).toMatchObject({ total: 4, passed: 3, timedOut: 1 });
      const starts = [Number(readFileSync(aStart, 'utf8')), Number(readFileSync(bStart, 'utf8'))];
      const ends = [Number(readFileSync(aEnd, 'utf8')), Number(readFileSync(bEnd, 'utf8'))];
      expect(Math.max(...starts)).toBeLessThan(Math.min(...ends));
      expect(await waitDead(Number(readFileSync(treePid, 'utf8')))).toBe(true);
      expect(await waitDead(Number(readFileSync(orphanPid, 'utf8')))).toBe(true);
    },
    // Cold `go build` on CI workers can exceed 40s under parallel load.
    180000
  );
});

describe('(render) run result and persisted plan shape', () => {
  it('when a dry-run returns, should expose runner metadata, outDir and planPath fields', async () => {
    // given: a valid manifest and dry-run request with a fixed runId
    // when: the service returns
    // then: the result has the expected render fields and plan tasks
    const root = makeRoot();
    const manifest = writeManifest(root, {
      schemaVersion: 1,
      tasks: [{ id: 'render', argv: ['nonexistent-tool-xyz'], timeoutMs: 1500 }]
    });
    const result = await executeExecRun({
      projectRoot: root,
      manifestPath: manifest,
      dryRun: true,
      runId: 'render-1',
      sessionId: 'test-session'
    });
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
    expect(result.outDir).toContain('test-session');
    expect(result.outDir).toContain('render-1');
    expect(result.plan.tasks[0]?.id).toBe('render');
    expect(result.plan.tasks[0]?.timeoutMs).toBe(1500);
  });
});

describe('(a11y) readable refusals', () => {
  it('when the manifest or Go toolchain is missing, should explain what failed in plain words', async () => {
    // given: a missing manifest path and a forced-Go run with a missing Go command
    // when: both service calls fail
    // then: each error message names the missing resource or toolchain
    const root = makeRoot();
    const missingManifest = await executeExecRun({
      projectRoot: root,
      manifestPath: 'missing-manifest.json'
    }).catch((error: unknown) => error);
    expect(String((missingManifest as Error).message)).toContain('missing-manifest.json');
    const manifest = writeManifest(root, {
      schemaVersion: 1,
      tasks: [{ id: 'x', argv: [process.execPath, '-e', '1'], timeoutMs: 5000 }]
    });
    const noGo = await executeExecRun({
      projectRoot: root,
      manifestPath: manifest,
      runner: 'go',
      env: cleanEnv,
      goCommand: 'missing-go-toolchain-xyz',
      sessionId: 'test-session'
    }).catch((error: unknown) => error);
    expect((noGo as Error).message).toContain('Go toolchain unavailable');
  });
});
