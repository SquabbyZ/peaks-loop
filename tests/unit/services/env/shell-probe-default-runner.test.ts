// tests/unit/services/env/shell-probe-default-runner.test.ts
//
// Drives probeShell's default child_process runner with a fake child process:
// stdout collection, close code/stdout gating, child error handling, the probe
// timeout kill and the synchronous spawn throw fallback.
//
// Dimensions covered: behavior, integration.
// Dimensions omitted:
//   - render: the runner resolves to a probe report already covered by the
//     sibling report-shape test; no separate rendered surface exists here
//   - a11y: no user-facing text is authored in this runner path beyond the
//     unavailable report already asserted in the sibling test

import { EventEmitter } from 'node:events';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const spawnMock = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: spawnMock };
});

import { probeShell } from '../../../../src/services/env/shell-probe.js';

declareDimensions(
  'tests/unit/services/env/shell-probe-default-runner.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the report shape is covered by the sibling shell-probe test' },
    { dim: 'a11y', reason: 'the unavailable guidance is covered by the sibling shell-probe test' }
  ]
);

class FakeChild extends EventEmitter {
  readonly stdout: EventEmitter | undefined;
  readonly kill = vi.fn();

  constructor(withStdout = true) {
    super();
    this.stdout = withStdout ? new EventEmitter() : undefined;
  }
}

function probeWithDefaultRunner(timeoutMs = 200): ReturnType<typeof probeShell> {
  return probeShell({
    platform: 'win32',
    env: {},
    probeFile: () => false,
    timeoutMs
  });
}

beforeEach(() => {
  spawnMock.mockReset();
});

describe('(behavior) default runner process outcomes', () => {
  it('when the child closes zero with stdout, should resolve the first output line', async () => {
    // given: a child that emits a bash path on stdout and exits 0
    // when: probeShell runs through the default runner
    // then: the PATH lookup succeeds with the trimmed first line
    let child: FakeChild | undefined;
    spawnMock.mockImplementation(() => {
      child = new FakeChild();
      process.nextTick(() => {
        child?.stdout?.emit('data', Buffer.from('\r\nC:\\Git\\bin\\bash.exe\r\n'));
        child?.emit('close', 0);
        child?.emit('close', 0);
      });
      return child;
    });
    const report = await probeWithDefaultRunner();
    expect(report).toMatchObject({
      available: true,
      shell: 'bash',
      path: 'C:\\Git\\bin\\bash.exe',
      reason: 'bash located via `where bash` (PATH lookup)'
    });
    expect(spawnMock).toHaveBeenCalledWith(
      'where',
      ['bash'],
      expect.objectContaining({ stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    );
  });

  it('when the child exits non-zero or with empty stdout, should resolve no bash', async () => {
    // given: children that exit 1 and exit 0 with whitespace-only output
    // when: probeShell runs
    // then: the fallback answer is unavailable
    const outcomes: Array<{ code: number; data: string }> = [
      { code: 1, data: 'C:\\Git\\bin\\bash.exe\r\n' },
      { code: 0, data: '   \n' }
    ];
    for (const outcome of outcomes) {
      spawnMock.mockImplementation(() => {
        const child = new FakeChild();
        process.nextTick(() => {
          child.stdout?.emit('data', Buffer.from(outcome.data));
          child.emit('close', outcome.code);
        });
        return child;
      });
      const report = await probeWithDefaultRunner();
      expect(report.available).toBe(false);
      expect(report.shell).toBe('unknown');
      expect(report.path).toBeNull();
    }
  });

  it('when the child has no stdout stream, should still resolve on close', async () => {
    // given: a child without a stdout stream that exits 0
    // when: probeShell runs
    // then: empty stdout means unavailable without throwing
    spawnMock.mockImplementation(() => {
      const child = new FakeChild(false);
      process.nextTick(() => {
        child.emit('close', 0);
      });
      return child;
    });
    const report = await probeWithDefaultRunner();
    expect(report.available).toBe(false);
    expect(report.shell).toBe('unknown');
  });

  it('when the child emits an error event, should resolve no bash', async () => {
    // given: a child that emits an ENOENT error event
    // when: probeShell runs
    // then: the error resolves as a null runner result
    spawnMock.mockImplementation(() => {
      const child = new FakeChild();
      process.nextTick(() => {
        child.emit('error', new Error('spawn where ENOENT'));
      });
      return child;
    });
    const report = await probeWithDefaultRunner();
    expect(report.available).toBe(false);
    expect(report.path).toBeNull();
  });
});

describe('(integration) default runner timeout and spawn failure', () => {
  it('when the child never closes before the timeout, should kill it and report unavailable', async () => {
    // given: a child that stays open longer than the 10ms timeout
    // when: probeShell runs with a 10ms timeout
    // then: the timer killed the child and resolved the null result
    let child: FakeChild | undefined;
    spawnMock.mockImplementation(() => {
      child = new FakeChild();
      return child;
    });
    const report = await probeWithDefaultRunner(10);
    expect(child?.kill).toHaveBeenCalledTimes(1);
    expect(report.available).toBe(false);
    expect(report.shell).toBe('unknown');
  });

  it('when spawn throws synchronously, should resolve unavailable instead of rejecting', async () => {
    // given: a spawn implementation that throws before returning a child
    // when: probeShell runs through the default runner
    // then: the catch path resolves the runner as null and bash is unavailable
    spawnMock.mockImplementation(() => {
      throw new Error('spawn exploded');
    });
    const report = await probeWithDefaultRunner();
    expect(report.available).toBe(false);
    expect(report.reason).toContain('No bash found on this Windows host');
  });
});
