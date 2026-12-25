// tests/unit/lint/eslint-leg-concurrency.test.ts
//
// P1-3 latency: the baseline generator's eslint leg runs batches with bounded async
// concurrency (`PEAKS_BASELINE_ESLINT_CONCURRENCY`, integer 1..4, default 2) while
// keeping the sequential run's result order, flags and error handling. These arms
// exercise the scheduler and batch runner with injected workers/executors, so no
// real eslint process or full-scope baseline is launched here.
//
// Dimensions covered:
//   - integration: env-var parsing boundary for the concurrency knob
//   - behavior:    bounded in-flight batches, order-independent assembly, fail-closed errors
//   - render:      captured eslint stdout returned and parsed unchanged
//   - a11y:        original error object/message propagated when a batch has no usable stdout

import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { REPO_ROOT } from '../standards/_file-size-cap-scan.js';

declareDimensions('tests/unit/lint/eslint-leg-concurrency.test.ts', [
  'integration',
  'behavior',
  'render',
  'a11y'
]);

const LEG_URL = pathToFileURL(join(REPO_ROOT, '.husky', 'baseline', 'eslint-leg.mjs')).href;
const ENV_KEY = 'PEAKS_BASELINE_ESLINT_CONCURRENCY';

type ExecCall = {
  cmd: string;
  args: readonly string[];
  opts: Record<string, unknown>;
};
type ExecResult = { stdout: string };
type Exec = (
  cmd: string,
  args: readonly string[],
  opts: Record<string, unknown>
) => Promise<ExecResult>;
type Scheduler = <T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
) => Promise<R[]>;
type EslintLegModule = {
  eslintConcurrency(raw?: string): number;
  runBatchesBounded: Scheduler;
  runEslintBatch(batch: readonly string[], run: Exec): Promise<string>;
};

async function loadLeg(): Promise<EslintLegModule> {
  return (await import(LEG_URL)) as EslintLegModule;
}

function withoutEnv(body: () => void): void {
  const previous = process.env[ENV_KEY];
  delete process.env[ENV_KEY];
  try {
    body();
  } finally {
    if (previous === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = previous;
  }
}

function withEnv(value: string, body: () => void): void {
  const previous = process.env[ENV_KEY];
  process.env[ENV_KEY] = value;
  try {
    body();
  } finally {
    if (previous === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = previous;
  }
}

describe('Scenario: integration — concurrency environment boundary', () => {
  it('when PEAKS_BASELINE_ESLINT_CONCURRENCY is unset or invalid, should default to 2', async () => {
    // given: explicit invalid values and an unset process env var
    // when: the concurrency parser reads them
    // then: every invalid value falls back to 2
    const { eslintConcurrency } = await loadLeg();
    for (const raw of [undefined, '', '0', '5', 'abc', '2.5']) {
      expect(eslintConcurrency(raw), String(raw)).toBe(2);
    }
    withoutEnv(() => expect(eslintConcurrency()).toBe(2));
  });

  it('when PEAKS_BASELINE_ESLINT_CONCURRENCY is an integer 1..4, should accept it', async () => {
    // given: the four valid integer values inside the range
    // when: the concurrency parser reads each value, once from the env default
    // then: each valid value is returned unchanged
    const { eslintConcurrency } = await loadLeg();
    for (const raw of ['1', '2', '3', '4']) {
      expect(eslintConcurrency(raw), raw).toBe(Number(raw));
    }
    withEnv('3', () => expect(eslintConcurrency()).toBe(3));
  });
});

describe('Scenario: behavior — bounded batch scheduling and fail-closed execution', () => {
  it('when batches finish out of order, should keep input order and stay within concurrency', async () => {
    // given: seven batches whose later items finish first
    // when: the scheduler runs them with concurrency 2
    // then: results match input order, peak concurrency is 2, and every item runs once
    const { runBatchesBounded } = await loadLeg();
    const items = ['b0', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6'];
    const delays = [30, 5, 20, 10, 25, 5, 15];
    const seen: string[] = [];
    let active = 0;
    let peak = 0;
    const results = await runBatchesBounded(items, 2, async (item) => {
      const index = Number(item.slice(1));
      active += 1;
      peak = Math.max(peak, active);
      seen.push(item);
      await new Promise((resolve) => setTimeout(resolve, delays[index] ?? 0));
      active -= 1;
      return `result:${item}`;
    });
    expect(results).toEqual(items.map((item) => `result:${item}`));
    expect(peak).toBe(2);
    expect([...seen].sort()).toEqual([...items].sort());
  });

  it('when a worker rejects, should reject and stop dispatching new batches', async () => {
    // given: four batches at concurrency 2, with the second batch failing
    // when: the scheduler runs them
    // then: the run rejects with that error and no later batch starts
    const { runBatchesBounded } = await loadLeg();
    const failure = new Error('batch b failed');
    const started: string[] = [];
    let releaseFirst: () => void = () => {};
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const run = runBatchesBounded(['a', 'b', 'c', 'd'], 2, async (item) => {
      started.push(item);
      if (item === 'b') throw failure;
      await firstGate;
      return item;
    });
    await expect(run).rejects.toBe(failure);
    releaseFirst();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(started).toEqual(['a', 'b']);
  });

  it('when eslint exits non-zero with JSON stdout, should use stdout as the batch output', async () => {
    // given: an eslint invocation that rejects with stdout and records its arguments
    // when: runEslintBatch executes two files
    // then: stdout is returned and the command, flags and options match the baseline run
    const { runEslintBatch } = await loadLeg();
    const calls: ExecCall[] = [];
    const stdout = '[{"filePath":"a.ts","messages":[]}]';
    const run: Exec = async (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      throw Object.assign(new Error('eslint exited with code 1'), { stdout });
    };
    const result = await runEslintBatch(['a.ts', 'b.ts'], run);
    expect(result).toBe(stdout);
    expect(calls).toEqual([
      {
        cmd: 'node',
        args: [
          'node_modules/eslint/bin/eslint.js',
          '--config',
          'config/eslint/.peaks-rules.cjs',
          '--no-ignore',
          '--format',
          'json',
          'a.ts',
          'b.ts'
        ],
        opts: {
          cwd: REPO_ROOT.split('\\').join('/'),
          encoding: 'utf8',
          maxBuffer: 512 * 1024 * 1024,
          windowsHide: true
        }
      }
    ]);
  });
});

describe('Scenario: render — batch output stays verbatim', () => {
  it('when a batch succeeds, should return its stdout unchanged', async () => {
    // given: a successful eslint invocation producing JSON output
    // when: runEslintBatch executes the batch
    // then: the captured stdout is returned verbatim
    const { runEslintBatch } = await loadLeg();
    const stdout = '[{"filePath":"src/a.ts","messages":[]}]\n';
    const run: Exec = async () => ({ stdout });
    await expect(runEslintBatch(['src/a.ts'], run)).resolves.toBe(stdout);
  });
});

describe('Scenario: a11y — propagated failure messages', () => {
  it('when a batch fails with no usable stdout, should propagate the original error', async () => {
    // given: failed eslint invocations with missing stdout and empty stdout
    // when: runEslintBatch executes a batch for each one
    // then: each original error object is propagated unchanged
    const { runEslintBatch } = await loadLeg();
    const missing = new Error('spawn ENOENT');
    const empty = Object.assign(new Error('eslint crashed'), { stdout: '' });
    await expect(
      runEslintBatch(['a.ts'], async () => {
        throw missing;
      })
    ).rejects.toBe(missing);
    await expect(
      runEslintBatch(['a.ts'], async () => {
        throw empty;
      })
    ).rejects.toBe(empty);
  });
});
