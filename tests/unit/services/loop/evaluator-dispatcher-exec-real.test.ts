// tests/unit/services/loop/evaluator-dispatcher-exec-real.test.ts
//
// Real-subprocess coverage for execPeaks: success stdout/exitCode, a failing
// process that still writes stdout, and an unspawnable binary degrading to the
// error envelope instead of throwing.
//
// Dimensions covered: behavior, integration, render.
// Omitted:
//   a11y — the seam authors no user-facing text; it only captures stdout and
//          the numeric exit code.

import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../../_setup/subprocess-timeouts.js';
import { execPeaks } from '../../../../src/services/loop/evaluator-dispatcher-exec.js';

declareDimensions(
  'tests/unit/services/loop/evaluator-dispatcher-exec-real.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'no user-facing text is authored here; only stdout and exit code are returned'
    }
  ]
);

describe('integration — real subprocess outcomes', () => {
  it(
    'when a real binary writes stdout and exits zero, should return its stdout and exit code zero',
    () => {
      // given: node running an inline script that writes hello-real
      // when: execPeaks runs with node as the peaks binary
      // then: stdout is captured and exitCode is zero
      const result = execPeaks(
        ['-e', 'process.stdout.write("hello-real")'],
        tmpdir(),
        process.execPath
      );

      expect(result).toEqual({ stdout: 'hello-real', exitCode: 0 });
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when a real binary writes stdout then exits non-zero, should return the partial stdout and code',
    () => {
      // given: node writing partial-real then exiting with code 3
      // when: execPeaks runs with node as the peaks binary
      // then: the error envelope carries the partial stdout and exitCode 3
      const result = execPeaks(
        ['-e', 'process.stdout.write("partial-real"); process.exit(3)'],
        tmpdir(),
        process.execPath
      );

      expect(result).toEqual({ stdout: 'partial-real', exitCode: 3 });
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when the binary cannot be spawned, should degrade to empty stdout and exit code one',
    () => {
      // given: a non-existent executable path
      // when: execPeaks attempts to run it
      // then: the failure is caught and returned as an empty degraded envelope
      const missing = join(tmpdir(), `peaks-missing-bin-${process.pid}-${Date.now()}`);
      const result = execPeaks(['status'], tmpdir(), missing);

      expect(result).toEqual({ stdout: '', exitCode: 1 });
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});

describe('render — degraded result shape', () => {
  it(
    'when a real failing command emits no stdout, should return an empty string stdout and nonzero code',
    () => {
      // given: node exiting with code 5 without writing anything
      // when: execPeaks runs with node as the peaks binary
      // then: the envelope has an empty stdout and exitCode 5
      const result = execPeaks(['-e', 'process.exit(5)'], tmpdir(), process.execPath);

      expect(Object.keys(result).sort()).toEqual(['exitCode', 'stdout']);
      expect(result).toEqual({ stdout: '', exitCode: 5 });
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});
