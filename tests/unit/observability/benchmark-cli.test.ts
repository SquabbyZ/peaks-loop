// tests/unit/observability/benchmark-cli.test.ts
//
// WHY THIS FILE EXISTS. The freeze and measure services have no reader until
// the commands exist. This file drives both through the real commander tree
// over a real temp project, so the tracked artifact path, the runtime
// measurement path, the envelope keys and the refusal exit codes are measured
// end to end rather than inferred from the pure functions.
//
// Dimensions:
//   - behavior:    freeze succeeds, measure succeeds, refusals exit non-zero
//   - integration: the tracked and runtime files land where the contract says
//   - render:      the envelope carries the artifact and measurement
//   - a11y:        the insufficient-data refusal explains the window

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createProgram } from '~/src/cli/program';
import { isInsidePath } from '~/src/shared/path-utils.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../_setup/io.js';
import { cleanupRoots, makeRoot, seedStream } from './first-pass-fixture.js';
import { keyEvents } from './benchmark-fixture.js';

declareDimensions('tests/unit/observability/benchmark-cli.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

let root = '';

beforeEach(() => {
  root = makeRoot();
  process.exitCode = 0;
  withEnv('PEAKS_CALLER_ID', undefined);
  withEnv('CLAUDE_CODE_SESSION_ID', undefined);
  withEnv('HOME', root);
  withEnv('USERPROFILE', root);
});

afterEach(() => {
  process.exitCode = 0;
  cleanupRoots();
});

type Run = { envelope: Record<string, unknown>; code: number };

async function runBenchmark(args: readonly string[]): Promise<Run> {
  const { io, captured } = makeCapturedIo();
  const program = createProgram(io);
  program.exitOverride();
  await program.parseAsync(['node', 'peaks', 'observability', 'benchmark', ...args]);
  return {
    envelope: JSON.parse(captured.text()) as Record<string, unknown>,
    code: Number(process.exitCode ?? 0)
  };
}

function dataOf(envelope: Record<string, unknown>): Record<string, unknown> {
  return (envelope['data'] ?? {}) as Record<string, unknown>;
}

describe('Scenario: behavior — freeze and measure run over a real project', () => {
  it('when a stream holds fifty measured keys, should freeze a benchmark and measure an after window', async () => {
    // given: a session stream with fifty measured keys
    // when:  freeze runs and then measure runs with phase after
    // then:  both envelopes are ok and both files exist
    seedStream(root, keyEvents({ count: 50 }));

    const freeze = await runBenchmark(['freeze', '--id', 'bench-cli', '--project', root, '--json']);
    expect(freeze.code).toBe(0);
    const freezeData = dataOf(freeze.envelope);
    expect(existsSync(freezeData['artifactPath'] as string)).toBe(true);

    const measure = await runBenchmark([
      'measure',
      '--benchmark',
      'bench-cli',
      '--phase',
      'after',
      '--project',
      root,
      '--json'
    ]);
    expect(measure.code).toBe(0);
    const measureData = dataOf(measure.envelope);
    expect(existsSync(measureData['measurementPath'] as string)).toBe(true);
  });

  it('when the window holds only five keys, should refuse the freeze with insufficient-data', async () => {
    // given: a stream with five measured keys
    // when:  freeze runs
    // then:  the exit code is non-zero and the refusal names insufficient-data
    seedStream(root, keyEvents({ count: 5 }));

    const run = await runBenchmark(['freeze', '--id', 'bench-small', '--project', root, '--json']);

    expect(run.code).toBe(1);
    expect(run.envelope['ok']).toBe(false);
    expect(run.envelope['code']).toBe('BENCHMARK_INSUFFICIENT_DATA');
  });

  it('when the phase is not before or after, should refuse the measurement', async () => {
    // given: a frozen benchmark
    // when:  measure runs with an invalid phase
    // then:  the exit code is non-zero and the code names the phase
    seedStream(root, keyEvents({ count: 50 }));
    await runBenchmark(['freeze', '--id', 'bench-phase', '--project', root, '--json']);

    const run = await runBenchmark([
      'measure',
      '--benchmark',
      'bench-phase',
      '--phase',
      'sideways',
      '--project',
      root,
      '--json'
    ]);

    expect(run.code).toBe(1);
    expect(run.envelope['code']).toBe('BENCHMARK_INVALID_PHASE');
  });
});

describe('Scenario: behavior — the freeze window end cannot claim the future', () => {
  it('when --to is in the future, should refuse with the named code', async () => {
    // given: a seeded stream and a window ending in the far future
    // when:  freeze runs
    // then:  it exits non-zero with the future code
    seedStream(root, keyEvents({ count: 50 }));

    const run = await runBenchmark([
      'freeze',
      '--id',
      'bench-future',
      '--to',
      '2999-01-01',
      '--project',
      root,
      '--json'
    ]);

    expect(run.code).toBe(1);
    expect(run.envelope['code']).toBe('BENCHMARK_WINDOW_IN_FUTURE');
  });

  it('when --to and --to-policy are both passed, should refuse the conflict', async () => {
    // given: both flags naming the window end
    // when:  freeze runs
    // then:  it exits non-zero with the conflict code before resolving either
    const run = await runBenchmark([
      'freeze',
      '--id',
      'bench-conflict',
      '--to',
      '2026-11-30',
      '--to-policy',
      '.peaks/policy/rd-dispatch.md',
      '--project',
      root,
      '--json'
    ]);

    expect(run.code).toBe(1);
    expect(run.envelope['code']).toBe('BENCHMARK_WINDOW_BOUNDS_CONFLICT');
  });

  it('when --to-policy names a file with no commit, should refuse and point at --to', async () => {
    // given: a project that is not a repository
    // when:  freeze resolves the window end from a policy file
    // then:  it exits non-zero with the policy code
    seedStream(root, keyEvents({ count: 50 }));

    const run = await runBenchmark([
      'freeze',
      '--id',
      'bench-no-policy',
      '--to-policy',
      '.peaks/policy/rd-dispatch.md',
      '--project',
      root,
      '--json'
    ]);

    expect(run.code).toBe(1);
    expect(run.envelope['code']).toBe('BENCHMARK_POLICY_NOT_COMMITTED');
  });

  it('when --to-policy names a committed file, should end the window at its landing commit', async () => {
    // given: a repository whose policy file has one commit
    // when:  freeze resolves the window end from that file
    // then:  the artifact window end equals the commit's UTC instant
    seedStream(root, keyEvents({ count: 50 }));
    const policy = '.peaks/policy/rd-dispatch.md';
    mkdirSync(join(root, '.peaks', 'policy'), { recursive: true });
    writeFileSync(join(root, policy), '# policy\n', 'utf8');
    execFileSync('git', ['init'], { cwd: root, stdio: 'ignore', windowsHide: true });
    execFileSync('git', ['add', policy], { cwd: root, stdio: 'ignore', windowsHide: true });
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'policy'],
      { cwd: root, stdio: 'ignore', windowsHide: true }
    );
    const commitIso = execFileSync('git', ['log', '-1', '--format=%cI', '--', policy], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true
    })
      .toString('utf8')
      .trim();
    const expected = new Date(commitIso).toISOString().replace(/\.000Z$/, 'Z');

    const run = await runBenchmark([
      'freeze',
      '--id',
      'bench-policy',
      '--to-policy',
      policy,
      '--project',
      root,
      '--json'
    ]);
    const benchmark = dataOf(run.envelope)['benchmark'] as Record<string, unknown>;
    const window = benchmark['window'] as Record<string, unknown>;

    expect(run.code).toBe(0);
    expect(window['to']).toBe(expected);
    expect(String(benchmark['frozenAt'])).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  });
});

describe('Scenario: integration — the two write paths stay separated', () => {
  it('when freeze and measure both run, should write the artifact under .peaks/observability and the record under .peaks/_runtime', async () => {
    // given: a session stream with fifty measured keys
    // when:  freeze and measure both run
    // then:  the tracked artifact and the runtime record are in their own trees
    seedStream(root, keyEvents({ count: 50 }));
    const freeze = await runBenchmark([
      'freeze',
      '--id',
      'bench-paths',
      '--project',
      root,
      '--json'
    ]);
    const measure = await runBenchmark([
      'measure',
      '--benchmark',
      'bench-paths',
      '--phase',
      'after',
      '--project',
      root,
      '--json'
    ]);
    const artifactPath = dataOf(freeze.envelope)['artifactPath'] as string;
    const measurementPath = dataOf(measure.envelope)['measurementPath'] as string;

    expect(isInsidePath(artifactPath, join(root, '.peaks', 'observability', 'benchmarks'))).toBe(
      true
    );
    expect(isInsidePath(measurementPath, join(root, '.peaks', '_runtime'))).toBe(true);
  });
});

describe('Scenario: render — the envelopes carry the frozen artifact and the record', () => {
  it('when freeze succeeds, should print the artifact with its splits and hash', async () => {
    // given: a session stream with fifty measured keys
    // when:  freeze runs
    // then:  the envelope carries the benchmark id, evaluation and holdout counts and a hash
    seedStream(root, keyEvents({ count: 50 }));

    const run = await runBenchmark(['freeze', '--id', 'bench-render', '--project', root, '--json']);
    const data = dataOf(run.envelope);
    const benchmark = data['benchmark'] as Record<string, unknown>;
    const evaluation = benchmark['evaluation'] as Record<string, unknown>;
    const holdout = benchmark['holdout'] as Record<string, unknown>;

    expect(benchmark['benchmarkId']).toBe('bench-render');
    expect(evaluation['keysCount']).toBe(40);
    expect(holdout['keysCount']).toBe(10);
    expect(benchmark['contentHash']).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('Scenario: a11y — an insufficient window says why', () => {
  it('when freeze refuses, should name the measured-key threshold in the message', async () => {
    // given: a stream with five measured keys
    // when:  freeze runs
    // then:  the message names the measured keys and the minimum
    seedStream(root, keyEvents({ count: 5 }));

    const run = await runBenchmark(['freeze', '--id', 'bench-why', '--project', root, '--json']);

    expect(String(run.envelope['message'])).toContain('measured keys 5');
    expect(String(run.envelope['message'])).toContain('30');
  });
});

describe('Scenario: behavior — after-window reports readiness without writing', () => {
  it('when the window is insufficient, should put the verdict and next command in data', async () => {
    // given: a benchmark frozen over fifty November keys with a December end
    // when:  after-window runs with an explicit December --since
    // then:  its data names the shortfall, the overlap warning and the measure command
    seedStream(root, keyEvents({ count: 50 }));
    await runBenchmark([
      'freeze',
      '--id',
      'bench-after-cli',
      '--to',
      '2026-12-02',
      '--project',
      root,
      '--json'
    ]);

    const run = await runBenchmark([
      'after-window',
      '--benchmark',
      'bench-after-cli',
      '--since',
      '2026-12-01T00:00:00Z',
      '--project',
      root,
      '--json'
    ]);
    const data = dataOf(run.envelope);
    const counts = data['counts'] as Record<string, unknown>;

    expect(run.code).toBe(0);
    expect(run.envelope['command']).toBe('observability.benchmark.after-window');
    expect(data['ready']).toBe(false);
    expect(counts['measuredKeys']).toBe(0);
    expect(String(data['refusal'])).toContain('measured keys 0 < 30');
    expect(data['overlapWithBaseline']).toBe(true);
    expect(String((data['nextActions'] as string[])[0])).toContain('--project .');
  });

  it('when --since is malformed, should fail non-zero with the named code', async () => {
    // given: a benchmark frozen over fifty keys
    // when:  after-window receives a non-ISO --since
    // then:  it exits non-zero with the since error code
    seedStream(root, keyEvents({ count: 50 }));
    await runBenchmark(['freeze', '--id', 'bench-after-bad', '--project', root, '--json']);

    const run = await runBenchmark([
      'after-window',
      '--benchmark',
      'bench-after-bad',
      '--since',
      '12/01/2026',
      '--project',
      root,
      '--json'
    ]);

    expect(run.code).toBe(1);
    expect(run.envelope['code']).toBe('AFTER_WINDOW_INVALID_SINCE');
  });
});
