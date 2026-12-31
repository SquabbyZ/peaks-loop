// tests/unit/services/exec/exec-daemon.test.ts
//
// Session exec daemon core: weighted semaphore admission, light session
// resolution, daemon reuse, byte-identical rendering, concurrency, observability.
// Security/rejection and exit/fallback paths live in exec-daemon-exit.test.ts.
// Dimensions covered: behavior, integration, render, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { runExecCliAction } from '../../../../src/services/exec/exec-cli-action.js';
import { runViaExecDaemon } from '../../../../src/services/exec/exec-daemon-client.js';
import { createExecDaemonSemaphore } from '../../../../src/services/exec/exec-daemon-semaphore.js';
import { resolveExecDaemonSessionId } from '../../../../src/services/exec/exec-daemon-session.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';
import {
  captureIo,
  cleanupExecDaemonFixtures,
  delay,
  makeProject,
  normalize,
  readEvents,
  runDirs,
  startDaemon,
  writeManifest
} from './_exec-daemon-fixtures.js';

declareDimensions('tests/unit/services/exec/exec-daemon.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

afterEach(async () => {
  await cleanupExecDaemonFixtures();
});

describe('(behavior) weighted semaphore admission', () => {
  it('when a run asks for more slots than free, should queue it until enough release', async () => {
    // given: a capacity-2 semaphore with one run holding both slots
    // when: a second and third run ask for one slot each
    // then: they wait until release and fill freed slots in FIFO order
    const semaphore = createExecDaemonSemaphore(2);
    const releaseFirst = await semaphore.acquire(2);
    let secondDone = false;
    const second = semaphore.acquire(1).then((release) => {
      secondDone = true;
      return release;
    });
    const third = semaphore.acquire(1);
    await delay(20);
    expect(secondDone).toBe(false);
    expect(semaphore.used()).toBe(2);
    expect(semaphore.waiting()).toBe(2);
    releaseFirst();
    const releaseSecond = await second;
    expect(secondDone).toBe(true);
    const releaseThird = await third;
    expect(semaphore.used()).toBe(2);
    releaseSecond();
    releaseThird();
    expect(semaphore.used()).toBe(0);
  });
});

describe('(behavior) light session resolution', () => {
  it('when a project binding exists, should resolve the same session id as the service', () => {
    // given: a project with only the project-level session binding
    // when: the light resolver runs
    // then: it returns that session id
    const project = makeProject();
    expect(resolveExecDaemonSessionId(project.root, {})).toBe(project.sessionId);
  });

  it('when a caller binding is live, should prefer it and fall back when stale', () => {
    // given: a live caller binding and a stale caller binding for two callers
    // when: the light resolver runs for each caller
    // then: live wins and stale falls through to the project binding
    const project = makeProject();
    const callersDir = join(project.root, '.peaks', '_runtime', 'callers');
    mkdirSync(callersDir, { recursive: true });
    const otherSession = 'caller-bound-session';
    writeFileSync(
      join(callersDir, 'caller-live.json'),
      JSON.stringify({
        callerId: 'caller-live',
        peakSessionId: otherSession,
        projectRoot: project.root
      }),
      'utf8'
    );
    mkdirSync(getSessionDir(project.root, otherSession), { recursive: true });
    writeFileSync(
      join(callersDir, 'caller-stale.json'),
      JSON.stringify({
        callerId: 'caller-stale',
        peakSessionId: 'missing-session',
        projectRoot: project.root
      }),
      'utf8'
    );
    expect(resolveExecDaemonSessionId(project.root, { PEAKS_CALLER_ID: 'caller-live' })).toBe(
      otherSession
    );
    expect(resolveExecDaemonSessionId(project.root, { PEAKS_CALLER_ID: 'caller-stale' })).toBe(
      project.sessionId
    );
  });

  it('when no binding exists, should resolve the unbound fallback id', () => {
    // given: a project root without any session binding
    // when: the light resolver runs
    // then: it returns unbound
    const root = mkdtempSync(join(tmpdir(), 'peaks-exec-daemon-empty-'));
    try {
      expect(resolveExecDaemonSessionId(root, {})).toBe('unbound');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('(integration) daemon reuse, rendering parity and observability', () => {
  it('when a second request arrives, should reuse the running daemon pid and metadata', async () => {
    // given: a started daemon and a passing manifest
    // when: two client requests run through it
    // then: both succeed and the metadata keeps the same pid
    const project = makeProject();
    const handle = await startDaemon(project);
    const manifest = writeManifest(project.root, [
      { id: 'ok', argv: [process.execPath, '-e', 'console.log("daemon-ok")'], timeoutMs: 5000 }
    ]);
    const input = {
      projectRoot: project.root,
      sessionId: project.sessionId,
      manifestPath: manifest,
      manifestLabel: manifest,
      projectLabel: project.root,
      runner: 'node' as const,
      json: true
    };
    const first = await runViaExecDaemon(input);
    const second = await runViaExecDaemon(input);
    expect(first.kind).toBe('result');
    expect(second.kind).toBe('result');
    if (first.kind === 'result') expect(first.exitCode).toBe(0);
    const meta = JSON.parse(readFileSync(handle.metaPath, 'utf8')) as Record<string, unknown>;
    expect(meta).toMatchObject({
      pid: handle.pid,
      socketPath: handle.socketPath,
      protocolVersion: 1,
      projectRoot: project.root,
      sessionId: project.sessionId
    });
  }, 20000);

  it('when the daemon renders a pass and a missing manifest, should match the in-process action', async () => {
    // given: the same invocation run through the daemon and through the action
    // when: a passing manifest and a missing manifest are executed
    // then: stdout/stderr/exit match after normalizing per-run identifiers
    const project = makeProject();
    await startDaemon(project);
    const manifest = writeManifest(project.root, [
      { id: 'ok', argv: [process.execPath, '-e', 'console.log("parity")'], timeoutMs: 5000 }
    ]);
    const base = {
      projectRoot: project.root,
      sessionId: project.sessionId,
      projectLabel: project.root,
      runner: 'node' as const,
      json: true
    };
    const daemonPass = await runViaExecDaemon({
      ...base,
      manifestPath: manifest,
      manifestLabel: manifest
    });
    const direct = captureIo();
    const directCode = await runExecCliAction(
      direct.io,
      { manifest, project: project.root, runner: 'node', json: true },
      { sessionId: project.sessionId }
    );
    expect(daemonPass.kind).toBe('result');
    if (daemonPass.kind === 'result') {
      expect(daemonPass.exitCode).toBe(directCode);
      expect(normalize(daemonPass.stdout)).toBe(normalize(direct.out()));
      expect(daemonPass.stderr).toBe(direct.err());
    }
    const missing = join(project.root, 'missing.json');
    const daemonMissing = await runViaExecDaemon({
      ...base,
      manifestPath: missing,
      manifestLabel: 'missing.json'
    });
    const directMissing = captureIo();
    const missingCode = await runExecCliAction(
      directMissing.io,
      { manifest: 'missing.json', project: project.root, runner: 'node', json: true },
      { sessionId: project.sessionId }
    );
    expect(daemonMissing.kind).toBe('result');
    if (daemonMissing.kind === 'result') {
      expect(daemonMissing.exitCode).toBe(missingCode);
      expect(normalize(daemonMissing.stdout)).toBe(normalize(directMissing.out()));
      expect(daemonMissing.stderr).toBe(directMissing.err());
    }
  }, 20000);

  it('when a run completes, should write exactly one exec-run event and summary/plan files', async () => {
    // given: a daemon and a passing manifest
    // when: the run completes
    // then: one exec-run event matches the report and plan/summary exist
    const project = makeProject();
    await startDaemon(project);
    const manifest = writeManifest(project.root, [
      { id: 'obs', argv: [process.execPath, '-e', 'console.log("obs")'], timeoutMs: 5000 }
    ]);
    const outcome = await runViaExecDaemon({
      projectRoot: project.root,
      sessionId: project.sessionId,
      manifestPath: manifest,
      manifestLabel: manifest,
      projectLabel: project.root,
      runner: 'node',
      json: true
    });
    expect(outcome.kind).toBe('result');
    const events = readEvents(project.root, project.sessionId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      category: 'exec-run',
      sessionId: project.sessionId,
      detail: {
        runner: 'node',
        runnerPreference: 'node',
        fallbackReason: null,
        total: 1,
        passed: 1,
        failed: 0,
        timedOut: 0,
        errored: 0,
        cancelled: 0
      }
    });
    const dirs = runDirs(project.sessionDir);
    expect(dirs).toHaveLength(1);
    expect(existsSync(join(project.sessionDir, 'exec', dirs[0] as string, 'plan.json'))).toBe(true);
    expect(existsSync(join(project.sessionDir, 'exec', dirs[0] as string, 'summary.json'))).toBe(
      true
    );
  }, 20000);

  it('when two requests run concurrently, should complete both with distinct runs', async () => {
    // given: a daemon and two manifests
    // when: both are requested at the same time
    // then: both pass, write distinct run directories and two events
    const project = makeProject();
    await startDaemon(project, { maxConcurrentTasks: 2 });
    const first = writeManifest(
      project.root,
      [{ id: 'a', argv: [process.execPath, '-e', 'console.log("a")'], timeoutMs: 5000 }],
      'a.json'
    );
    const second = writeManifest(
      project.root,
      [{ id: 'b', argv: [process.execPath, '-e', 'console.log("b")'], timeoutMs: 5000 }],
      'b.json'
    );
    const base = {
      projectRoot: project.root,
      sessionId: project.sessionId,
      projectLabel: project.root,
      runner: 'node' as const,
      json: true
    };
    const [outA, outB] = await Promise.all([
      runViaExecDaemon({ ...base, manifestPath: first, manifestLabel: 'a.json' }),
      runViaExecDaemon({ ...base, manifestPath: second, manifestLabel: 'b.json' })
    ]);
    expect(outA.kind).toBe('result');
    expect(outB.kind).toBe('result');
    expect(runDirs(project.sessionDir)).toHaveLength(2);
    expect(readEvents(project.root, project.sessionId)).toHaveLength(2);
  }, 20000);
});
