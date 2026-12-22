// tests/unit/services/dispatch/dispatch-record-lease.test.ts
//
// Behaviour and branch coverage for the detached worktree-lease auto-release
// owned by the dispatch lifecycle: input guards, spawn arguments, debug/drain
// stdio wiring, spawn failure observability and the optional logger.
//
// Dimensions covered: behavior, integration, render, a11y.

import { EventEmitter } from 'node:events';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  emitLeaseEvent: vi.fn()
}));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: mocks.spawn };
});

vi.mock(
  '../../../../src/services/observability/observability-service.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/observability/observability-service.js')
      >();
    return { ...actual, emitLeaseEvent: mocks.emitLeaseEvent };
  }
);

import { tryAutoReleaseLease } from '../../../../src/services/dispatch/dispatch-record-lease.js';

declareDimensions('tests/unit/services/dispatch/dispatch-record-lease.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const LEASE_ID = 'abcdef0123456789';
const PROJECT_ROOT = '/tmp/project';
const SESSION_ID = 'sid-1';

interface FakeChild extends EventEmitter {
  stderr?: EventEmitter;
  stdout?: EventEmitter;
  unref: ReturnType<typeof vi.fn>;
}

function makeChild(withStdio = true): FakeChild {
  const child = new EventEmitter() as FakeChild;
  if (withStdio) {
    child.stderr = new EventEmitter();
    child.stdout = new EventEmitter();
  }
  child.unref = vi.fn();
  return child;
}

let stderrSpy: ReturnType<typeof vi.spyOn>;
let debugWasSet: string | undefined;

beforeEach(() => {
  mocks.spawn.mockReset();
  mocks.emitLeaseEvent.mockReset();
  debugWasSet = process.env['PEAKS_WORKTREE_LEASE_DEBUG'];
  delete process.env['PEAKS_WORKTREE_LEASE_DEBUG'];
  stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});

afterEach(() => {
  stderrSpy.mockRestore();
  if (debugWasSet === undefined) {
    delete process.env['PEAKS_WORKTREE_LEASE_DEBUG'];
  } else {
    process.env['PEAKS_WORKTREE_LEASE_DEBUG'] = debugWasSet;
  }
});

async function waitForSpawn(): Promise<void> {
  await vi.waitFor(() => {
    expect(mocks.spawn).toHaveBeenCalled();
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
}

describe('behavior — input validation guards', () => {
  it('when the lease id is not a 16-hex string, should return without spawning or logging', () => {
    // given: malformed and non-string lease ids with a valid project root
    // when: tryAutoReleaseLease is called
    // then: no child process, observability event or logger call happens
    const logger = vi.fn();

    for (const leaseId of ['short', 'ABCDEF0123456789', 'abcdef0123456789x', 123 as never]) {
      tryAutoReleaseLease({ projectRoot: PROJECT_ROOT, sessionId: SESSION_ID, leaseId, logger });
    }

    expect(mocks.spawn).not.toHaveBeenCalled();
    expect(mocks.emitLeaseEvent).not.toHaveBeenCalled();
    expect(logger).not.toHaveBeenCalled();
  });

  it('when the project root is empty or not a string, should return without spawning', () => {
    // given: a valid lease id but an empty and a non-string project root
    // when: tryAutoReleaseLease is called
    // then: no child process or observability event happens
    tryAutoReleaseLease({ projectRoot: '', sessionId: SESSION_ID, leaseId: LEASE_ID });
    tryAutoReleaseLease({
      projectRoot: 42 as never,
      sessionId: SESSION_ID,
      leaseId: LEASE_ID
    });

    expect(mocks.spawn).not.toHaveBeenCalled();
    expect(mocks.emitLeaseEvent).not.toHaveBeenCalled();
  });
});

describe('integration — detached release subprocess', () => {
  it('when spawn succeeds without a logger, should spawn detached, drain stdio and emit autoRelease', async () => {
    // given: a fake child process with stdio emitters and no logger
    // when: tryAutoReleaseLease is called
    // then: the release CLI is spawned with safe args, stdio is drained and one autoRelease event is emitted
    const child = makeChild();
    mocks.spawn.mockReturnValue(child);

    tryAutoReleaseLease({ projectRoot: PROJECT_ROOT, sessionId: SESSION_ID, leaseId: LEASE_ID });
    await waitForSpawn();

    expect(mocks.spawn).toHaveBeenCalledWith(
      process.execPath,
      [
        process.argv[1] ?? '',
        'worktree',
        'release',
        '--lease-id',
        LEASE_ID,
        '--project',
        PROJECT_ROOT,
        '--session',
        SESSION_ID,
        '--json'
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: true }
    );
    expect(child.unref).toHaveBeenCalledTimes(1);
    expect(mocks.emitLeaseEvent).toHaveBeenCalledWith({
      sessionId: SESSION_ID,
      projectRoot: PROJECT_ROOT,
      kind: 'autoRelease',
      leaseId: LEASE_ID
    });
    child.stderr?.emit('data', Buffer.from('noise'));
    child.stdout?.emit('data', Buffer.from('noise'));
    child.emit('error', new Error('ignored'));
    expect(stderrSpy).not.toHaveBeenCalled();
  });

  it('when a logger is supplied, should log the autoRelease line', async () => {
    // given: a fake child process and a logger hook
    // when: tryAutoReleaseLease is called
    // then: the logger receives the lease and session identifiers
    const child = makeChild();
    mocks.spawn.mockReturnValue(child);
    const logger = vi.fn();

    tryAutoReleaseLease({
      projectRoot: PROJECT_ROOT,
      sessionId: SESSION_ID,
      leaseId: LEASE_ID,
      logger
    });
    await waitForSpawn();

    expect(logger).toHaveBeenCalledWith(
      `peaks.worktree.autoRelease leaseId=${LEASE_ID} sessionId=${SESSION_ID}`
    );
  });

  it('when debug output is enabled, should forward stderr, stdout, error and exit to stderr', async () => {
    // given: debug mode enabled and a fake child with stdio
    // when: the child emits data, error and exit events
    // then: every event is written to stderr with the release prefix
    process.env['PEAKS_WORKTREE_LEASE_DEBUG'] = '1';
    const child = makeChild();
    mocks.spawn.mockReturnValue(child);

    tryAutoReleaseLease({ projectRoot: PROJECT_ROOT, sessionId: SESSION_ID, leaseId: LEASE_ID });
    await waitForSpawn();

    child.stderr?.emit('data', Buffer.from('hello'));
    child.stdout?.emit('data', Buffer.from('world'));
    child.emit('error', new Error('boom'));
    child.emit('exit', 3);

    expect(stderrSpy).toHaveBeenCalledWith('[release] hello');
    expect(stderrSpy).toHaveBeenCalledWith('[release] world');
    expect(stderrSpy).toHaveBeenCalledWith('[release error] boom\n');
    expect(stderrSpy).toHaveBeenCalledWith('[release exit] code=3\n');
  });

  it('when debug mode is enabled but the child has no stdio streams, should still wire error and exit', async () => {
    // given: debug mode enabled and a fake child without stderr or stdout
    // when: the child emits error and exit events
    // then: optional chaining skips missing streams and the handlers still write to stderr
    process.env['PEAKS_WORKTREE_LEASE_DEBUG'] = '1';
    const child = makeChild(false);
    mocks.spawn.mockReturnValue(child);

    tryAutoReleaseLease({ projectRoot: PROJECT_ROOT, sessionId: SESSION_ID, leaseId: LEASE_ID });
    await waitForSpawn();

    child.emit('error', new Error('no-stream'));
    child.emit('exit', 0);

    expect(stderrSpy).toHaveBeenCalledWith('[release error] no-stream\n');
    expect(stderrSpy).toHaveBeenCalledWith('[release exit] code=0\n');
    expect(mocks.emitLeaseEvent).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'autoRelease' })
    );
  });

  it('when process.argv[1] is absent, should pass an empty entry path to the spawn', async () => {
    // given: process.argv[1] unset and a fake child process
    // when: tryAutoReleaseLease spawns the release child
    // then: the spawn argument list begins with the empty fallback entry path
    const child = makeChild();
    mocks.spawn.mockReturnValue(child);
    const original = process.argv[1];
    try {
      (process.argv as string[])[1] = undefined as unknown as string;
      tryAutoReleaseLease({ projectRoot: PROJECT_ROOT, sessionId: SESSION_ID, leaseId: LEASE_ID });
      await waitForSpawn();
    } finally {
      (process.argv as string[])[1] = original as string;
    }

    const args = mocks.spawn.mock.calls[0]?.[1] as string[];
    expect(args[0]).toBe('');
    expect(args[1]).toBe('worktree');
  });

  it('when the detached spawn throws, should emit autoRelease-failed and no autoRelease event', async () => {
    // given: child_process.spawn throws synchronously
    // when: tryAutoReleaseLease is called
    // then: the failure reason is emitted and no success event is recorded
    mocks.spawn.mockImplementation(() => {
      throw new Error('spawn exploded');
    });

    tryAutoReleaseLease({ projectRoot: PROJECT_ROOT, sessionId: SESSION_ID, leaseId: LEASE_ID });
    await vi.waitFor(() => {
      expect(mocks.emitLeaseEvent).toHaveBeenCalledTimes(1);
    });

    expect(mocks.emitLeaseEvent).toHaveBeenCalledWith({
      sessionId: SESSION_ID,
      projectRoot: PROJECT_ROOT,
      kind: 'autoRelease-failed',
      leaseId: LEASE_ID,
      reason: 'spawn exploded'
    });
    expect(mocks.emitLeaseEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'autoRelease' })
    );
  });
});

describe('render — spawn argument rendering', () => {
  it('when a release is spawned, should pass the release verb and json flag exactly once', async () => {
    // given: a fake child process
    // when: tryAutoReleaseLease spawns the release child
    // then: the argument array renders the release command with its identifiers and json flag
    const child = makeChild();
    mocks.spawn.mockReturnValue(child);

    tryAutoReleaseLease({ projectRoot: PROJECT_ROOT, sessionId: SESSION_ID, leaseId: LEASE_ID });
    await waitForSpawn();

    const invocation = mocks.spawn.mock.calls[0];
    expect(invocation?.[0]).toBe(process.execPath);
    const args = invocation?.[1] as string[];
    expect(args.slice(1)).toEqual([
      'worktree',
      'release',
      '--lease-id',
      LEASE_ID,
      '--project',
      PROJECT_ROOT,
      '--session',
      SESSION_ID,
      '--json'
    ]);
  });
});

describe('a11y — human-readable diagnostics', () => {
  it('when debug forwarding writes a line, should prefix it with the release tag', async () => {
    // given: debug mode enabled and a fake child process
    // when: the child writes a diagnostic line
    // then: the stderr line is prefixed so the daemon log identifies the release child
    process.env['PEAKS_WORKTREE_LEASE_DEBUG'] = '1';
    const child = makeChild();
    mocks.spawn.mockReturnValue(child);

    tryAutoReleaseLease({ projectRoot: PROJECT_ROOT, sessionId: SESSION_ID, leaseId: LEASE_ID });
    await waitForSpawn();

    child.stderr?.emit('data', Buffer.from('diagnostic'));

    expect(stderrSpy).toHaveBeenCalledWith('[release] diagnostic');
  });
});
