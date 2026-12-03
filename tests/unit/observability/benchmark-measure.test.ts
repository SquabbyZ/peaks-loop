// tests/unit/observability/benchmark-measure.test.ts
//
// WHY THIS FILE EXISTS. The after score is only comparable to the frozen
// baseline if the measurement applies the same sampling and scoring rule and
// the record cannot be edited after the fact. These tests pin the score
// formula, the default-to-benchmark window, the runtime path, hash stability,
// the hash check on read, and the insufficient-data refusal.
//
// Dimensions:
//   - behavior:    rescoring under the same rule and the score formula
//   - render:      the record shape, phase and stable hash
//   - integration: the runtime path and the read-back hash verification
//   - a11y:        OMITTED — the service returns a structure, not a surface

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { freezeBenchmark } from '~/src/services/observability/benchmark-artifact.js';
import { hashWithoutField } from '~/src/services/observability/benchmark-hash.js';
import {
  evaluateBenchmarkWindow,
  measureBenchmark
} from '~/src/services/observability/benchmark-measurement.js';
import {
  readMeasurementRecord,
  verifyMeasurement
} from '~/src/services/observability/benchmark-measurement-read.js';
import { BenchmarkError } from '~/src/services/observability/benchmark-types.js';
import { isInsidePath } from '~/src/shared/path-utils.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { cleanupRoots, makeRoot, seedStream } from './first-pass-fixture.js';
import { benchmarkStream, keyEvents, unmeasuredKeys } from './benchmark-fixture.js';

declareDimensions(
  'tests/unit/observability/benchmark-measure.test.ts',
  ['behavior', 'render', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'the measure service returns a structure and writes a file; it renders no surface'
    }
  ]
);

const BENCHMARK_ID = 'bench-measure';
const NOV_FROM = '2026-11-01T00:00:00.000Z';
const NOV_TO = '2026-11-30T23:59:59.000Z';
const DEC_FROM = '2026-12-01T00:00:00.000Z';
const DEC_TO = '2026-12-31T23:59:59.000Z';
const DEC_START_MS = Date.UTC(2026, 11, 1);

function frozen(root: string): void {
  freezeBenchmark(root, {
    id: BENCHMARK_ID,
    from: NOV_FROM,
    to: NOV_TO,
    streams: [benchmarkStream({ count: 50 })]
  });
}

afterEach(cleanupRoots);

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

/** Rewrite a record's counts and keep its self-hash valid. */
function rewriteCounts(
  measurementPath: string,
  mutate: (counts: Record<string, number>) => void
): void {
  const record = JSON.parse(readFileSync(measurementPath, 'utf8')) as Record<string, unknown>;
  const counts = record['counts'] as Record<string, number>;
  mutate(counts);
  record['contentHash'] = hashWithoutField(record, 'contentHash');
  writeFileSync(measurementPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
}

describe('Scenario: behavior — the after window is rescored under the frozen rule', () => {
  it('when the benchmark window is measured again, should reproduce the baseline scores', () => {
    // given: a benchmark frozen over fifty passing keys
    // when:  the measurement omits its own window bounds
    // then:  the measurement defaults to the benchmark window and scores 10 on both splits
    const root = makeRoot();
    frozen(root);
    const { measurement } = measureBenchmark(root, {
      benchmarkId: BENCHMARK_ID,
      phase: 'before',
      streams: [benchmarkStream({ count: 50 })]
    });

    expect(measurement.window).toEqual({
      from: '2026-11-01T00:00:00Z',
      to: '2026-11-30T23:59:59Z'
    });
    expect(measurement.evaluation.keysCount).toBe(40);
    expect(measurement.holdout.keysCount).toBe(10);
    expect(measurement.evaluation.score).toBe(10);
    expect(measurement.holdout.score).toBe(10);
  });

  it('when two fifths of the evaluation keys fail, should score the first-pass rate times ten', () => {
    // given: forty-two passing and eight blocked keys in the evaluation split
    // when:  the after window is measured
    // then:  the score is 8.00 and the rate is 0.8
    const root = makeRoot();
    frozen(root);
    const failing = [0, 5, 10, 15, 20, 25, 30, 35];
    const { measurement } = measureBenchmark(root, {
      benchmarkId: BENCHMARK_ID,
      phase: 'after',
      from: DEC_FROM,
      to: DEC_TO,
      streams: [benchmarkStream({ count: 50, failing, startMs: DEC_START_MS })]
    });

    expect(measurement.evaluation.keysCount).toBe(40);
    expect(measurement.evaluation.firstPass).toBe(32);
    expect(measurement.evaluation.firstPassRate).toBe(0.8);
    expect(measurement.evaluation.score).toBe(8);
    expect(measurement.holdout.score).toBe(10);
  });

  it('when the after window carries move-only keys, should record them as notApplicable and exclude them from the share', () => {
    // given: fifty check-bearing keys plus twenty move-only keys
    // when:  the after window is measured
    // then:  the move-only keys are notApplicable and the share stays zero
    const root = makeRoot();
    frozen(root);
    const events = [
      ...keyEvents({ count: 50, startMs: DEC_START_MS }),
      ...unmeasuredKeys(20, DEC_START_MS)
    ];
    const { measurement } = measureBenchmark(root, {
      benchmarkId: BENCHMARK_ID,
      phase: 'after',
      from: DEC_FROM,
      to: DEC_TO,
      streams: [{ streamId: 'bench-after', events }]
    });

    expect(measurement.counts.measuredKeys).toBe(50);
    expect(measurement.counts.unmeasuredKeys).toBe(0);
    expect(measurement.counts.unmeasuredShare).toBe(0);
    expect(measurement.counts.notApplicableKeys).toBe(20);
  });

  it('when the record is re-derived from the streams, should keep the same notApplicable population', () => {
    // given: a project stream holding the before and after windows
    // when:  the after window is measured from disk and re-derived
    // then:  the re-derived body matches, including the notApplicable count
    const root = makeRoot();
    const before = keyEvents({ count: 50 });
    const after = [
      ...keyEvents({ count: 50, startMs: DEC_START_MS }),
      ...unmeasuredKeys(20, DEC_START_MS)
    ];
    seedStream(root, [...before, ...after]);
    frozen(root);
    const { measurement } = measureBenchmark(root, {
      benchmarkId: BENCHMARK_ID,
      phase: 'after',
      from: DEC_FROM,
      to: DEC_TO
    });

    expect(measurement.counts.notApplicableKeys).toBe(20);
    expect(() => verifyMeasurement(root, measurement)).not.toThrow();
  });

  it('when a measurement window is below the first-pass minimum, should refuse with insufficient-data', () => {
    // given: a benchmark frozen over fifty keys
    // when:  the after window holds only twenty measured keys
    // then:  the measurement is refused and no record is written
    const root = makeRoot();
    frozen(root);
    const action = (): unknown =>
      measureBenchmark(root, {
        benchmarkId: BENCHMARK_ID,
        phase: 'after',
        from: DEC_FROM,
        to: DEC_TO,
        streams: [benchmarkStream({ count: 20, startMs: Date.UTC(2026, 11, 1) })]
      });

    expect(action).toThrowError(BenchmarkError);
    try {
      action();
    } catch (error) {
      expect((error as BenchmarkError).code).toBe('BENCHMARK_INSUFFICIENT_DATA');
    }
  });

  it('when the benchmark id names no artifact, should refuse before measuring', () => {
    // given: a project with no frozen benchmark
    // when:  the measurement runs
    // then:  the not-found error is raised
    const root = makeRoot();
    const action = (): unknown =>
      measureBenchmark(root, { benchmarkId: 'missing', phase: 'after', streams: [] });

    expect(action).toThrowError(BenchmarkError);
    try {
      action();
    } catch (error) {
      expect((error as BenchmarkError).code).toBe('BENCHMARK_NOT_FOUND');
    }
  });
});

describe('Scenario: behavior — measure and the after-window probe share one evaluation', () => {
  it('when the window is insufficient, should hand back the exact refusal measure raises', () => {
    // given: a frozen benchmark and a twenty-key stream
    // when:  the shared evaluation runs and measure consumes the same stream
    // then:  the evaluation's message is byte-identical to measure's error
    const root = makeRoot();
    frozen(root);
    const streams = [benchmarkStream({ count: 20, startMs: DEC_START_MS })];
    const evaluation = evaluateBenchmarkWindow(streams);
    let thrown = '';
    try {
      measureBenchmark(root, {
        benchmarkId: BENCHMARK_ID,
        phase: 'after',
        from: DEC_FROM,
        to: DEC_TO,
        streams
      });
    } catch (error) {
      thrown = error instanceof Error ? error.message : String(error);
    }

    expect(evaluation.refusal).toBe('measured keys 20 < 30');
    expect(evaluation.refusalMessage).toBe(thrown);
  });
});

describe('Scenario: render — the record carries its phase, window and a stable hash', () => {
  it('when the same window is measured twice, should write byte-identical records', () => {
    // given: a frozen benchmark and one after stream
    // when:  the same window is measured twice
    // then:  the record files and their content hashes are identical
    const root = makeRoot();
    frozen(root);
    const streams = [benchmarkStream({ count: 50, failing: [1, 2, 3], startMs: DEC_START_MS })];
    const first = measureBenchmark(root, {
      benchmarkId: BENCHMARK_ID,
      phase: 'after',
      from: DEC_FROM,
      to: DEC_TO,
      streams
    });
    const firstBytes = readFileSync(first.measurementPath, 'utf8');
    const second = measureBenchmark(root, {
      benchmarkId: BENCHMARK_ID,
      phase: 'after',
      from: DEC_FROM,
      to: DEC_TO,
      streams
    });

    expect(second.measurementPath).toBe(first.measurementPath);
    expect(readFileSync(second.measurementPath, 'utf8')).toBe(firstBytes);
    expect(second.measurement.contentHash).toBe(first.measurement.contentHash);
    expect(first.measurement.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('when a before window is measured, should record the phase and the supplied window', () => {
    // given: a frozen benchmark
    // when:  a before measurement supplies its own window
    // then:  the record names phase 'before' and the supplied bounds
    const root = makeRoot();
    frozen(root);
    const { measurement, measurementPath } = measureBenchmark(root, {
      benchmarkId: BENCHMARK_ID,
      phase: 'before',
      from: NOV_FROM,
      to: NOV_TO,
      streams: [benchmarkStream({ count: 50 })]
    });

    expect(measurement.phase).toBe('before');
    expect(measurement.benchmarkId).toBe(BENCHMARK_ID);
    expect(measurement.benchmarkSpecVersion).toBe(1);
    expect(measurement.spec.specVersion).toBe(1);
    expect(measurement.usable).toBe(true);
    expect(measurementPath.replace(/\\/g, '/')).toContain('-before-');
  });
});

describe('Scenario: behavior — the read boundary re-checks the counts', () => {
  it('when a self-hashed record claims five measured keys, should refuse insufficient-data', () => {
    // given: a written after record whose counts claim five measured keys
    // when:  the record is reread
    // then:  the read boundary refuses it below the first-pass minimum
    const root = makeRoot();
    frozen(root);
    const { measurementPath } = measureBenchmark(root, {
      benchmarkId: BENCHMARK_ID,
      phase: 'after',
      from: DEC_FROM,
      to: DEC_TO,
      streams: [benchmarkStream({ count: 50, startMs: DEC_START_MS })]
    });
    rewriteCounts(measurementPath, (counts) => {
      counts['measuredKeys'] = 5;
    });

    expect(codeOf(() => readMeasurementRecord(measurementPath))).toBe(
      'BENCHMARK_INSUFFICIENT_DATA'
    );
  });

  it('when a self-hashed record claims more than twenty percent unmeasured, should refuse insufficient-data', () => {
    // given: a written after record whose counts share exceeds the spec maximum
    // when:  the record is reread
    // then:  the read boundary refuses it
    const root = makeRoot();
    frozen(root);
    const { measurementPath } = measureBenchmark(root, {
      benchmarkId: BENCHMARK_ID,
      phase: 'after',
      from: DEC_FROM,
      to: DEC_TO,
      streams: [benchmarkStream({ count: 50, startMs: DEC_START_MS })]
    });
    rewriteCounts(measurementPath, (counts) => {
      counts['unmeasuredKeys'] = 50;
      counts['unmeasuredShare'] = 0.5;
    });

    expect(codeOf(() => readMeasurementRecord(measurementPath))).toBe(
      'BENCHMARK_INSUFFICIENT_DATA'
    );
  });

  it('when the recorded share disagrees with its counts, should refuse the record', () => {
    // given: a written after record whose share field is zeroed while its counts hold ten unmeasured keys
    // when:  the record is reread
    // then:  the inconsistent share is refused
    const root = makeRoot();
    frozen(root);
    const { measurementPath } = measureBenchmark(root, {
      benchmarkId: BENCHMARK_ID,
      phase: 'after',
      from: DEC_FROM,
      to: DEC_TO,
      streams: [benchmarkStream({ count: 50, startMs: DEC_START_MS })]
    });
    rewriteCounts(measurementPath, (counts) => {
      counts['unmeasuredKeys'] = 10;
      counts['unmeasuredShare'] = 0;
    });

    expect(codeOf(() => readMeasurementRecord(measurementPath))).toBe(
      'BENCHMARK_INVALID_MEASUREMENT'
    );
  });
});

describe('Scenario: integration — the runtime record is hash verified on read', () => {
  it('when a measurement is written, should land under the session runtime tree', () => {
    // given: a frozen benchmark
    // when:  the after window is measured
    // then:  the record path is inside .peaks/_runtime and nowhere tracked
    const root = makeRoot();
    frozen(root);
    const { measurementPath } = measureBenchmark(root, {
      benchmarkId: BENCHMARK_ID,
      phase: 'after',
      from: DEC_FROM,
      to: DEC_TO,
      streams: [benchmarkStream({ count: 50, startMs: DEC_START_MS })]
    });

    expect(isInsidePath(measurementPath, join(root, '.peaks', '_runtime'))).toBe(true);
    expect(measurementPath.replace(/\\/g, '/')).toContain('/observability/measurements/');
  });

  it('when a record body is edited, should refuse the hash mismatch', () => {
    // given: a written after measurement
    // when:  its holdout score is edited without recomputing the hash
    // then:  the reader refuses the record
    const root = makeRoot();
    frozen(root);
    const { measurementPath } = measureBenchmark(root, {
      benchmarkId: BENCHMARK_ID,
      phase: 'after',
      from: DEC_FROM,
      to: DEC_TO,
      streams: [benchmarkStream({ count: 50, startMs: DEC_START_MS })]
    });
    const record = JSON.parse(readFileSync(measurementPath, 'utf8')) as Record<string, unknown>;
    const holdout = record['holdout'] as Record<string, unknown>;
    holdout['score'] = 0;
    writeFileSync(measurementPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');

    expect(() => readMeasurementRecord(measurementPath)).toThrowError(BenchmarkError);
    try {
      readMeasurementRecord(measurementPath);
    } catch (error) {
      expect((error as BenchmarkError).code).toBe('BENCHMARK_HASH_MISMATCH');
    }
  });

  it('when a record is reread unchanged, should return the same object', () => {
    // given: a written after measurement
    // when:  the reader parses it back
    // then:  the reread record matches the written one
    const root = makeRoot();
    frozen(root);
    const { measurement, measurementPath } = measureBenchmark(root, {
      benchmarkId: BENCHMARK_ID,
      phase: 'after',
      from: DEC_FROM,
      to: DEC_TO,
      streams: [benchmarkStream({ count: 50, startMs: DEC_START_MS })]
    });

    expect(readMeasurementRecord(measurementPath)).toEqual(measurement);
  });
});
