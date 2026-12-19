// tests/unit/runtime/file-lock-interop.test.ts
//
// Two lock implementations share the `<target>.lock` protocol: the internal
// runtime writer lock and the peaks-loop-shared-channel lock used by the cancel
// writer. These tests hold the lock with one implementation and prove the
// other cannot acquire it until release, and that stale reaping only unlinks
// the exact stale lock that was inspected.
//
// Dimensions covered: behavior (reap decisions, token), integration (real
// cross-implementation lock files + child process waiting).
// Omitted: render (structured data), a11y (no user-visible text).

import { spawn, type ChildProcess } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  reapStaleLock as reapSharedStaleLock,
  snapshotLock as snapshotSharedLock,
  withFileLockSync as withSharedChannelLock
} from 'peaks-loop-shared-channel';
import { writeDispatchRecord } from '../../../packages/peaks-loop-internal-runtime/src/dispatch.js';
import {
  reapStaleLock,
  snapshotLock,
  withFileLockSync as withRuntimeLock
} from '../../../packages/peaks-loop-internal-runtime/src/file-lock.js';

declareDimensions(
  'tests/unit/runtime/file-lock-interop.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'returns booleans, paths and structured records, no text surface' },
    { dim: 'a11y', reason: 'no user-visible text or exit code' }
  ]
);

const SHARED_CHANNEL_LOCK_ENTRY = pathToFileURL(
  resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../packages/peaks-loop-shared-channel/dist/file-lock.js'
  )
).href;

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-lock-interop-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function dispatchInput(root: string) {
  const subAgentsDir = join(root, '.peaks', '_sub_agents', 's1');
  return {
    sid: 's1',
    rid: 'rid-lock-interop',
    role: 'rd' as const,
    vendor: 'claude' as const,
    userTask: 'lock interop',
    files: [],
    refs: [],
    runtimeDir: join(root, 'runtime'),
    subAgentsDir
  };
}

function waitForFile(path: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((done, fail) => {
    const poll = (): void => {
      if (existsSync(path)) {
        done();
        return;
      }
      if (Date.now() > deadline) {
        fail(new Error(`timed out waiting for ${path}`));
        return;
      }
      setTimeout(poll, 10);
    };
    poll();
  });
}

describe('Scenario: integration — shared-channel lock and runtime writer exclude each other', () => {
  it('when shared-channel holds the lock repeatedly, should block the runtime writer until release', () => {
    // given: temp record paths held by the shared-channel lock used by the cancel writer
    // when:  writeDispatchRecord runs while the lock is held, then after release
    // then:  every held attempt times out at the same `<target>.lock`, and the release write succeeds
    const root = makeRoot();
    const input = dispatchInput(root);
    for (let index = 0; index < 5; index += 1) {
      const recordPath = join(input.subAgentsDir, `dispatch-rid-interop-${index}.json`);
      const lockPath = `${resolve(recordPath)}.lock`;
      let blockedCode: string | undefined;
      withSharedChannelLock(recordPath, () => {
        expect(existsSync(lockPath)).toBe(true);
        try {
          writeDispatchRecord(input, null, recordPath, { lockMaxWaitMs: 20 });
        } catch (error) {
          blockedCode = (error as { code?: string }).code;
        }
      });
      expect(blockedCode).toBe('LOCK_TIMEOUT');
      expect(existsSync(lockPath)).toBe(false);
      writeDispatchRecord(input, null, recordPath, { lockMaxWaitMs: 500 });
      expect((JSON.parse(readFileSync(recordPath, 'utf8')) as { status: string }).status).toBe(
        'running'
      );
    }
  });

  it('when the runtime lock is held, should keep the shared-channel lock waiting until release', async () => {
    // given: a record path held by the runtime lock and a child calling shared-channel's lock
    // when:  the child attempts to acquire the same lock while the parent still holds it
    // then:  it acquires nothing during the hold and succeeds once the runtime lock is released
    const root = makeRoot();
    const recordPath = join(root, 'dispatch-rid-reverse.json');
    const lockPath = `${resolve(recordPath)}.lock`;
    const startedPath = `${lockPath}.started`;
    const acquiredPath = `${lockPath}.acquired`;
    const script = [
      "const fs = await import('node:fs');",
      'const { withFileLockSync } = await import(process.env.PEAKS_SHARED_LOCK_URL);',
      "fs.writeFileSync(process.env.PEAKS_STARTED, '1');",
      'withFileLockSync(process.env.PEAKS_RECORD, () => {',
      "  fs.writeFileSync(process.env.PEAKS_ACQUIRED, '1');",
      '});',
      'process.exit(0);'
    ].join('\n');
    let child: ChildProcess | undefined;
    withRuntimeLock(recordPath, () => {
      expect(existsSync(lockPath)).toBe(true);
      expect(readFileSync(lockPath, 'utf8').length).toBeGreaterThan(0);
      child = spawn(process.execPath, ['--input-type=module', '-e', script], {
        stdio: 'ignore',
        windowsHide: true,
        env: {
          ...process.env,
          PEAKS_SHARED_LOCK_URL: SHARED_CHANNEL_LOCK_ENTRY,
          PEAKS_RECORD: recordPath,
          PEAKS_STARTED: startedPath,
          PEAKS_ACQUIRED: acquiredPath
        }
      });
      const startDeadline = Date.now() + 5_000;
      while (!existsSync(startedPath)) {
        if (Date.now() > startDeadline) throw new Error('shared-channel child did not start');
      }
      const holdUntil = Date.now() + 150;
      while (Date.now() < holdUntil) {
        /* keep the runtime lock held while the child retries */
      }
      expect(existsSync(acquiredPath)).toBe(false);
      expect(existsSync(lockPath)).toBe(true);
    });
    const proc = child;
    if (proc === undefined) throw new Error('shared-channel child was not spawned');
    const exited = new Promise<number | null>((resolveExit, rejectExit) => {
      proc.once('exit', (code) => resolveExit(code));
      proc.once('error', rejectExit);
    });
    await waitForFile(acquiredPath, 5_000);
    expect(await exited).toBe(0);
    expect(existsSync(lockPath)).toBe(false);
  }, 15_000);
});

describe('Scenario: behavior — runtime lock token and ownership-checked stale reap', () => {
  it('when the runtime lock is acquired, should write a unique token and remove the lock on release', () => {
    // given: a fresh record path locked twice in sequence
    // when:  the lock file content is read inside each hold
    // then:  each hold carries a different non-empty token and release removes the lock
    const root = makeRoot();
    const recordPath = join(root, 'dispatch-rid-token.json');
    const lockPath = `${resolve(recordPath)}.lock`;
    let first = '';
    withRuntimeLock(recordPath, () => {
      first = readFileSync(lockPath, 'utf8');
    });
    let second = '';
    withRuntimeLock(recordPath, () => {
      second = readFileSync(lockPath, 'utf8');
    });
    expect(first.length).toBeGreaterThan(0);
    expect(second).not.toBe(first);
    expect(existsSync(lockPath)).toBe(false);
  });

  it('when a stale snapshot is reaped by one waiter and another replaced the lock, should not unlink the fresh lock', () => {
    // given: two waiters snapshot the same stale lock, then the first reaps it and a fresh lock lands
    // when:  the second waiter tries to reap using its old snapshot
    // then:  the ownership check refuses and the fresh lock stays byte-identical
    const root = makeRoot();
    const recordPath = join(root, 'dispatch-rid-stale-race.json');
    const lockPath = `${resolve(recordPath)}.lock`;
    writeFileSync(lockPath, 'old-owner-token', 'utf8');
    const old = new Date(Date.now() - 60_000);
    utimesSync(lockPath, old, old);
    const waiterA = snapshotLock(lockPath);
    const waiterB = snapshotLock(lockPath);
    if (waiterA === null || waiterB === null) throw new Error('stale lock snapshot missing');
    expect(reapStaleLock(lockPath, waiterA)).toBe(true);
    writeFileSync(lockPath, 'fresh-owner-token', 'utf8');
    const freshMtime = statSync(lockPath).mtimeMs;
    expect(reapStaleLock(lockPath, waiterB)).toBe(false);
    expect(existsSync(lockPath)).toBe(true);
    expect(readFileSync(lockPath, 'utf8')).toBe('fresh-owner-token');
    expect(statSync(lockPath).mtimeMs).toBe(freshMtime);
  });

  it('when a lock is fresh, should not reap it even with a matching snapshot', () => {
    // given: a freshly written lock file and its snapshot
    // when:  the stale reaper runs with that snapshot
    // then:  it refuses and the lock file stays in place
    const root = makeRoot();
    const recordPath = join(root, 'dispatch-rid-fresh.json');
    const lockPath = `${resolve(recordPath)}.lock`;
    writeFileSync(lockPath, 'fresh-token', 'utf8');
    const snapshot = snapshotLock(lockPath);
    if (snapshot === null) throw new Error('fresh lock snapshot missing');
    expect(reapStaleLock(lockPath, snapshot)).toBe(false);
    expect(existsSync(lockPath)).toBe(true);
  });

  it('when a runtime holder releases after its lock was replaced, should not unlink the new lock', () => {
    // given: a runtime lock whose file is replaced by another holder while held
    // when:  the original holder releases in finally
    // then:  the replacement lock file stays in place
    const root = makeRoot();
    const recordPath = join(root, 'dispatch-rid-release-replaced.json');
    const lockPath = `${resolve(recordPath)}.lock`;
    withRuntimeLock(recordPath, () => {
      expect(readFileSync(lockPath, 'utf8').length).toBeGreaterThan(0);
      writeFileSync(lockPath, 'replacement-owner', 'utf8');
    });
    expect(existsSync(lockPath)).toBe(true);
    expect(readFileSync(lockPath, 'utf8')).toBe('replacement-owner');
  });
});

describe('Scenario: behavior — shared-channel lock ownership checks', () => {
  it('when a shared-channel stale snapshot matches, should reap; after replacement it should keep the fresh lock', () => {
    // given: a stale shared-channel lock, its snapshot, then a fresh lock replacement
    // when:  the shared-channel reaper runs with the old snapshot
    // then:  the unchanged stale lock is removed, the replacement is not
    const root = makeRoot();
    const recordPath = join(root, 'shared-rid-stale.json');
    const lockPath = `${resolve(recordPath)}.lock`;
    writeFileSync(lockPath, 'old-shared-token', 'utf8');
    const old = new Date(Date.now() - 60_000);
    utimesSync(lockPath, old, old);
    const staleSnapshot = snapshotSharedLock(lockPath);
    if (staleSnapshot === null) throw new Error('shared stale snapshot missing');
    expect(reapSharedStaleLock(lockPath, staleSnapshot)).toBe(true);
    expect(existsSync(lockPath)).toBe(false);
    writeFileSync(lockPath, 'old-shared-token', 'utf8');
    utimesSync(lockPath, old, old);
    const oldSnapshot = snapshotSharedLock(lockPath);
    if (oldSnapshot === null) throw new Error('shared old snapshot missing');
    writeFileSync(lockPath, 'fresh-shared-token', 'utf8');
    expect(reapSharedStaleLock(lockPath, oldSnapshot)).toBe(false);
    expect(existsSync(lockPath)).toBe(true);
    expect(readFileSync(lockPath, 'utf8')).toBe('fresh-shared-token');
  });

  it('when a shared-channel holder releases after its lock was replaced, should not unlink the new lock', () => {
    // given: a shared-channel lock whose file is replaced by another holder while held
    // when:  the original holder releases in finally
    // then:  the replacement lock file stays in place
    const root = makeRoot();
    const recordPath = join(root, 'shared-rid-release-replaced.json');
    const lockPath = `${resolve(recordPath)}.lock`;
    withSharedChannelLock(recordPath, () => {
      expect(readFileSync(lockPath, 'utf8').length).toBeGreaterThan(0);
      writeFileSync(lockPath, 'replacement-shared-owner', 'utf8');
    });
    expect(existsSync(lockPath)).toBe(true);
    expect(readFileSync(lockPath, 'utf8')).toBe('replacement-shared-owner');
  });
});
