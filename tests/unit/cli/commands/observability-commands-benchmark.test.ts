// tests/unit/cli/commands/observability-commands-benchmark.test.ts
//
// Branch coverage for the benchmark command group: freeze bounds and policy
// resolution, measure window forwarding, after-window policy/since handling,
// and every failure-code next-action family (including non-benchmark errors).

import { Command } from 'commander';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import { cleanupRoots, makeRoot, seedStream } from '../../observability/first-pass-fixture.js';
import { keyEvents } from '../../observability/benchmark-fixture.js';

const policyControl = vi.hoisted(() => ({
  mode: 'real' as 'real' | 'invalid' | 'boom' | 'instant',
  instant: '2026-11-01T00:00:00Z'
}));

vi.mock(
  '../../../../src/services/observability/policy-commit-instant.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/observability/policy-commit-instant.js')
      >();
    return {
      ...actual,
      policyCommitInstant: (projectRoot: string, policy: string): string | null => {
        if (policyControl.mode === 'invalid') {
          throw new actual.PolicyCommitError(
            'POLICY_COMMIT_INVALID_INSTANT',
            'policy commit time is malformed'
          );
        }
        if (policyControl.mode === 'boom') throw new Error('unexpected git failure');
        if (policyControl.mode === 'instant') return policyControl.instant;
        return actual.policyCommitInstant(projectRoot, policy);
      }
    };
  }
);

import { registerBenchmarkCommands } from '../../../../src/cli/commands/observability-commands-benchmark.js';

declareDimensions('tests/unit/cli/commands/observability-commands-benchmark.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const DEFAULT_NEXT_ACTIONS = [
  'Verify the benchmark id, the window bounds and the measurement paths.'
];

type Envelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

let root = '';
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  root = makeRoot();
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  policyControl.mode = 'real';
  policyControl.instant = '2026-11-01T00:00:00Z';
  withEnv('PEAKS_CALLER_ID', undefined);
  withEnv('CLAUDE_CODE_SESSION_ID', undefined);
  withEnv('HOME', root);
  withEnv('USERPROFILE', root);
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupRoots();
});

async function runBenchmark(
  args: readonly string[],
  json = true
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const observability = program.command('observability');
  registerBenchmarkCommands(observability, io);
  await program.parseAsync(['observability', 'benchmark', ...args, ...(json ? ['--json'] : [])], {
    from: 'user'
  });
  return {
    stdout: captured.text(),
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function envelopeOf(stdout: string): Envelope {
  return JSON.parse(stdout) as Envelope;
}

function errorOf(stderr: string): Envelope {
  return JSON.parse(stderr.trim()) as Envelope;
}

async function freezeFifty(id: string, extra: readonly string[] = []): Promise<void> {
  seedStream(root, keyEvents({ count: 50 }));
  const run = await runBenchmark(['freeze', '--id', id, '--project', root, ...extra]);
  expect(run.exitCode).toBe(0);
}

describe('behavior — freeze window bounds and policy resolution', () => {
  it('when --from and --to are passed, should normalise the bounds in the artifact window', async () => {
    // given: fifty keys across November and explicit date-only bounds
    // when: freeze runs with both bounds
    // then: the stored window carries the normalised UTC instants
    seedStream(root, keyEvents({ count: 50 }));

    const run = await runBenchmark([
      'freeze',
      '--id',
      'bench-bounds',
      '--from',
      '2026-11-01',
      '--to',
      '2026-12-20',
      '--project',
      root
    ]);

    expect(run.exitCode).toBe(0);
    const envelope = envelopeOf(run.stdout);
    const benchmark = envelope.data['benchmark'] as { window: Record<string, unknown> };
    expect(benchmark.window).toEqual({
      from: '2026-11-01T00:00:00Z',
      to: '2026-12-20T00:00:00Z'
    });
  });

  it('when --to-policy resolves to an instant, should end the window at that instant', async () => {
    // given: a policy resolver returning a fixed instant
    // when: freeze uses --to-policy
    // then: the artifact window end is that instant and the freeze succeeds
    policyControl.mode = 'instant';
    policyControl.instant = '2026-11-15T00:00:00Z';
    seedStream(root, keyEvents({ count: 50 }));

    const run = await runBenchmark([
      'freeze',
      '--id',
      'bench-policy-instant',
      '--to-policy',
      '.peaks/policy/rd-dispatch.md',
      '--project',
      root
    ]);

    expect(run.exitCode).toBe(0);
    const benchmark = envelopeOf(run.stdout).data['benchmark'] as {
      window: Record<string, unknown>;
    };
    expect(benchmark.window['to']).toBe('2026-11-15T00:00:00Z');
  });

  it('when the policy instant is malformed, should map it to BENCHMARK_INVALID_WINDOW_BOUND', async () => {
    // given: the policy resolver throws its typed instant error
    // when: freeze uses --to-policy
    // then: the failure names the invalid bound and gives both remediation actions
    policyControl.mode = 'invalid';

    const run = await runBenchmark([
      'freeze',
      '--id',
      'bench-policy-bad-instant',
      '--to-policy',
      '.peaks/policy/rd-dispatch.md',
      '--project',
      root
    ]);

    expect(run.exitCode).toBe(1);
    expect(errorOf(run.stdout)).toMatchObject({
      ok: false,
      code: 'BENCHMARK_INVALID_WINDOW_BOUND',
      message: 'policy commit time is malformed'
    });
    const nextActions = errorOf(run.stdout).nextActions;
    expect(nextActions).toHaveLength(2);
    expect(nextActions[0]).toContain('Pass --from/--to as ISO 8601');
    expect(nextActions[1]).toContain('--to-policy');
  });

  it('when the policy resolver throws an unexpected error, should rethrow it as a command failure', async () => {
    // given: the policy resolver throws a plain Error
    // when: freeze uses --to-policy
    // then: the failure falls back to the default command-failure code and actions
    policyControl.mode = 'boom';

    const run = await runBenchmark([
      'freeze',
      '--id',
      'bench-policy-boom',
      '--to-policy',
      '.peaks/policy/rd-dispatch.md',
      '--project',
      root
    ]);

    expect(run.exitCode).toBe(1);
    expect(errorOf(run.stdout)).toMatchObject({
      ok: false,
      code: 'BENCHMARK_COMMAND_FAILED',
      message: 'unexpected git failure'
    });
    expect(errorOf(run.stdout).nextActions).toEqual(DEFAULT_NEXT_ACTIONS);
  });

  it('when the benchmark id is unsafe, should use the default next actions for an unlisted benchmark code', async () => {
    // given: a traversal-looking benchmark id
    // when: freeze runs
    // then: the invalid-id code falls through the switch to the default actions
    seedStream(root, keyEvents({ count: 50 }));

    const run = await runBenchmark(['freeze', '--id', '../bad', '--project', root]);

    expect(run.exitCode).toBe(1);
    expect(errorOf(run.stdout)).toMatchObject({ ok: false, code: 'BENCHMARK_INVALID_ID' });
    expect(errorOf(run.stdout).nextActions).toEqual(DEFAULT_NEXT_ACTIONS);
  });

  it('when the artifact directory is blocked by a file, should report a non-benchmark failure', async () => {
    // given: the benchmark artifact directory path is a regular file
    // when: freeze tries to write its artifact
    // then: the unexpected filesystem error becomes BENCHMARK_COMMAND_FAILED
    seedStream(root, keyEvents({ count: 50 }));
    mkdirSync(join(root, '.peaks', 'observability'), { recursive: true });
    writeFileSync(join(root, '.peaks', 'observability', 'benchmarks'), 'blocked', 'utf8');

    const run = await runBenchmark(['freeze', '--id', 'bench-blocked', '--project', root]);

    expect(run.exitCode).toBe(1);
    expect(errorOf(run.stdout)).toMatchObject({
      ok: false,
      code: 'BENCHMARK_COMMAND_FAILED',
      data: { projectRoot: root }
    });
    expect(errorOf(run.stdout).nextActions).toEqual(DEFAULT_NEXT_ACTIONS);
  });
});

describe('integration — measure window forwarding and failures', () => {
  it('when measure is given --from and --to, should forward both into the measurement window', async () => {
    // given: a frozen benchmark over fifty keys
    // when: measure runs with explicit bounds and phase before
    // then: the record carries the supplied window and phase
    await freezeFifty('bench-measure-bounds');

    const run = await runBenchmark([
      'measure',
      '--benchmark',
      'bench-measure-bounds',
      '--phase',
      'before',
      '--from',
      '2026-11-01T00:00:00Z',
      '--to',
      '2026-12-20T00:00:00Z',
      '--project',
      root
    ]);

    expect(run.exitCode).toBe(0);
    const measurement = envelopeOf(run.stdout).data['measurement'] as {
      phase: string;
      window: Record<string, unknown>;
      counts: { measuredKeys: number };
    };
    expect(measurement.phase).toBe('before');
    expect(measurement.window).toEqual({
      from: '2026-11-01T00:00:00Z',
      to: '2026-12-20T00:00:00Z'
    });
    expect(measurement.counts.measuredKeys).toBe(50);
  });

  it('when the benchmark artifact is missing, should fail measure with BENCHMARK_NOT_FOUND and default actions', async () => {
    // given: no frozen benchmark in the project
    // when: measure runs
    // then: the failure uses the not-found code and default next actions
    const run = await runBenchmark([
      'measure',
      '--benchmark',
      'missing-bench',
      '--phase',
      'after',
      '--project',
      root
    ]);

    expect(run.exitCode).toBe(1);
    expect(errorOf(run.stdout)).toMatchObject({ ok: false, code: 'BENCHMARK_NOT_FOUND' });
    expect(errorOf(run.stdout).nextActions).toEqual(DEFAULT_NEXT_ACTIONS);
  });

  it('when freeze and measure succeed, should add derived statistics to both envelopes without storing them', async () => {
    // given: fifty passing keys in the project stream
    // when: freeze runs and then measure runs in the before phase
    // then: both envelopes carry statistics while the stored files keep only their original fields
    seedStream(root, keyEvents({ count: 50 }));
    const freezeRun = await runBenchmark(['freeze', '--id', 'bench-stats', '--project', root]);
    expect(freezeRun.exitCode).toBe(0);
    const freezeData = envelopeOf(freezeRun.stdout).data;
    const freezeStats = freezeData['statistics'] as {
      evaluation: { keys: number; score: number };
      holdout: { keys: number };
      sampleAdequacy: { adequate: boolean };
      limitations: string[];
    };
    expect(freezeStats.evaluation.keys).toBe(40);
    expect(freezeStats.evaluation.score).toBe(10);
    expect(freezeStats.holdout.keys).toBe(10);
    expect(freezeStats.sampleAdequacy.adequate).toBe(true);
    expect(freezeStats.limitations).toEqual([
      'no-replay: before and after are different time windows/key sets, not paired replay'
    ]);
    const storedArtifact = JSON.parse(
      readFileSync(join(root, '.peaks', 'observability', 'benchmarks', 'bench-stats.json'), 'utf8')
    ) as Record<string, unknown>;
    expect(storedArtifact['statistics']).toBeUndefined();

    const measureRun = await runBenchmark([
      'measure',
      '--benchmark',
      'bench-stats',
      '--phase',
      'before',
      '--project',
      root
    ]);
    expect(measureRun.exitCode).toBe(0);
    const measureData = envelopeOf(measureRun.stdout).data;
    const measureStats = measureData['statistics'] as {
      evaluation: { keys: number; firstPassRate: number };
      unmeasured: { keys: number; events: number; share: number };
    };
    expect(measureStats.evaluation.keys).toBe(40);
    expect(measureStats.evaluation.firstPassRate).toBe(1);
    expect(measureStats.unmeasured).toEqual({ keys: 0, events: 0, share: 0 });
    const storedMeasurement = JSON.parse(
      readFileSync(measureData['measurementPath'] as string, 'utf8')
    ) as Record<string, unknown>;
    expect(storedMeasurement['statistics']).toBeUndefined();
  });

  it('when measure fails without --json, should print the code and action lines to stderr', async () => {
    // given: no frozen benchmark and plain output mode
    // when: measure runs
    // then: stderr names the code and default action while stdout stays empty
    const run = await runBenchmark(
      ['measure', '--benchmark', 'missing-plain', '--phase', 'after', '--project', root],
      false
    );

    expect(run.exitCode).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('BENCHMARK_NOT_FOUND:');
    expect(run.stderr).toContain(`- ${DEFAULT_NEXT_ACTIONS[0]}`);
  });
});

describe('render — after-window success, policy failures and missing benchmark', () => {
  it('when --policy resolves an instant and --since is absent, should report readiness from the policy start', async () => {
    // given: a frozen benchmark, a policy resolver returning an instant and no --since
    // when: after-window runs with --policy
    // then: the probe succeeds and its window starts at the resolved instant
    await freezeFifty('bench-after-policy');
    policyControl.mode = 'instant';
    policyControl.instant = '2026-11-01T00:00:00Z';

    const run = await runBenchmark([
      'after-window',
      '--benchmark',
      'bench-after-policy',
      '--policy',
      'custom/policy.md',
      '--project',
      root
    ]);

    expect(run.exitCode).toBe(0);
    const envelope = envelopeOf(run.stdout);
    expect(envelope.ok).toBe(true);
    expect(envelope.data['benchmarkId']).toBe('bench-after-policy');
    expect(envelope.data['window']).toMatchObject({ from: '2026-11-01T00:00:00Z' });
  });

  it('when the default policy has no landing commit, should fail with AFTER_WINDOW_POLICY_NOT_COMMITTED', async () => {
    // given: a frozen benchmark in a non-git temp project
    // when: after-window runs without --since or --policy
    // then: it exits 1 with the not-committed code and the since hint
    await freezeFifty('bench-after-no-commit');

    const run = await runBenchmark([
      'after-window',
      '--benchmark',
      'bench-after-no-commit',
      '--project',
      root
    ]);

    expect(run.exitCode).toBe(1);
    const error = errorOf(run.stdout);
    expect(error).toMatchObject({ ok: false, code: 'AFTER_WINDOW_POLICY_NOT_COMMITTED' });
    expect(error.nextActions).toEqual([
      'Pass --since <iso> with the UTC instant the policy landed.'
    ]);
  });

  it('when the benchmark is missing, should fail after-window with BENCHMARK_NOT_FOUND and verification actions', async () => {
    // given: no frozen benchmark in the project
    // when: after-window runs
    // then: the benchmark error code is preserved and the general action is returned
    const run = await runBenchmark([
      'after-window',
      '--benchmark',
      'missing-after',
      '--project',
      root
    ]);

    expect(run.exitCode).toBe(1);
    const error = errorOf(run.stdout);
    expect(error).toMatchObject({ ok: false, code: 'BENCHMARK_NOT_FOUND' });
    expect(error.nextActions).toEqual(['Verify the benchmark id and the policy path.']);
  });

  it('when the policy resolver throws unexpectedly, should fail after-window with BENCHMARK_COMMAND_FAILED', async () => {
    // given: a frozen benchmark and a policy resolver throwing a plain Error
    // when: after-window runs with --policy and no --since
    // then: the code falls back to the command-failure code and general action
    await freezeFifty('bench-after-boom');
    policyControl.mode = 'boom';

    const run = await runBenchmark([
      'after-window',
      '--benchmark',
      'bench-after-boom',
      '--policy',
      'custom/policy.md',
      '--project',
      root
    ]);

    expect(run.exitCode).toBe(1);
    const error = errorOf(run.stdout);
    expect(error).toMatchObject({
      ok: false,
      code: 'BENCHMARK_COMMAND_FAILED',
      message: 'unexpected git failure'
    });
    expect(error.nextActions).toEqual(['Verify the benchmark id and the policy path.']);
  });
});
