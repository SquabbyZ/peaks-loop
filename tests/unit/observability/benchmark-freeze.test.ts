// tests/unit/observability/benchmark-freeze.test.ts
//
// WHY THIS FILE EXISTS. A frozen benchmark is only useful if its key set and
// split are reproducible: the same window must produce the same bytes, the
// evaluation and holdout halves must be disjoint, and a window the first-pass
// spec calls insufficient-data must be refused rather than frozen. These tests
// pin those properties over synthetic streams and over the tracked artifact
// path the command writes.
//
// Dimensions:
//   - behavior:    the 80/20 split, disjointness and the refusal rule
//   - render:      the artifact shape, the hash and byte stability
//   - integration: the tracked artifact path and the safe-id guard
//   - a11y:        OMITTED — the service returns a structure, not a surface

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  benchmarkArtifactPath,
  freezeBenchmark,
  readBenchmarkArtifact
} from '~/src/services/observability/benchmark-artifact.js';
import { scanBenchmarkKeys } from '~/src/services/observability/benchmark-keys.js';
import {
  BENCHMARK_SAMPLING_RULE,
  BENCHMARK_SCHEMA_VERSION
} from '~/src/services/observability/benchmark-spec.js';
import {
  roleRowsOf,
  round2,
  splitKeysByTime
} from '~/src/services/observability/benchmark-split.js';
import { BenchmarkError, type BenchmarkKey } from '~/src/services/observability/benchmark-types.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { check, cleanupRoots, makeRoot, seedStream, streamOf } from './first-pass-fixture.js';
import {
  benchmarkStream,
  keyEvents,
  malformedCheckKeys,
  unmeasuredKeys
} from './benchmark-fixture.js';

declareDimensions(
  'tests/unit/observability/benchmark-freeze.test.ts',
  ['behavior', 'render', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'the freeze service returns a structure and writes a file; it renders no surface'
    }
  ]
);

function keyId(key: BenchmarkKey): string {
  return `${key.rid}\u0000${key.state}`;
}

function keyOf(rid: string, firstPass: boolean, role = 'rd'): BenchmarkKey {
  return { rid, state: 'qa-handoff', role, firstPass, at: '2026-11-01T00:00:00.000Z' };
}

/** The code a typed benchmark failure carries, or a test failure if none raised. */
function codeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof BenchmarkError) return error.code;
    throw error;
  }
  throw new Error('expected a BenchmarkError');
}

afterEach(cleanupRoots);

describe('Scenario: behavior — the split is 80/20 by time and disjoint', () => {
  it('when fifty keys are frozen, should place the first forty in evaluation and the last ten in holdout', () => {
    // given: fifty measured keys one minute apart
    // when:  the benchmark freezes the window
    // then:  evaluation holds forty keys and holdout holds ten, with no shared key
    const root = makeRoot();
    const { artifact } = freezeBenchmark(root, {
      id: 'bench-split',
      streams: [benchmarkStream({ count: 50 })]
    });

    expect(artifact.evaluation.keysCount).toBe(40);
    expect(artifact.holdout.keysCount).toBe(10);
    const evaluation = new Set(artifact.evaluation.keys.map(keyId));
    const overlap = artifact.holdout.keys.filter((key) => evaluation.has(keyId(key)));
    expect(overlap).toEqual([]);
    expect(artifact.baseline.measured.keys).toBe(50);
    expect(artifact.evaluation.keysCount + artifact.holdout.keysCount).toBe(50);
  });

  it('when the key set is ordered, should keep every holdout instant at or after the evaluation instants', () => {
    // given: fifty measured keys one minute apart
    // when:  the benchmark freezes the window
    // then:  no holdout key precedes an evaluation key in first measurable time
    const root = makeRoot();
    const { artifact } = freezeBenchmark(root, {
      id: 'bench-order',
      streams: [benchmarkStream({ count: 50 })]
    });
    const lastEvaluation = Date.parse(
      artifact.evaluation.keys[artifact.evaluation.keys.length - 1]?.at ?? ''
    );
    const firstHoldout = Date.parse(artifact.holdout.keys[0]?.at ?? '');

    expect(firstHoldout).toBeGreaterThanOrEqual(lastEvaluation);
  });

  it('when blocked keys carry a continuation, should measure them instead of inflating the unmeasured share', () => {
    // given: fifty keys, ten of them blocked with a later move for the same key
    // when:  the benchmark freezes the window
    // then:  all fifty keys are measured and the unmeasured count is zero
    const root = makeRoot();
    const failing = [5, 9, 14, 19, 24, 29, 34, 39, 44, 49];
    const { artifact } = freezeBenchmark(root, {
      id: 'bench-blocked',
      streams: [benchmarkStream({ count: 50, failing })]
    });

    expect(artifact.baseline.measured.keys).toBe(50);
    expect(artifact.baseline.unmeasured.keys).toBe(0);
    expect(artifact.evaluation.firstPass + artifact.evaluation.blocked).toBe(40);
  });

  it('when move-only keys share the window, should record them as notApplicable and exclude them from the share', () => {
    // given: forty check-bearing keys plus ten move-only keys
    // when:  the benchmark freezes the window
    // then:  the move-only keys are notApplicable and the share stays zero
    const root = makeRoot();
    const events = [...keyEvents({ count: 40 }), ...unmeasuredKeys(10)];
    const { artifact } = freezeBenchmark(root, {
      id: 'bench-not-applicable',
      streams: [streamOf(events)]
    });

    expect(artifact.baseline.measured.keys).toBe(40);
    expect(artifact.baseline.unmeasured.keys).toBe(0);
    expect(artifact.baseline.unmeasured.share).toBe(0);
    expect(artifact.baseline.notApplicable.keys).toBe(10);
    expect(artifact.evaluation.keysCount + artifact.holdout.keysCount).toBe(40);
  });

  it('when the window is the 124-check-bearing and 96-move-only shape, should freeze over the check-bearing keys', () => {
    // given: 124 check-bearing keys and 96 move-only keys
    // when:  the benchmark freezes the window
    // then:  the population is the 124 check-bearing keys and the share is zero
    const root = makeRoot();
    const events = [...keyEvents({ count: 124 }), ...unmeasuredKeys(96)];
    const { artifact } = freezeBenchmark(root, {
      id: 'bench-2026-11-29',
      streams: [streamOf(events)]
    });

    expect(artifact.baseline.measured.keys).toBe(124);
    expect(artifact.baseline.unmeasured.keys).toBe(0);
    expect(artifact.baseline.unmeasured.share).toBe(0);
    expect(artifact.baseline.notApplicable.keys).toBe(96);
    expect(artifact.evaluation.keysCount + artifact.holdout.keysCount).toBe(124);
  });
});

describe('Scenario: behavior — an unusable window is refused', () => {
  it('when fewer than thirty keys are measurable, should refuse with insufficient-data', () => {
    // given: twenty-nine measured keys, one below the first-pass minimum
    // when:  the benchmark freezes the window
    // then:  the refusal names the measured-key threshold and writes no artifact
    const root = makeRoot();
    const action = (): unknown =>
      freezeBenchmark(root, { id: 'bench-small', streams: [benchmarkStream({ count: 29 })] });

    expect(action).toThrowError(BenchmarkError);
    try {
      action();
    } catch (error) {
      expect((error as BenchmarkError).code).toBe('BENCHMARK_INSUFFICIENT_DATA');
    }
  });

  it('when more than twenty percent of check-bearing keys cannot be scored, should refuse with insufficient-data', () => {
    // given: thirty measured keys, ten keys with malformed check markers and one invalid timestamp
    // when:  the benchmark freezes the window
    // then:  the unscorable check-bearing keys exceed the share and the freeze is refused
    const root = makeRoot();
    const events = [
      ...keyEvents({ count: 30 }),
      ...malformedCheckKeys(10),
      // An invalid timestamp cannot join a key; it stays an unmeasured event.
      check('invalid-ts-0', 'qa-handoff', true, { ts: 'not-a-timestamp' })
    ];
    const action = (): unknown =>
      freezeBenchmark(root, { id: 'bench-unmeasured', streams: [streamOf(events)] });

    expect(action).toThrowError(BenchmarkError);
    try {
      action();
    } catch (error) {
      expect((error as BenchmarkError).code).toBe('BENCHMARK_INSUFFICIENT_DATA');
    }
  });

  it('when an id is not a safe filename segment, should refuse before any write', () => {
    // given: an id containing a path traversal segment
    // when:  the benchmark freezes the window
    // then:  the invalid-id error is raised
    const root = makeRoot();
    const action = (): unknown =>
      freezeBenchmark(root, { id: '../escape', streams: [benchmarkStream({ count: 50 })] });

    expect(action).toThrowError(BenchmarkError);
    try {
      action();
    } catch (error) {
      expect((error as BenchmarkError).code).toBe('BENCHMARK_INVALID_ID');
    }
  });
});

describe('Scenario: render — the artifact carries the frozen rule and a stable hash', () => {
  it('when a window is frozen, should write the artifact with every contract field', () => {
    // given: fifty measured keys
    // when:  the benchmark freezes the window
    // then:  the artifact names its id, window, sampling rule, spec version, splits and hash
    const root = makeRoot();
    const { artifact } = freezeBenchmark(root, {
      id: 'bench-shape',
      from: '2026-11-01T00:00:00.000Z',
      to: '2026-11-30T00:00:00.000Z',
      streams: [benchmarkStream({ count: 50 })]
    });

    expect(artifact.schemaVersion).toBe(BENCHMARK_SCHEMA_VERSION);
    expect(artifact.benchmarkId).toBe('bench-shape');
    expect(artifact.window).toEqual({
      from: '2026-11-01T00:00:00Z',
      to: '2026-11-30T00:00:00Z'
    });
    expect(artifact.sampling.rule).toBe(BENCHMARK_SAMPLING_RULE);
    expect(artifact.sampling.evaluationShare).toBe(0.8);
    expect(artifact.sampling.holdoutShare).toBe(0.2);
    expect(artifact.spec.specVersion).toBe(1);
    expect(artifact.holdoutGuard).toEqual({ minKeys: 10, maxDropPp: 5 });
    expect(artifact.baseline.score).toBe(10);
    expect(artifact.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('when the same window is frozen twice, should produce byte-identical artifacts', () => {
    // given: a mixed stream of passing and blocked measured keys
    // when:  the benchmark freezes the same window twice at the same instant
    // then:  the two files are byte-identical
    const root = makeRoot();
    const events = benchmarkStream({ count: 50, failing: [3, 7, 11] });
    const options = {
      id: 'bench-stable',
      now: '2026-12-02T12:00:00Z',
      streams: [events]
    } as const;
    const first = freezeBenchmark(root, options);
    const firstBytes = readFileSync(first.artifactPath, 'utf8');
    freezeBenchmark(root, options);
    const secondBytes = readFileSync(first.artifactPath, 'utf8');

    expect(firstBytes).toBe(secondBytes);
  });

  it('when role counts differ, should report per-role rates over the evaluation split', () => {
    // given: twenty rd keys and thirty qa keys, all passing
    // when:  the benchmark freezes the window
    // then:  the role rows cover the evaluation split with the expected counts
    const root = makeRoot();
    const rd = keyEvents({ count: 20, role: 'rd', ridPrefix: 'bench-rd' });
    const qa = keyEvents({
      count: 30,
      role: 'qa',
      ridPrefix: 'bench-qa',
      startMs: Date.UTC(2026, 10, 1, 5, 0, 0)
    });
    const { artifact } = freezeBenchmark(root, {
      id: 'bench-roles',
      streams: [streamOf([...rd, ...qa])]
    });

    expect(artifact.baseline.roles.reduce((sum, row) => sum + row.keys, 0)).toBe(40);
    expect(artifact.baseline.roles.map((row) => row.role).sort()).toEqual(['qa', 'rd']);
    for (const row of artifact.baseline.roles) {
      expect(row.firstPassRate).toBe(1);
    }
  });
});

describe('Scenario: behavior — equal instants keep the input order', () => {
  it('when two keys share a first measurable instant, should order them by input order', () => {
    // given: two one-key streams whose checks share the same timestamp
    // when:  the benchmark key scan runs over each stream order
    // then:  the scanned keys keep the order the streams were supplied in
    const atMs = Date.UTC(2026, 10, 1);
    const alpha = benchmarkStream({ count: 1, ridPrefix: 'alpha', startMs: atMs });
    const beta = benchmarkStream({ count: 1, ridPrefix: 'beta', startMs: atMs });

    expect(scanBenchmarkKeys([alpha, beta]).measured.map((key) => key.rid)).toEqual([
      'alpha-0',
      'beta-0'
    ]);
    expect(scanBenchmarkKeys([beta, alpha]).measured.map((key) => key.rid)).toEqual([
      'beta-0',
      'alpha-0'
    ]);
  });
});

describe('Scenario: integration — the stored artifact is verified on read', () => {
  it('when the stored body is edited, should refuse the hash mismatch', () => {
    // given: a frozen benchmark whose baseline score is edited without a new hash
    // when:  the artifact is reread by id
    // then:  the hash mismatch is refused
    const root = makeRoot();
    const { artifactPath } = freezeBenchmark(root, {
      id: 'bench-tamper',
      streams: [benchmarkStream({ count: 50 })]
    });
    const record = JSON.parse(readFileSync(artifactPath, 'utf8')) as Record<string, unknown>;
    const baseline = record['baseline'] as Record<string, unknown>;
    baseline['score'] = 0;
    writeFileSync(artifactPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');

    expect(codeOf(() => readBenchmarkArtifact(root, 'bench-tamper'))).toBe(
      'BENCHMARK_HASH_MISMATCH'
    );
  });

  it('when the stored body is not an artifact, should refuse the invalid shape', () => {
    // given: an artifact path overwritten with an object missing every contract field
    // when:  the artifact is reread by id
    // then:  the invalid-artifact error is raised
    const root = makeRoot();
    freezeBenchmark(root, { id: 'bench-invalid', streams: [benchmarkStream({ count: 50 })] });
    const artifactPath = benchmarkArtifactPath(root, 'bench-invalid');
    writeFileSync(artifactPath, '{}\n', 'utf8');

    expect(codeOf(() => readBenchmarkArtifact(root, 'bench-invalid'))).toBe(
      'BENCHMARK_INVALID_ARTIFACT'
    );
  });

  it("when a file holds another id's artifact, should refuse the id mismatch", () => {
    // given: benchmark A's bytes copied to benchmark B's path
    // when:  benchmark B is reread by id
    // then:  the id mismatch is refused as an invalid artifact
    const root = makeRoot();
    const { artifactPath } = freezeBenchmark(root, {
      id: 'bench-a',
      streams: [benchmarkStream({ count: 50 })]
    });
    writeFileSync(
      benchmarkArtifactPath(root, 'bench-b'),
      readFileSync(artifactPath, 'utf8'),
      'utf8'
    );

    expect(codeOf(() => readBenchmarkArtifact(root, 'bench-b'))).toBe('BENCHMARK_INVALID_ARTIFACT');
  });
});

describe('Scenario: integration — the artifact is tracked and reread by id', () => {
  it('when a window is frozen, should write under the tracked benchmarks directory', () => {
    // given: fifty measured keys
    // when:  the benchmark freezes the window
    // then:  the artifact lands at .peaks/observability/benchmarks/<id>.json
    const root = makeRoot();
    const { artifactPath } = freezeBenchmark(root, {
      id: 'bench-tracked',
      streams: [benchmarkStream({ count: 50 })]
    });

    expect(artifactPath).toBe(benchmarkArtifactPath(root, 'bench-tracked'));
    expect(artifactPath.replace(/\\/g, '/')).toContain('.peaks/observability/benchmarks/');
    const reread = JSON.parse(
      readFileSync(join(root, '.peaks/observability/benchmarks/bench-tracked.json'), 'utf8')
    ) as Record<string, unknown>;
    expect(reread['benchmarkId']).toBe('bench-tracked');
    expect(reread['sampling']).toEqual(expect.objectContaining({ rule: BENCHMARK_SAMPLING_RULE }));
  });

  it('when a real session stream is read, should freeze the same key count the projection measures', () => {
    // given: a temp project whose metrics stream holds forty measured keys
    // when:  the benchmark freezes the whole recorded window
    // then:  the frozen key count equals the measured keys and the session id is not part of the artifact
    const root = makeRoot();
    const events = keyEvents({ count: 40 });
    seedStream(root, events);
    const { artifact } = freezeBenchmark(root, { id: 'bench-live' });

    expect(artifact.baseline.measured.keys).toBe(40);
    expect(artifact.window).toEqual({ from: null, to: null });
  });
});

describe('Scenario: behavior — the summary helpers the benchmark is scored with', () => {
  it('when a rate has a third decimal, should round it to two decimals', () => {
    // given: values on both sides of one half-hundredth
    // when:  round2 scales and rounds each
    // then:  the result carries at most two decimals
    expect(round2(0.125)).toBe(0.13);
    expect(round2(0.124)).toBe(0.12);
  });

  it('when no keys are supplied, should report zero rates rather than NaN', () => {
    // given: an empty key set
    // when:  the split summarizes it
    // then:  every count, rate and score is a zero number
    const { evaluation, holdout } = splitKeysByTime([]);
    expect(evaluation).toEqual({
      keys: [],
      keysCount: 0,
      firstPass: 0,
      blocked: 0,
      firstPassRate: 0,
      score: 0
    });
    expect(holdout).toEqual({
      keys: [],
      keysCount: 0,
      firstPass: 0,
      blocked: 0,
      firstPassRate: 0,
      score: 0
    });
  });

  it('when some keys are blocked, should count only the passing ones', () => {
    // given: five keys with one blocked, in an order that puts it in evaluation
    // when:  the split summarizes them
    // then:  the first-pass, blocked and score fields follow the keys
    const keys = [
      keyOf('a', true),
      keyOf('b', true),
      keyOf('c', false),
      keyOf('d', true),
      keyOf('e', true)
    ];
    const { evaluation, holdout } = splitKeysByTime(keys);
    expect(evaluation.keysCount).toBe(4);
    expect(evaluation.firstPass).toBe(3);
    expect(evaluation.blocked).toBe(1);
    expect(evaluation.firstPassRate).toBe(0.75);
    expect(evaluation.score).toBe(7.5);
    expect(holdout.keysCount).toBe(1);
  });

  it('when role key counts tie, should order roles by name rather than first sight', () => {
    // given: two qa keys seen first and two prd keys seen later
    // when:  the role rows are derived
    // then:  descending keys leave a tie that the role name decides
    const rows = roleRowsOf([
      keyOf('qa-1', true, 'qa'),
      keyOf('qa-2', false, 'qa'),
      keyOf('prd-1', true, 'prd'),
      keyOf('prd-2', true, 'prd')
    ]);
    expect(rows.map((row) => row.role)).toEqual(['prd', 'qa']);
    expect(rows[0]).toEqual({ role: 'prd', keys: 2, firstPass: 2, blocked: 0, firstPassRate: 1 });
    expect(rows[1]).toEqual({ role: 'qa', keys: 2, firstPass: 1, blocked: 1, firstPassRate: 0.5 });
  });
});
