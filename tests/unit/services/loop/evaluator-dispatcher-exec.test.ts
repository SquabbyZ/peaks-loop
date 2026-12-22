// tests/unit/services/loop/evaluator-dispatcher-exec.test.ts
//
// Deterministic branch coverage for execPeaks with a mocked execFileSync:
// peaksBin vs default `node bin/peaks.js` command construction, the exact exec
// options, successful stdout, and every error-shape branch for stdout (string,
// Buffer, absent/other) and status (numeric vs missing/non-numeric).
//
// Dimensions covered: behavior, integration, render.
// Omitted:
//   a11y — the seam authors no user-facing message; it only forwards stdout and
//          an exit code (the real subprocess path is covered in the sibling test).

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const execFileSyncMock = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, execFileSync: execFileSyncMock };
});

import { execPeaks } from '../../../../src/services/loop/evaluator-dispatcher-exec.js';

declareDimensions(
  'tests/unit/services/loop/evaluator-dispatcher-exec.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'no user-facing text is authored here; only stdout and exit code are forwarded'
    }
  ]
);

const EXEC_OPTIONS = {
  cwd: '/tmp/proj',
  stdio: ['ignore', 'pipe', 'ignore'],
  encoding: 'utf8',
  windowsHide: true
};

function thrownError(shape: Record<string, unknown>): Error {
  return Object.assign(new Error('exec failed'), shape);
}

beforeEach(() => {
  execFileSyncMock.mockReset();
});

describe('integration — command construction and exec options', () => {
  it('when a peaksBin override is provided and the command succeeds, should run that binary', () => {
    // given: a mocked successful execFileSync and an explicit peaks binary
    // when: execPeaks runs
    // then: the binary receives the forwarded args with the fixed options and exitCode is zero
    execFileSyncMock.mockReturnValue('{"ok":true}');

    const result = execPeaks(['code-review', 'run', '--json'], '/tmp/proj', '/opt/peaks');

    expect(result).toEqual({ stdout: '{"ok":true}', exitCode: 0 });
    expect(execFileSyncMock).toHaveBeenCalledWith(
      '/opt/peaks',
      ['code-review', 'run', '--json'],
      EXEC_OPTIONS
    );
  });

  it('when peaksBin is omitted, should invoke node with bin/peaks.js before the args', () => {
    // given: a mocked successful execFileSync and no peaks binary override
    // when: execPeaks runs
    // then: node runs bin/peaks.js followed by the forwarded args
    execFileSyncMock.mockReturnValue('ok');

    const result = execPeaks(['status'], '/tmp/proj');

    expect(result).toEqual({ stdout: 'ok', exitCode: 0 });
    expect(execFileSyncMock).toHaveBeenCalledWith('node', ['bin/peaks.js', 'status'], EXEC_OPTIONS);
  });
});

describe('behavior — failure envelope branches', () => {
  it('when the command throws with string stdout and numeric status, should return both', () => {
    // given: execFileSync throwing an error with string stdout and status 2
    // when: execPeaks catches the failure
    // then: the stdout string and exit code 2 are returned
    execFileSyncMock.mockImplementation(() => {
      throw thrownError({ stdout: 'partial', status: 2 });
    });

    expect(execPeaks(['status'], '/tmp/proj')).toEqual({ stdout: 'partial', exitCode: 2 });
  });

  it('when the command throws with Buffer stdout and numeric status, should decode utf8', () => {
    // given: execFileSync throwing an error with Buffer stdout and status 7
    // when: execPeaks catches the failure
    // then: the buffer is decoded to utf8 and exit code 7 is returned
    execFileSyncMock.mockImplementation(() => {
      throw thrownError({ stdout: Buffer.from('buffer out', 'utf8'), status: 7 });
    });

    expect(execPeaks(['status'], '/tmp/proj')).toEqual({ stdout: 'buffer out', exitCode: 7 });
  });

  it('when the command throws with status zero, should preserve the numeric status', () => {
    // given: execFileSync throwing with no stdout and status 0
    // when: execPeaks catches the failure
    // then: stdout is empty and the zero status is preserved
    execFileSyncMock.mockImplementation(() => {
      throw thrownError({ status: 0 });
    });

    expect(execPeaks(['status'], '/tmp/proj')).toEqual({ stdout: '', exitCode: 0 });
  });

  it('when the command throws without stdout or numeric status, should degrade to empty stdout and exit code one', () => {
    // given: thrown shapes with absent stdout/status and with non-supported stdout/status types
    // when: execPeaks catches each failure
    // then: every unsupported shape returns empty stdout and exit code one
    const shapes: ReadonlyArray<Record<string, unknown>> = [
      { stdout: undefined, status: null },
      { stdout: 123, status: '9' },
      { status: 'not-a-number' }
    ];

    for (const shape of shapes) {
      execFileSyncMock.mockImplementationOnce(() => {
        throw thrownError(shape);
      });
      expect(execPeaks(['status'], '/tmp/proj')).toEqual({ stdout: '', exitCode: 1 });
    }
  });
});

describe('render — returned envelope shape', () => {
  it('when the command fails with only string stdout, should return that stdout with exit code one', () => {
    // given: execFileSync throwing string stdout without a numeric status
    // when: execPeaks catches the failure
    // then: the stdout is preserved and the exit code defaults to one
    execFileSyncMock.mockImplementation(() => {
      throw thrownError({ stdout: 'only-out' });
    });

    const result = execPeaks(['status'], '/tmp/proj');
    expect(result).toEqual({ stdout: 'only-out', exitCode: 1 });
    expect(Object.keys(result).sort()).toEqual(['exitCode', 'stdout']);
  });
});
