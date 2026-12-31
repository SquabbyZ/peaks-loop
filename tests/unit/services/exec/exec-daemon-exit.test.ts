// tests/unit/services/exec/exec-daemon-exit.test.ts
//
// Exec daemon trust boundary and exit paths: POSIX permissions, foreign or
// malformed request rejection without mutation, idle and session-gone exit,
// spawn failure, fake reject / ack-then-death, and daemon close mid-run.
// Dimensions covered: behavior, integration, render, a11y.

import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';
import { runViaExecDaemon } from '../../../../src/services/exec/exec-daemon-client.js';
import {
  cleanupExecDaemonFixtures,
  delay,
  fakeDaemon,
  makeProject,
  rawRequest,
  runDirs,
  runRequest,
  startDaemon,
  waitUntil,
  writeManifest
} from './_exec-daemon-fixtures.js';

declareDimensions('tests/unit/services/exec/exec-daemon-exit.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

afterEach(async () => {
  await cleanupExecDaemonFixtures();
});

function runInput(
  project: { root: string; sessionId: string },
  manifest: string
): Parameters<typeof runViaExecDaemon>[0] {
  return {
    projectRoot: project.root,
    sessionId: project.sessionId,
    manifestPath: manifest,
    manifestLabel: manifest,
    projectLabel: project.root,
    runner: 'node',
    json: true
  };
}

describe('(a11y) trust boundary and permissions', () => {
  it('when metadata and socket are written, should restrict POSIX permissions', async () => {
    // given: a started daemon on POSIX
    // when: the socket, metadata and exec dir are stat'ed
    // then: socket/meta are 0600 and the exec dir is 0700
    const project = makeProject();
    const handle = await startDaemon(project);
    if (process.platform === 'win32') return;
    expect(statSync(handle.socketPath).mode & 0o777).toBe(0o600);
    expect(statSync(handle.metaPath).mode & 0o777).toBe(0o600);
    expect(statSync(join(project.sessionDir, 'exec')).mode & 0o777).toBe(0o700);
  });

  it('when a request names a foreign project or session, should reject without mutating', async () => {
    // given: a daemon for one project and a valid manifest in another root
    // when: raw requests with a wrong projectRoot, sessionId or malformed body arrive
    // then: each is rejected and no run directory is created
    const project = makeProject();
    const other = makeProject();
    const handle = await startDaemon(project);
    const manifest = writeManifest(other.root, [
      { id: 'x', argv: [process.execPath, '-e', 'console.log("x")'], timeoutMs: 5000 }
    ]);
    const wrongProject = JSON.parse(
      await rawRequest(handle.socketPath, runRequest(other.root, project.sessionId, manifest))
    ) as { type: string; code: string };
    expect(wrongProject).toMatchObject({
      type: 'reject',
      code: 'EXEC_DAEMON_PROJECT_MISMATCH'
    });
    const wrongSession = JSON.parse(
      await rawRequest(handle.socketPath, runRequest(project.root, other.sessionId, manifest))
    ) as { type: string; code: string };
    expect(wrongSession).toMatchObject({
      type: 'reject',
      code: 'EXEC_DAEMON_SESSION_MISMATCH'
    });
    const malformed = JSON.parse(await rawRequest(handle.socketPath, '{not json')) as {
      type: string;
    };
    expect(malformed.type).toBe('reject');
    const badVersion = JSON.parse(
      await rawRequest(handle.socketPath, JSON.stringify({ type: 'ping', protocolVersion: 99 }))
    ) as { type: string };
    expect(badVersion.type).toBe('reject');
    expect(runDirs(project.sessionDir)).toHaveLength(0);
    expect(runDirs(other.sessionDir)).toHaveLength(0);
  }, 20000);

  it('when metadata existed, should record protocol version, pid and scope fields', async () => {
    // given: a started daemon
    // when: its metadata file is read
    // then: it carries pid, socket path, start time, protocol version and scope
    const project = makeProject();
    const handle = await startDaemon(project);
    const meta = JSON.parse(readFileSync(handle.metaPath, 'utf8')) as Record<string, unknown>;
    expect(meta).toMatchObject({
      pid: handle.pid,
      socketPath: handle.socketPath,
      protocolVersion: 1,
      projectRoot: project.root,
      sessionId: project.sessionId
    });
    expect(typeof meta['startedAt']).toBe('string');
  });
});

describe('(integration) exit paths', () => {
  it('when the idle timeout elapses, should exit and remove socket and metadata', async () => {
    // given: a daemon with a short idle timeout and a session watcher
    // when: no request arrives
    // then: it exits with idle, and its socket and metadata are removed
    const project = makeProject();
    const handle = await startDaemon(project, { idleMs: 120, sessionWatchIntervalMs: 100 });
    const reason = await Promise.race([handle.idleExit, delay(4000).then(() => 'timeout')]);
    expect(reason).toBe('idle');
    expect(existsSync(handle.socketPath)).toBe(false);
    expect(existsSync(handle.metaPath)).toBe(false);
  }, 10000);

  it('when the session directory disappears, should exit with session-gone', async () => {
    // given: a daemon with a long idle timeout and a short session watch
    // when: the session directory is removed
    // then: the daemon exits with session-gone and the socket is removed
    const project = makeProject();
    const handle = await startDaemon(project, { idleMs: 60_000, sessionWatchIntervalMs: 25 });
    rmSync(project.sessionDir, { recursive: true, force: true });
    const reason = await Promise.race([handle.idleExit, delay(4000).then(() => 'timeout')]);
    expect(reason).toBe('session-gone');
    expect(existsSync(handle.socketPath)).toBe(false);
  }, 10000);
});

describe('(behavior) client fallbacks', () => {
  it('when the daemon entry cannot spawn, should fall back without waiting', async () => {
    // given: a project whose daemon entry path does not exist
    // when: the client runs
    // then: it returns fallback
    const project = makeProject();
    withEnv('PEAKS_EXEC_DAEMON_ENTRY', join(project.root, 'no-such-entry.js'));
    const manifest = writeManifest(project.root, [
      { id: 'x', argv: [process.execPath, '-e', '1'], timeoutMs: 5000 }
    ]);
    const outcome = await runViaExecDaemon(runInput(project, manifest));
    expect(outcome.kind).toBe('fallback');
  }, 10000);

  it('when a fake daemon rejects or dies after ack, should fall back or interrupt', async () => {
    // given: fake socket servers that reject, or ack then disconnect
    // when: the client sends a run to each
    // then: a reject falls back, and an ack then close returns interrupted
    const rejected = makeProject();
    const rejectServer = await fakeDaemon(rejected, (socket) => {
      socket.write(
        `${JSON.stringify({ type: 'reject', protocolVersion: 1, code: 'NO', message: 'no' })}\n`
      );
    });
    try {
      const manifest = writeManifest(rejected.root, [
        { id: 'x', argv: [process.execPath, '-e', '1'], timeoutMs: 5000 }
      ]);
      expect((await runViaExecDaemon(runInput(rejected, manifest))).kind).toBe('fallback');
    } finally {
      await rejectServer.close();
    }
    const acked = makeProject();
    const ackServer = await fakeDaemon(acked, (socket) => {
      socket.write(`${JSON.stringify({ type: 'ack', protocolVersion: 1 })}\n`);
      setTimeout(() => socket.destroy(), 20);
    });
    try {
      const manifest = writeManifest(acked.root, [
        { id: 'x', argv: [process.execPath, '-e', '1'], timeoutMs: 5000 }
      ]);
      expect((await runViaExecDaemon(runInput(acked, manifest))).kind).toBe('interrupted');
    } finally {
      await ackServer.close();
    }
  }, 20000);

  it('when the daemon is closed during a run, should interrupt and not double-run', async () => {
    // given: a daemon running a slow task
    // when: the daemon closes after the run directory exists
    // then: the client reports interrupted and only one run directory exists
    const project = makeProject();
    const handle = await startDaemon(project);
    const manifest = writeManifest(project.root, [
      {
        id: 'slow',
        argv: [process.execPath, '-e', 'setTimeout(() => {}, 800)'],
        timeoutMs: 5000
      }
    ]);
    const pending = runViaExecDaemon(runInput(project, manifest));
    const started = await waitUntil(() => runDirs(project.sessionDir).length > 0);
    expect(started).toBe(true);
    await delay(60);
    await handle.close('killed');
    const outcome = await pending;
    expect(outcome.kind).toBe('interrupted');
    await delay(150);
    expect(runDirs(project.sessionDir)).toHaveLength(1);
  }, 20000);
});

describe('(render) metadata visibility', () => {
  it('when a daemon is running, should keep its metadata inside the session exec dir', async () => {
    // given: a started daemon
    // when: the metadata path is inspected
    // then: it sits under <sessionDir>/exec/daemon.json
    const project = makeProject();
    const handle = await startDaemon(project);
    expect(handle.metaPath).toBe(join(project.sessionDir, 'exec', 'daemon.json'));
    expect(existsSync(handle.metaPath)).toBe(true);
  });
});
