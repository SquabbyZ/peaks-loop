// tests/unit/services/control/floor-benchmark.test.ts
//
// Unit tests for the capability-floor benchmark: a fixed probe registry that
// pins the tool's promised lower bound, a runner that turns each probe into a
// serialisable result, and a reproducibility check over two reports. The module
// has no fs, clock, env or network boundary and prints nothing, so only the
// behavior dimension applies.
//
// Dimensions covered:
//   - behavior: verdict rules, throw handling, ordering and reproducibility
// Dimensions omitted:
//   - render: the returned report IS the behavior; there is no separate
//     serialized output surface to assert.
//   - integration: the module is pure — no boundary to mock.
//   - a11y: no human-visible text or exit code.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  BUILT_IN_PROBES,
  checkReproducible,
  runFloorBenchmark,
  type FloorProbe
} from '~/src/services/control/floor-benchmark.js';

declareDimensions(
  'tests/unit/services/control/floor-benchmark.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the returned report is the behavior; no separate output surface' },
    { dim: 'integration', reason: 'pure module: no fs/clock/env/network boundary to mock' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

function makeProbe(id: string, passed = true): FloorProbe {
  return { id, statement: `statement for ${id}`, run: () => ({ passed, detail: 'detail' }) };
}

describe('Scenario: behavior — floor benchmark', () => {
  it('when the built-in probes run, should report a passing floor of three probes', () => {
    // given: the registry of built-in probes
    // when: runFloorBenchmark runs them
    // then: the verdict is pass with three results and none failed
    const ids = BUILT_IN_PROBES.map((probe) => probe.id);
    expect(ids).toHaveLength(3);
    expect(ids).toEqual(
      expect.arrayContaining([
        'promotion-rejects-duplicate-support',
        'replay-reports-unmeasured-on-empty-facts',
        'slice-declaration-rejects-missing-discovery-point'
      ])
    );
    const report = runFloorBenchmark(BUILT_IN_PROBES);
    expect(report.total).toBe(3);
    expect(report.passed).toBe(3);
    expect(report.failed).toBe(0);
    expect(report.verdict).toBe('pass');
  });

  it('when fewer than three probes run, should report insufficient evidence only when none failed', () => {
    // given: two passing probes and, separately, a two-probe pair with one failure
    // when: runFloorBenchmark runs each pair
    // then: the all-pass pair is insufficient-evidence and the failing pair is fail
    const passingPair = runFloorBenchmark(BUILT_IN_PROBES.slice(0, 2));
    expect(passingPair.total).toBe(2);
    expect(passingPair.verdict).toBe('insufficient-evidence');
    const failingPair = runFloorBenchmark([makeProbe('probe-a'), makeProbe('probe-b', false)]);
    expect(failingPair.verdict).toBe('fail');
  });

  it('when one of only two probes throws, should report fail rather than insufficient evidence', () => {
    // given: one passing probe and one that throws
    // when: runFloorBenchmark runs the pair
    // then: the failed probe wins and the verdict is fail
    const throwing: FloorProbe = {
      id: 'probe-throws',
      statement: 'a probe that throws',
      run: () => {
        throw new Error('probe exploded');
      }
    };
    const report = runFloorBenchmark([makeProbe('probe-a'), throwing]);
    expect(report.verdict).toBe('fail');
    expect(report.failed).toBe(1);
  });

  it('when a probe throws, should record it failed and keep running the others', () => {
    // given: the built-in probes plus one that throws
    // when: runFloorBenchmark runs them
    // then: the verdict is fail, the thrower carries the error message, the rest still ran
    const throwing: FloorProbe = {
      id: 'throws-on-run',
      statement: 'a probe that throws',
      run: () => {
        throw new Error('probe exploded');
      }
    };
    const report = runFloorBenchmark([...BUILT_IN_PROBES, throwing]);
    expect(report.verdict).toBe('fail');
    expect(report.failed).toBe(1);
    const result = report.results.find((entry) => entry.id === 'throws-on-run');
    expect(result?.passed).toBe(false);
    expect(result?.detail).toContain('probe exploded');
    expect(report.results.filter((entry) => entry.passed).map((entry) => entry.id)).toEqual([
      'promotion-rejects-duplicate-support',
      'replay-reports-unmeasured-on-empty-facts',
      'slice-declaration-rejects-missing-discovery-point'
    ]);
  });

  it('when probes arrive out of order, should sort the results by id ascending', () => {
    // given: three synthetic probes supplied in descending id order
    // when: runFloorBenchmark runs them
    // then: the report lists the ids ascending
    const report = runFloorBenchmark([
      makeProbe('probe-c'),
      makeProbe('probe-a'),
      makeProbe('probe-b')
    ]);
    expect(report.results.map((entry) => entry.id)).toEqual(['probe-a', 'probe-b', 'probe-c']);
  });

  it('when two reports differ by id set or a probe outcome, should not be reproducible', () => {
    // given: identical reports, a report with an extra id, and a report with a flipped outcome
    // when: checkReproducible compares each against the first
    // then: only the identical pair is reproducible, so counts alone never decide
    const base = runFloorBenchmark([
      makeProbe('probe-a'),
      makeProbe('probe-b'),
      makeProbe('probe-c')
    ]);
    const same = runFloorBenchmark([
      makeProbe('probe-a'),
      makeProbe('probe-b'),
      makeProbe('probe-c')
    ]);
    const extraId = runFloorBenchmark([
      makeProbe('probe-a'),
      makeProbe('probe-b'),
      makeProbe('probe-c'),
      makeProbe('probe-d')
    ]);
    const sameCountOtherId = runFloorBenchmark([
      makeProbe('probe-a'),
      makeProbe('probe-b'),
      makeProbe('probe-d')
    ]);
    const flipped = runFloorBenchmark([
      makeProbe('probe-a'),
      makeProbe('probe-b'),
      makeProbe('probe-c', false)
    ]);
    expect(checkReproducible(base, same)).toBe(true);
    expect(checkReproducible(base, extraId)).toBe(false);
    expect(checkReproducible(base, sameCountOtherId)).toBe(false);
    expect(checkReproducible(base, flipped)).toBe(false);
  });
});
