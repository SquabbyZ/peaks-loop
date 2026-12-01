// tests/unit/scripts/integration-surface-smoke.test.ts
//
// The push gate's CLI-surface smoke RUNNER (rid-544) — its exit codes and its
// selection, without running the integration suite and without the network.
//
// The runner's rule lives in `scripts/integration-surface-select.mjs` (proven
// beside this file). What is proven here is the runner's own contract: a changed
// set with no surface file exits 0 and says "no surface change"; a surface change
// selects the real surface-asserting files; and an unknown argument refuses rather
// than silently measuring nothing.
//
// `--changed` injects the changed set (so no git), and `--list` prints the
// selection without spawning vitest. Both are the runner's documented test hooks.

import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';

declareDimensions('tests/unit/scripts/integration-surface-smoke.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const RUNNER_REL = join('scripts', 'integration-surface-smoke.mjs');
const DISPATCH_FILE = 'tests/integration/adapter-dispatch-capability-e2e.test.ts';
const HOOKS_FILE = 'tests/integration/adapter-hooks-statusline-e2e.test.ts';

type RunResult = { code: number; stdout: string; stderr: string };

function runRunner(args: readonly string[]): RunResult {
  const env = { ...process.env, PEAKS_PUSH_REFS: '' };
  const spawned = spawnSync(process.execPath, [join(REPO_ROOT, RUNNER_REL), ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    windowsHide: true,
    env
  });
  if (spawned.error !== undefined) throw spawned.error;
  return {
    code: spawned.status ?? 1,
    stdout: spawned.stdout ?? '',
    stderr: spawned.stderr ?? ''
  };
}

describe('Scenario: behavior — a diff with no surface file is a green with a reason', () => {
  it(
    'when the changed set is docs-only, should exit 0 and say no surface change',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // given: a changed set that touches no CLI or integration file
      // when: the smoke runner classifies it
      // then: it exits 0, prints the reason, and runs no tests
      const result = runRunner(['--changed', 'docs/guide.md,README.md']);

      expect(result.code, result.stderr).toBe(0);
      expect(result.stderr).toContain('no surface change');
      expect(result.stderr).toContain('0 integration tests run');
      expect(result.stdout).toBe('');
    }
  );

  it(
    'when the changed set is empty, should exit 0 and say no surface change',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // given: an empty changed set injected explicitly
      // when: the smoke runner classifies it
      // then: it does not fall through to a suite run
      const result = runRunner(['--changed', '']);

      expect(result.code, result.stderr).toBe(0);
      expect(result.stderr).toContain('no surface change');
    }
  );
});

describe('Scenario: integration — a surface change selects the real assertion files', () => {
  it(
    'when src/cli changes, should select both real surface-asserting files',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // given: a changed file under src/cli/
      // when: the smoke runner lists its selection
      // then: both integration files that assert `Usage: peaks` are named
      const result = runRunner(['--changed', 'src/cli/commands/example.ts', '--list']);

      expect(result.code, result.stderr).toBe(0);
      const selected = result.stdout.split('\n').filter((line) => line !== '');
      expect(selected).toContain(DISPATCH_FILE);
      expect(selected).toContain(HOOKS_FILE);
      expect(selected.every((file) => file.startsWith('tests/integration/'))).toBe(true);
    }
  );

  it(
    'when an integration test changes, should trigger the same surface subset',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // given: a changed file under tests/integration/
      // when: the smoke runner lists its selection
      // then: the trigger fires, exactly as it does for a src/cli change
      const result = runRunner(['--changed', 'tests/integration/other.test.ts', '--list']);

      expect(result.code, result.stderr).toBe(0);
      expect(result.stderr).toContain('surface change');
      expect(result.stdout).toContain(DISPATCH_FILE);
    }
  );

  it(
    'when the listing path runs, should not spawn the integration suite',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // given: a surface change and the diagnostic listing mode
      // when: the runner exits
      // then: only the selection is printed, with no vitest report
      const result = runRunner(['--changed', 'src/cli/index.ts', '--list']);

      expect(result.stdout).not.toContain('Test Files');
      expect(result.stderr).not.toContain('RUN  v');
    }
  );
});

describe('Scenario: render — the runner prints the selection it will run', () => {
  it(
    'when a surface change is selected, should name the count and each file',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // given: a changed file under src/cli/
      // when: the smoke runner reports its plan
      // then: the stderr says how many files and lists them
      const result = runRunner(['--changed', 'src/cli/index.ts', '--list']);

      expect(result.code, result.stderr).toBe(0);
      expect(result.stderr).toMatch(/surface change — running \d+ integration file\(s\)/);
      expect(result.stderr).toContain(`* ${DISPATCH_FILE}`);
    }
  );
});

describe('Scenario: a11y — an unusable invocation refuses instead of passing', () => {
  it(
    'when an unknown argument is supplied, should exit 1 and name it',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // given: an argument the runner does not accept
      // when: the runner starts
      // then: it refuses loudly — a typo must never read as a green leg
      const result = runRunner(['--unknown-flag']);

      expect(result.code, result.stderr).toBe(1);
      expect(result.stderr).toContain('unknown argument: --unknown-flag');
    }
  );

  it(
    'when --changed is supplied without a value, should exit 1 and say what is missing',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // given: `--changed` with no following value
      // when: the runner parses its arguments
      // then: it refuses rather than treating an empty set as measured
      const result = runRunner(['--changed']);

      expect(result.code, result.stderr).toBe(1);
      expect(result.stderr).toContain('--changed requires a value');
    }
  );
});
