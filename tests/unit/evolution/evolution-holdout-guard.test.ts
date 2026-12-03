// tests/unit/evolution/evolution-holdout-guard.test.ts
//
// WHY THIS FILE EXISTS. The independent evaluator is an LLM-side score, so a
// policy can improve every key it was tuned on while the held-out tail drifts
// down. The holdout guard is a deterministic counterweight: a drop beyond the
// frozen threshold forces `revert` regardless of the evaluator's score, a
// small holdout is advisory rather than a pass, and an evaluation without a
// holdout record keeps the legacy path.
//
// Dimensions:
//   - behavior:    regression, steady, advisory and not-supplied verdicts
//   - render:      the holdoutGuard block and the warning text
//   - integration: the real benchmark and measurement records on disk
//   - a11y:        OMITTED — the command prints a JSON envelope, no surface

import { readFileSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { evaluateHoldoutGuard } from '~/src/services/evolution/evolution-holdout-guard.js';
import { freezeBenchmark } from '~/src/services/observability/benchmark-artifact.js';
import { hashWithoutField } from '~/src/services/observability/benchmark-hash.js';
import { measureBenchmark } from '~/src/services/observability/benchmark-measurement.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { withEnv } from '../_setup/io.js';
import { benchmarkStream } from '../observability/benchmark-fixture.js';
import { cleanupRoots } from '../observability/first-pass-fixture.js';
import {
  DEC_FROM,
  DEC_START_MS,
  DEC_TO,
  dataOf,
  proposalOf,
  runEvolution,
  setupMeasurement,
  type MeasurementSetup
} from './measured-fixture.js';

declareDimensions(
  'tests/unit/evolution/evolution-holdout-guard.test.ts',
  ['behavior', 'render', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'the command emits a JSON envelope and an exit code; it renders no human surface'
    }
  ]
);

beforeEach(() => {
  process.exitCode = 0;
  withEnv('PEAKS_CALLER_ID', undefined);
  withEnv('CLAUDE_CODE_SESSION_ID', undefined);
});

afterEach(() => {
  process.exitCode = 0;
  cleanupRoots();
});

async function proposeLegacy(setup: MeasurementSetup): Promise<string> {
  const run = await runEvolution(
    [
      'propose',
      '--target',
      'loop:loop-1',
      '--dimension',
      'clarity',
      '--before-score',
      '5',
      '--after-score',
      '8',
      '--author',
      'author-1'
    ],
    setup.root
  );
  return String(proposalOf(run.envelope)['id']);
}

async function evaluate(
  setup: MeasurementSetup,
  proposalId: string,
  holdoutPath?: string
): Promise<Record<string, unknown>> {
  const run = await runEvolution(
    [
      'evaluate',
      '--proposal',
      proposalId,
      '--evaluator',
      'evaluator-1',
      '--skeptic',
      'skeptic-1',
      '--evaluator-score',
      '9',
      ...(holdoutPath !== undefined ? ['--holdout-measurement', holdoutPath] : [])
    ],
    setup.root
  );
  return run.envelope;
}

function guardOf(envelope: Record<string, unknown>): Record<string, unknown> {
  return (dataOf(envelope)['holdoutGuard'] ?? {}) as Record<string, unknown>;
}

/** Mutate the stored benchmark, keep its self-hash valid, return the new hash. */
function forgeBenchmark(
  setup: MeasurementSetup,
  mutate: (artifact: Record<string, unknown>) => void
): string {
  const artifact = JSON.parse(readFileSync(setup.benchmarkPath, 'utf8')) as Record<string, unknown>;
  mutate(artifact);
  const hash = hashWithoutField(artifact, 'contentHash');
  artifact['contentHash'] = hash;
  writeFileSync(setup.benchmarkPath, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
  return hash;
}

function afterRecordHash(setup: MeasurementSetup): string {
  const record = JSON.parse(readFileSync(setup.afterPath, 'utf8')) as Record<string, unknown>;
  return String(record['contentHash']);
}

/** A measured policy proposal, so the evaluation carries recorded evidence. */
async function proposeMeasuredPolicy(setup: MeasurementSetup): Promise<string> {
  const run = await runEvolution(
    [
      'propose',
      '--target',
      'policy:policy-1',
      '--dimension',
      'clarity',
      '--benchmark',
      setup.benchmarkId,
      '--after-measurement',
      setup.afterPath,
      '--author',
      'author-1'
    ],
    setup.root
  );
  return String(proposalOf(run.envelope)['id']);
}

/** Copy the after record, mutate it and keep its self-hash valid. */
function forgeAfter(
  setup: MeasurementSetup,
  suffix: string,
  mutate: (record: Record<string, unknown>) => void
): { path: string; hash: string } {
  const record = JSON.parse(readFileSync(setup.afterPath, 'utf8')) as Record<string, unknown>;
  mutate(record);
  const hash = hashWithoutField(record, 'contentHash');
  record['contentHash'] = hash;
  const path = `${setup.afterPath}.${suffix}`;
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  return { path, hash };
}

describe('Scenario: behavior — the holdout guard can force a revert', () => {
  it('when the after holdout drops beyond the threshold, should force revert', async () => {
    // given: a benchmark whose holdout scores 10 and an after window whose holdout scores 0
    // when:  the evaluation supplies the after measurement
    // then:  the verdict is revert with the holdout as the blocker
    const setup = setupMeasurement({
      afterFailing: [40, 41, 42, 43, 44, 45, 46, 47, 48, 49]
    });
    const proposalId = await proposeLegacy(setup);

    const envelope = await evaluate(setup, proposalId, setup.afterPath);
    const guard = guardOf(envelope);

    expect(envelope['ok']).toBe(true);
    expect(envelope['data']).toEqual(expect.objectContaining({ verdict: 'revert' }));
    expect(guard['status']).toBe('revert');
    expect(guard['dropPp']).toBe(10);
    expect(
      String((dataOf(envelope)['skeptic_result'] as Record<string, unknown>)['blocker'])
    ).toContain('holdout regression');
  });

  it('when the after holdout holds steady, should leave the verdict to the existing rule', async () => {
    // given: a benchmark and an after window whose holdouts both score 10
    // when:  the evaluation supplies the after measurement
    // then:  the guard passes and the verdict is needs-user-decision
    const setup = setupMeasurement();
    const proposalId = await proposeLegacy(setup);

    const envelope = await evaluate(setup, proposalId, setup.afterPath);

    expect(guardOf(envelope)['status']).toBe('pass');
    expect(dataOf(envelope)['verdict']).toBe('needs-user-decision');
    expect(
      'blocker' in ((dataOf(envelope)['skeptic_result'] as Record<string, unknown>) ?? {})
    ).toBe(false);
  });
});

describe('Scenario: behavior — the threshold boundary is strict', () => {
  it('when the after holdout drops exactly five points, should pass', async () => {
    // given: a benchmark whose holdout scores 10 and an after holdout with five of ten keys passing
    // when:  the evaluation supplies the after measurement
    // then:  the strict threshold leaves the guard passing
    const setup = setupMeasurement({ afterFailing: [40, 41, 42, 43, 44] });
    const proposalId = await proposeLegacy(setup);

    const envelope = await evaluate(setup, proposalId, setup.afterPath);
    const guard = guardOf(envelope);

    expect(guard['status']).toBe('pass');
    expect(guard['dropPp']).toBe(5);
    expect(dataOf(envelope)['verdict']).toBe('needs-user-decision');
  });

  it('when the after holdout improves, should report a negative drop and pass', async () => {
    // given: a benchmark whose holdout scores 8 and an after holdout that scores 10
    // when:  the evaluation supplies the after measurement
    // then:  the guard passes with a negative drop
    const setup = setupMeasurement({ beforeFailing: [40, 41] });
    const proposalId = await proposeLegacy(setup);

    const envelope = await evaluate(setup, proposalId, setup.afterPath);
    const guard = guardOf(envelope);

    expect(guard['status']).toBe('pass');
    expect(guard['dropPp']).toBe(-2);
    expect(dataOf(envelope)['verdict']).toBe('needs-user-decision');
  });
});

describe('Scenario: behavior — recorded evidence binds the guard', () => {
  it('when a forced revert is re-evaluated without the flag, should still revert', async () => {
    // given: a measured policy proposal whose after holdout drops ten points
    // when:  the evaluation is repeated without --holdout-measurement
    // then:  the recorded guard still forces revert
    const setup = setupMeasurement({
      afterFailing: [40, 41, 42, 43, 44, 45, 46, 47, 48, 49]
    });
    const proposalId = await proposeMeasuredPolicy(setup);
    const first = await evaluate(setup, proposalId, setup.afterPath);
    expect(dataOf(first)['verdict']).toBe('revert');

    const second = await evaluate(setup, proposalId);

    expect(second['ok']).toBe(true);
    expect(guardOf(second)['status']).toBe('revert');
    expect(dataOf(second)['verdict']).toBe('revert');
  });

  it('when an explicit record hashes differently from the recorded evidence, should refuse it', async () => {
    // given: a measured policy proposal and a forged after copy with a valid self-hash
    // when:  the evaluation supplies the forged copy explicitly
    // then:  the hash binding refuses it
    const setup = setupMeasurement();
    const proposalId = await proposeMeasuredPolicy(setup);
    const forged = forgeAfter(setup, 'hash-mismatch', (record) => {
      const holdout = record['holdout'] as Record<string, unknown>;
      holdout['score'] = 0;
    });

    const envelope = await evaluate(setup, proposalId, forged.path);

    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
  });
});

describe('Scenario: integration — forged holdout evidence is refused', () => {
  it('when an explicit record claims five measured keys, should refuse it', async () => {
    // given: a legacy proposal and a self-hashed after record claiming five measured keys
    // when:  the evaluation supplies the forged record
    // then:  the read boundary refuses it
    const setup = setupMeasurement();
    const proposalId = await proposeLegacy(setup);
    const forged = forgeAfter(setup, 'small', (record) => {
      const counts = record['counts'] as Record<string, number>;
      counts['measuredKeys'] = 5;
    });

    const envelope = await evaluate(setup, proposalId, forged.path);

    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
  });

  it('when a self-hashed record disagrees with the event streams, should refuse it', () => {
    // given: a self-hashed after record whose evaluation score is forged
    // when:  the guard is given the proposal's own recorded hashes
    // then:  re-deriving the record from the streams refuses it
    const setup = setupMeasurement();
    const forged = forgeAfter(setup, 'forged', (record) => {
      const evaluation = record['evaluation'] as Record<string, unknown>;
      evaluation['score'] = 0;
    });

    expect(() =>
      evaluateHoldoutGuard({
        projectRoot: setup.root,
        measurementPath: forged.path,
        expectedBenchmarkId: setup.benchmarkId,
        expectedAfterHash: forged.hash,
        expectedBenchmarkHash: setup.benchmarkHash
      })
    ).toThrowError(/event streams/);
  });
});

describe('Scenario: behavior — a small holdout is advisory, never a pass', () => {
  it('when the after holdout has fewer than ten keys, should report advisory even on a drop', async () => {
    // given: an after window of forty keys whose eight holdout keys all fail
    // when:  the evaluation supplies the after measurement
    // then:  the guard is advisory and no revert blocker is raised
    const setup = setupMeasurement({
      afterCount: 40,
      afterFailing: [32, 33, 34, 35, 36, 37, 38, 39]
    });
    const proposalId = await proposeLegacy(setup);

    const envelope = await evaluate(setup, proposalId, setup.afterPath);
    const guard = guardOf(envelope);

    expect(guard['status']).toBe('advisory');
    expect(guard['holdoutKeys']).toBe(8);
    expect(dataOf(envelope)['verdict']).toBe('needs-user-decision');
    expect((envelope['warnings'] as string[]).join(' ')).toContain('advisory');
  });

  it('when no holdout measurement is supplied, should keep the legacy evaluation', async () => {
    // given: a proposal with no holdout record
    // when:  the evaluation omits --holdout-measurement
    // then:  the guard reports not-supplied and the verdict is unchanged
    const setup = setupMeasurement();
    const proposalId = await proposeLegacy(setup);

    const envelope = await evaluate(setup, proposalId);

    expect(guardOf(envelope)['status']).toBe('not-supplied');
    expect(dataOf(envelope)['verdict']).toBe('needs-user-decision');
  });
});

describe('Scenario: integration — the guard refuses an unusable record', () => {
  it('when a before record is supplied as the holdout, should refuse the phase', async () => {
    // given: a measured setup with a before record
    // when:  the evaluation supplies the before path as --holdout-measurement
    // then:  the evaluation fails with EVOLUTION_MEASUREMENT_INVALID
    const setup = setupMeasurement();
    const proposalId = await proposeLegacy(setup);

    const envelope = await evaluate(setup, proposalId, setup.beforePath);

    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
  });

  it('when the proposal recorded another benchmark, should refuse the mismatch', async () => {
    // given: a measured policy proposal on benchmark A and an after record for benchmark B
    // when:  the evaluation supplies benchmark B's record
    // then:  the benchmark mismatch is refused
    const setup = setupMeasurement({ benchmarkId: 'bench-a' });
    freezeBenchmark(setup.root, {
      id: 'bench-b',
      from: DEC_FROM,
      to: DEC_TO,
      now: '2027-01-01T00:00:00Z',
      streams: [benchmarkStream({ count: 50, startMs: DEC_START_MS })]
    });
    const other = measureBenchmark(setup.root, {
      benchmarkId: 'bench-b',
      phase: 'after',
      from: DEC_FROM,
      to: DEC_TO,
      streams: [benchmarkStream({ count: 50, startMs: DEC_START_MS })]
    });
    const propose = await runEvolution(
      [
        'propose',
        '--target',
        'policy:policy-1',
        '--dimension',
        'clarity',
        '--benchmark',
        'bench-a',
        '--after-measurement',
        setup.afterPath,
        '--author',
        'author-1'
      ],
      setup.root
    );
    const proposalId = String(proposalOf(propose.envelope)['id']);

    const envelope = await evaluate(setup, proposalId, other.measurementPath);

    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('EVOLUTION_HOLDOUT_BENCHMARK_MISMATCH');
  });
});

describe('Scenario: integration — recorded benchmark evidence is bound', () => {
  it('when the frozen benchmark is re-frozen after the proposal, should refuse the recorded hash', async () => {
    // given: a measured policy proposal whose benchmark is then replaced by a different window
    // when:  the evaluation runs without an explicit record
    // then:  the recorded benchmark hash no longer matches and evaluation fails closed
    const setup = setupMeasurement();
    const proposalId = await proposeMeasuredPolicy(setup);
    freezeBenchmark(setup.root, {
      id: setup.benchmarkId,
      from: DEC_FROM,
      to: DEC_TO,
      now: '2027-01-01T00:00:00Z',
      streams: [benchmarkStream({ count: 50, startMs: DEC_START_MS })]
    });

    const envelope = await evaluate(setup, proposalId);

    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
  });

  it('when the recorded benchmark carries a stale benchmark spec version, should refuse it', () => {
    // given: a benchmark artifact edited to another benchmark spec version with a matching self-hash
    // when:  the guard is bound to that benchmark's new hash
    // then:  the stale benchmark spec is refused
    const setup = setupMeasurement();
    const benchmarkHash = forgeBenchmark(setup, (artifact) => {
      artifact['benchmarkSpecVersion'] = 2;
    });

    expect(() =>
      evaluateHoldoutGuard({
        projectRoot: setup.root,
        measurementPath: setup.afterPath,
        expectedBenchmarkId: setup.benchmarkId,
        expectedAfterHash: afterRecordHash(setup),
        expectedBenchmarkHash: benchmarkHash
      })
    ).toThrowError(/benchmark spec/);
  });

  it('when the recorded benchmark carries a stale first-pass spec version, should refuse it', () => {
    // given: a benchmark artifact edited to another first-pass spec version with a matching self-hash
    // when:  the guard is bound to that benchmark's new hash
    // then:  the stale first-pass spec is refused
    const setup = setupMeasurement();
    const benchmarkHash = forgeBenchmark(setup, (artifact) => {
      const spec = artifact['spec'] as Record<string, unknown>;
      spec['specVersion'] = 999;
    });

    expect(() =>
      evaluateHoldoutGuard({
        projectRoot: setup.root,
        measurementPath: setup.afterPath,
        expectedBenchmarkId: setup.benchmarkId,
        expectedAfterHash: afterRecordHash(setup),
        expectedBenchmarkHash: benchmarkHash
      })
    ).toThrowError(/first-pass spec/);
  });
});

describe('Scenario: render — the envelope carries the guard block', () => {
  it('when the guard passes, should print the two holdout scores and the drop', async () => {
    // given: a measured setup whose holdouts are both 10
    // when:  the evaluation runs
    // then:  the guard block names both scores and a zero drop
    const setup = setupMeasurement();
    const proposalId = await proposeLegacy(setup);

    const envelope = await evaluate(setup, proposalId, setup.afterPath);
    const guard = guardOf(envelope);

    expect(guard).toEqual(
      expect.objectContaining({
        status: 'pass',
        benchmarkHoldoutScore: 10,
        afterHoldoutScore: 10,
        dropPp: 0,
        maxDropPp: 5
      })
    );
  });
});
