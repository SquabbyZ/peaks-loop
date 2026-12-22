// tests/unit/services/codegraph/codegraph-process-runner-branches.test.ts
//
// Deterministic branch coverage for defaultCodegraphProcessRunner with a fake
// child process: output accumulation in both streams, non-zero and null close
// codes, child error events, the 10 MiB stdout/stderr overflow guards, the
// timeout branch, win32 taskkill vs child.kill termination, non-win32 group
// SIGTERM with its ESRCH fallback, and termination when pid is undefined.
//
// Dimensions covered: behavior, integration, render, a11y.

import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import type { ChildProcess } from 'node:child_process';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const spawnMock = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: spawnMock };
});

import { defaultCodegraphProcessRunner } from '../../../../src/services/codegraph/codegraph-process-runner.js';
import type { CodegraphInvocation } from '../../../../src/services/codegraph/codegraph-service.js';

declareDimensions('tests/unit/services/codegraph/codegraph-process-runner-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

class FakeChild extends EventEmitter {
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
  readonly kill = vi.fn();

  constructor(readonly pid: number | undefined) {
    super();
  }
}

const children: FakeChild[] = [];

const INVOCATION: CodegraphInvocation = {
  executable: process.execPath,
  args: ['status', '--json'],
  cwd: '/tmp/codegraph-project',
  packageName: '@colbymchenry/codegraph',
  packageVersion: '1.6.7',
  subcommand: 'status'
};

function queueChild(pid: number | null = 4242): void {
  spawnMock.mockImplementationOnce(() => {
    const child = new FakeChild(pid === null ? undefined : pid);
    children.push(child);
    return child as unknown as ChildProcess;
  });
}

async function withPlatform<T>(platform: NodeJS.Platform, fn: () => Promise<T>): Promise<T> {
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  try {
    return await fn();
  } finally {
    if (descriptor !== undefined) Object.defineProperty(process, 'platform', descriptor);
  }
}

async function withEnv<T>(
  key: string,
  value: string | undefined,
  fn: () => Promise<T>
): Promise<T> {
  const previous = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
}

async function expectTimeoutRejection(pending: Promise<unknown>): Promise<void> {
  const rejection = expect(pending).rejects.toThrow('codegraph process timed out after 600000ms');
  await vi.advanceTimersByTimeAsync(600_000);
  await rejection;
}

beforeEach(() => {
  spawnMock.mockReset();
  children.length = 0;
  vi.useRealTimers();
  spawnMock.mockImplementation(() => {
    const child = new FakeChild(4242);
    children.push(child);
    return child as unknown as ChildProcess;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('behavior — output and exit handling', () => {
  it('when chunks arrive on stdout and stderr, should concatenate them per stream', async () => {
    // given: a queued fake child and two stdout chunks plus one stderr chunk
    // when: the chunks are emitted and the child closes zero
    // then: each stream is concatenated and exitCode is zero
    const pending = defaultCodegraphProcessRunner(INVOCATION);
    const child = children[0];
    if (child === undefined) throw new Error('child not spawned');
    child.stdout.emit('data', Buffer.from('hello-'));
    child.stdout.emit('data', Buffer.from('world'));
    child.stderr.emit('data', Buffer.from('warning'));
    child.emit('close', 0);

    await expect(pending).resolves.toEqual({
      exitCode: 0,
      stdout: 'hello-world',
      stderr: 'warning'
    });
  });

  it('when the child closes non-zero or with null, should preserve the close code', async () => {
    // given: one child closing with 7 and another closing with null
    // when: defaultCodegraphProcessRunner resolves each
    // then: each result carries the exact close code and empty streams
    queueChild();
    const first = defaultCodegraphProcessRunner(INVOCATION);
    children[0]?.emit('close', 7);
    await expect(first).resolves.toEqual({ exitCode: 7, stdout: '', stderr: '' });

    queueChild();
    const second = defaultCodegraphProcessRunner(INVOCATION);
    children[1]?.emit('close', null);
    await expect(second).resolves.toEqual({ exitCode: null, stdout: '', stderr: '' });
  });

  it('when the child emits an error event, should reject with that error', async () => {
    // given: a queued fake child
    // when: the child emits an error
    // then: the pending promise rejects with the same error message
    const pending = defaultCodegraphProcessRunner(INVOCATION);
    const child = children[0];
    if (child === undefined) throw new Error('child not spawned');
    child.emit('error', new Error('spawn exploded'));

    await expect(pending).rejects.toThrow('spawn exploded');
  });
});

describe('integration — spawn options and environment whitelist', () => {
  it('when on win32, should spawn detached false and pass only whitelisted environment keys', async () => {
    // given: win32 platform, a deleted LOCALAPPDATA, a preserved TMP, and a secret variable
    // when: the runner spawns the child
    // then: detached is false, TMP survives, and both LOCALAPPDATA and the secret are absent
    await withPlatform('win32', async () => {
      await withEnv('TMP', 'tmp-preserved', async () => {
        await withEnv('LOCALAPPDATA', undefined, async () => {
          await withEnv('PEAKS_CODEGRAPH_RUNNER_SECRET', 'secret-value', async () => {
            const pending = defaultCodegraphProcessRunner(INVOCATION);
            const child = children[0];
            if (child === undefined) throw new Error('child not spawned');
            child.emit('close', 0);
            await pending;

            expect(spawnMock).toHaveBeenCalledTimes(1);
            const [cmd, args, options] = spawnMock.mock.calls[0] as [
              string,
              string[],
              {
                cwd: string;
                detached: boolean;
                env: NodeJS.ProcessEnv;
                shell: boolean;
                windowsHide: boolean;
              }
            ];
            expect(cmd).toBe(INVOCATION.executable);
            expect(args).toEqual(INVOCATION.args);
            expect(options.cwd).toBe(INVOCATION.cwd);
            expect(options.detached).toBe(false);
            expect(options.shell).toBe(false);
            expect(options.windowsHide).toBe(true);
            expect(options.env.TMP).toBe('tmp-preserved');
            expect(options.env.LOCALAPPDATA).toBeUndefined();
            expect(options.env.PEAKS_CODEGRAPH_RUNNER_SECRET).toBeUndefined();
          });
        });
      });
    });
  });

  it('when on a non-win32 platform, should spawn detached true', async () => {
    // given: linux platform
    // when: the runner spawns the child
    // then: the spawn options mark it detached
    await withPlatform('linux', async () => {
      const pending = defaultCodegraphProcessRunner(INVOCATION);
      children[0]?.emit('close', 0);
      await pending;

      const options = spawnMock.mock.calls[0]?.[2] as { detached: boolean } | undefined;
      expect(options?.detached).toBe(true);
    });
  });
});

describe('a11y — output limit refusal', () => {
  it('when stdout exceeds the byte limit, should kill the child and reject with the limit message', async () => {
    // given: win32 without SystemRoot so termination uses child.kill
    // when: two 6 MiB stdout chunks arrive
    // then: the promise rejects with the 10 MiB message and the child is killed
    await withPlatform('win32', async () => {
      await withEnv('SystemRoot', undefined, async () => {
        const pending = defaultCodegraphProcessRunner(INVOCATION);
        const child = children[0];
        if (child === undefined) throw new Error('child not spawned');
        const rejection = expect(pending).rejects.toThrow(
          'codegraph output exceeded 10485760 bytes'
        );
        child.stdout.emit('data', Buffer.alloc(6 * 1024 * 1024));
        child.stdout.emit('data', Buffer.alloc(6 * 1024 * 1024));
        child.emit('close', 0);
        await rejection;

        expect(child.kill).toHaveBeenCalledTimes(1);
        expect(child.kill).toHaveBeenCalledWith();
      });
    });
  });

  it('when stderr exceeds the byte limit, should also kill the child and reject', async () => {
    // given: win32 without SystemRoot and oversized stderr chunks
    // when: two 6 MiB stderr chunks arrive
    // then: the same limit error rejects and the child is killed
    await withPlatform('win32', async () => {
      await withEnv('SystemRoot', undefined, async () => {
        const pending = defaultCodegraphProcessRunner(INVOCATION);
        const child = children[0];
        if (child === undefined) throw new Error('child not spawned');
        const rejection = expect(pending).rejects.toThrow(
          'codegraph output exceeded 10485760 bytes'
        );
        child.stderr.emit('data', Buffer.alloc(6 * 1024 * 1024));
        child.stderr.emit('data', Buffer.alloc(6 * 1024 * 1024));
        child.emit('close', 0);
        await rejection;

        expect(child.kill).toHaveBeenCalledTimes(1);
      });
    });
  });
});

describe('behavior — timeout and termination branches', () => {
  it('when the timeout fires on win32 with SystemRoot, should spawn taskkill for the child pid', async () => {
    // given: fake timers, win32, a SystemRoot value, and a child with pid 4242
    // when: 600000ms of fake time pass
    // then: the promise rejects timed out and taskkill is spawned with the pid
    vi.useFakeTimers();
    await withPlatform('win32', async () => {
      await withEnv('SystemRoot', 'C:\\Windows', async () => {
        const pending = defaultCodegraphProcessRunner(INVOCATION);
        const child = children[0];
        if (child === undefined) throw new Error('child not spawned');
        await expectTimeoutRejection(pending);

        expect(spawnMock).toHaveBeenCalledTimes(2);
        const [taskkill, args, options] = spawnMock.mock.calls[1] as [
          string,
          string[],
          { shell: boolean; stdio: string; windowsHide: boolean }
        ];
        expect(taskkill).toBe(join('C:\\Windows', 'System32', 'taskkill.exe'));
        expect(args).toEqual(['/pid', '4242', '/T', '/F']);
        expect(options).toEqual({ shell: false, stdio: 'ignore', windowsHide: true });
        expect(child.kill).not.toHaveBeenCalled();
      });
    });
  });

  it('when the timeout fires on win32 without SystemRoot, should fall back to child.kill', async () => {
    // given: fake timers, win32, no SystemRoot, and a child with a pid
    // when: 600000ms of fake time pass
    // then: the promise rejects timed out and child.kill is called with no arguments
    vi.useFakeTimers();
    await withPlatform('win32', async () => {
      await withEnv('SystemRoot', undefined, async () => {
        const pending = defaultCodegraphProcessRunner(INVOCATION);
        const child = children[0];
        if (child === undefined) throw new Error('child not spawned');
        await expectTimeoutRejection(pending);

        expect(child.kill).toHaveBeenCalledTimes(1);
        expect(child.kill).toHaveBeenCalledWith();
        expect(spawnMock).toHaveBeenCalledTimes(1);
      });
    });
  });

  it('when the child has no pid, should terminate before the platform branch', async () => {
    // given: a queued child whose pid is undefined
    // when: the timeout fires
    // then: child.kill is called directly and no taskkill is spawned
    vi.useFakeTimers();
    spawnMock.mockReset();
    queueChild(null);
    await withPlatform('win32', async () => {
      await withEnv('SystemRoot', 'C:\\Windows', async () => {
        const pending = defaultCodegraphProcessRunner(INVOCATION);
        const child = children[0];
        if (child === undefined) throw new Error('child not spawned');
        await expectTimeoutRejection(pending);

        expect(child.pid).toBeUndefined();
        expect(child.kill).toHaveBeenCalledTimes(1);
        expect(child.kill).toHaveBeenCalledWith();
        expect(spawnMock).toHaveBeenCalledTimes(1);
      });
    });
  });

  it('when the timeout fires on non-win32, should signal the process group', async () => {
    // given: linux platform, fake timers, and a mocked successful process.kill
    // when: 600000ms of fake time pass
    // then: the negative pid receives SIGTERM and child.kill is not called
    vi.useFakeTimers();
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
    await withPlatform('linux', async () => {
      const pending = defaultCodegraphProcessRunner(INVOCATION);
      const child = children[0];
      if (child === undefined) throw new Error('child not spawned');
      await expectTimeoutRejection(pending);

      expect(killSpy).toHaveBeenCalledWith(-4242, 'SIGTERM');
      expect(child.kill).not.toHaveBeenCalled();
    });
  });

  it('when group signalling throws, should fall back to child.kill with SIGTERM', async () => {
    // given: linux platform, fake timers, and process.kill throwing ESRCH
    // when: 600000ms of fake time pass
    // then: the catch branch kills the child directly with SIGTERM
    vi.useFakeTimers();
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => {
      throw new Error('ESRCH');
    });
    await withPlatform('linux', async () => {
      const pending = defaultCodegraphProcessRunner(INVOCATION);
      const child = children[0];
      if (child === undefined) throw new Error('child not spawned');
      await expectTimeoutRejection(pending);

      expect(killSpy).toHaveBeenCalledWith(-4242, 'SIGTERM');
      expect(child.kill).toHaveBeenCalledWith('SIGTERM');
    });
  });
});

describe('render — result shape', () => {
  it('when the child closes after stderr data, should render only the concatenated stderr string', async () => {
    // given: a queued fake child that emits one stderr chunk
    // when: the child closes with status 1
    // then: the result has empty stdout, decoded stderr, and exit code 1
    const pending = defaultCodegraphProcessRunner(INVOCATION);
    const child = children[0];
    if (child === undefined) throw new Error('child not spawned');
    child.stderr.emit('data', Buffer.from('failure detail'));
    child.emit('close', 1);

    await expect(pending).resolves.toEqual({
      exitCode: 1,
      stdout: '',
      stderr: 'failure detail'
    });
  });
});
