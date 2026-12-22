// tests/unit/cli/commands/test-command-run-helpers.test.ts
//
// `peaks test` action helpers: failure emission, the clear-cache short
// circuit, framework resolution and runner result reporting. Streams are
// captured at the process write seam; the cache detector is mocked.
//
// Dimensions covered: behavior, render, integration, a11y.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const control = vi.hoisted(() => ({
  clearResult: { removed: 0 } as { removed: number },
  detected: null as 'jest' | 'vitest' | 'mocha' | null
}));

vi.mock('../../../../src/services/test-cache/test-cache-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/test-cache/test-cache-service.js')
    >();
  return {
    ...actual,
    clearTestCache: () => control.clearResult,
    detectTestFramework: () => control.detected
  };
});

import {
  clearCacheAndReport,
  emitTestFailure,
  reportRunResult,
  resolveFramework,
  type TestOptions
} from '../../../../src/cli/commands/test-command-run-helpers.js';

declareDimensions('tests/unit/cli/commands/test-command-run-helpers.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

function spyStd(): { out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
    out.push(String(chunk));
    return true;
  }) as never);
  vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
    err.push(String(chunk));
    return true;
  }) as never);
  return { out, err };
}

let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.clearResult = { removed: 0 };
  control.detected = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
});

describe('(render) emitTestFailure', () => {
  it('when json is requested, should write the error object to stdout and set exit 1', () => {
    // given: a failure message and json true
    // when: emitTestFailure runs
    // then: stdout holds one JSON line and stderr stays empty
    const { out, err } = spyStd();

    emitTestFailure({ json: true }, 'boom');

    expect(out.join('')).toBe(`${JSON.stringify({ ok: false, error: 'boom' })}\n`);
    expect(err.join('')).toBe('');
    expect(process.exitCode).toBe(1);
  });

  it('when json is not requested, should write the message to stderr and set exit 1', () => {
    // given: a failure message without json
    // when: emitTestFailure runs
    // then: stderr holds the message line and stdout stays empty
    const { out, err } = spyStd();

    emitTestFailure({}, 'runner refused');

    expect(out.join('')).toBe('');
    expect(err.join('')).toBe('runner refused\n');
    expect(process.exitCode).toBe(1);
  });
});

describe('(render) clearCacheAndReport', () => {
  it('when json is requested, should report the removed count in a JSON envelope', () => {
    // given: the cache clearing three files and json true
    // when: clearCacheAndReport runs
    // then: stdout carries the cleared envelope and exit code is untouched
    control.clearResult = { removed: 3 };
    const { out, err } = spyStd();

    clearCacheAndReport({ json: true }, '/tmp/project');

    expect(out.join('')).toBe(
      `${JSON.stringify({
        ok: true,
        data: { cleared: true, removed: 3, dir: '.peaks/_runtime/test-cache/' }
      })}\n`
    );
    expect(err.join('')).toBe('');
    expect(process.exitCode).toBe(0);
  });

  it('when json is not requested, should report the removed count as a line', () => {
    // given: the cache clearing zero files and human output
    // when: clearCacheAndReport runs
    // then: stdout prints the human summary line
    const { out, err } = spyStd();

    clearCacheAndReport({}, '/tmp/project');

    expect(out.join('')).toBe('cleared 0 cache file(s) from .peaks/_runtime/test-cache/\n');
    expect(err.join('')).toBe('');
  });
});

describe('(behavior) resolveFramework', () => {
  it('when an explicit valid framework is passed, should return it without detection', () => {
    // given: --framework vitest and no detected framework
    // when: resolveFramework runs
    // then: vitest is returned and nothing is printed
    const { out, err } = spyStd();

    const framework = resolveFramework({ framework: 'vitest' }, '/tmp/project');

    expect(framework).toBe('vitest');
    expect(out.join('')).toBe('');
    expect(err.join('')).toBe('');
    expect(process.exitCode).toBe(0);
  });

  it('when an explicit unknown framework is passed, should refuse with INVALID_FRAMEWORK', () => {
    // given: --framework nope and json true
    // when: resolveFramework runs
    // then: null is returned with the JSON failure and exit code 1
    const { out, err } = spyStd();

    const framework = resolveFramework({ framework: 'nope', json: true }, '/tmp/project');

    expect(framework).toBeNull();
    const parsed = JSON.parse(out.join('')) as { ok: boolean; error: string };
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toBe(
      'INVALID_FRAMEWORK: --framework must be one of jest, vitest, mocha (got "nope")'
    );
    expect(err.join('')).toBe('');
    expect(process.exitCode).toBe(1);
  });

  it('when no framework is detected, should refuse with NO_TEST_FRAMEWORK on stderr', () => {
    // given: no --framework and detection returning null
    // when: resolveFramework runs in human mode
    // then: null is returned with the refusal message on stderr
    control.detected = null;
    const { out, err } = spyStd();

    const framework = resolveFramework({}, '/tmp/project');

    expect(framework).toBeNull();
    expect(out.join('')).toBe('');
    expect(err.join('')).toContain('NO_TEST_FRAMEWORK: no supported test framework found');
    expect(process.exitCode).toBe(1);
  });

  it('when detection finds a framework, should return the detected value', () => {
    // given: no --framework and detection returning jest
    // when: resolveFramework runs
    // then: jest is returned and no failure is emitted
    control.detected = 'jest';
    const { out, err } = spyStd();

    const framework = resolveFramework({}, '/tmp/project');

    expect(framework).toBe('jest');
    expect(out.join('')).toBe('');
    expect(err.join('')).toBe('');
    expect(process.exitCode).toBe(0);
  });
});

describe('(integration) reportRunResult', () => {
  it('when the runner fails with a notice and bypassed cache, should emit the JSON envelope', () => {
    // given: exit code 1, streams, a notice, json true and noCacheResult true
    // when: reportRunResult runs
    // then: all streams are forwarded and the envelope reports bypassed
    const { out, err } = spyStd();
    const options: TestOptions = { json: true, noCacheResult: true };

    reportRunResult(options, 'vitest', ['run', '--cache'], {
      code: 1,
      stdout: 'FAIL tests\n',
      stderr: 'stderr line\n',
      notice: 'fallback notice\n'
    });

    expect(err.join('')).toBe('fallback notice\nstderr line\n');
    const lines = out.join('').split('\n');
    expect(lines[0]).toBe('FAIL tests');
    const envelope = JSON.parse(lines[1] ?? '{}') as {
      ok: boolean;
      data: Record<string, unknown>;
    };
    expect(envelope.ok).toBe(false);
    expect(envelope.data).toEqual({
      framework: 'vitest',
      argv: ['run', '--cache'],
      exitCode: 1,
      fingerprintCache: 'bypassed',
      cacheDir: '.peaks/_runtime/test-cache/'
    });
    expect(process.exitCode).toBe(1);
  });

  it('when the runner passes without json, should forward output and leave exit code alone', () => {
    // given: exit code 0, no notice and json omitted
    // when: reportRunResult runs
    // then: only runner stdout/stderr are written and no envelope is added
    const { out, err } = spyStd();

    reportRunResult({}, 'jest', ['--cache'], {
      code: 0,
      stdout: 'PASS\n',
      stderr: 'warn\n',
      notice: null
    });

    expect(out.join('')).toBe('PASS\n');
    expect(err.join('')).toBe('warn\n');
    expect(process.exitCode).toBe(0);
  });

  it('when json is requested for a passing run, should report the cache as enabled', () => {
    // given: exit code 0, no notice, json true and noCacheResult omitted
    // when: reportRunResult runs
    // then: the envelope has ok true and fingerprintCache enabled
    const { out, err } = spyStd();

    reportRunResult({ json: true }, 'mocha', ['test/'], {
      code: 0,
      stdout: '',
      stderr: '',
      notice: null
    });

    expect(err.join('')).toBe('');
    const envelope = JSON.parse(out.join('')) as {
      ok: boolean;
      data: { fingerprintCache: string; exitCode: number };
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.fingerprintCache).toBe('enabled');
    expect(envelope.data.exitCode).toBe(0);
    expect(process.exitCode).toBe(0);
  });
});
