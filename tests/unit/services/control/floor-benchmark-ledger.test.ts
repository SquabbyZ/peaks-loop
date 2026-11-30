// tests/unit/services/control/floor-benchmark-ledger.test.ts
//
// The artifact-ledger tests for the capability-floor benchmark: they pin the
// whole built-in probe registry (each probe's id, statement, executable body and
// outcome), the equal-id branch of the result ordering, and the two edges of the
// reproducibility rule. The service test that shipped with the feature covers
// the verdict rules; this file pins the data those rules run on.
//
// Dimensions covered:
//   - behavior: the registry contents, the ordering and the reproducibility rule
// Dimensions omitted:
//   - render: the returned report IS the behavior; no separate output surface
//   - integration: the module is pure; no fs/clock/env/network boundary
//   - a11y: no human-visible text or exit code

import { describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  BUILT_IN_PROBES,
  checkReproducible,
  runFloorBenchmark,
  type FloorProbe
} from '~/src/services/control/floor-benchmark.js';

declareDimensions(
  'tests/unit/services/control/floor-benchmark-ledger.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the returned report is the behavior; no separate output surface' },
    { dim: 'integration', reason: 'pure module: no fs/clock/env/network boundary to mock' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

/** A probe whose result is decided by the test. */
function makeProbe(id: string, passed: boolean, detail: string): FloorProbe {
  return { id, statement: `statement for ${id}`, run: () => ({ passed, detail }) };
}

describe('Scenario: behavior — the built-in registry is exactly three executable probes', () => {
  it('when the registry is read, should carry the three documented probes', () => {
    // given: the exported built-in probe registry
    // when: its ids, statements and bodies are read
    // then: each probe is the documented one and every run is callable
    expect(
      BUILT_IN_PROBES.map((probe) => ({
        id: probe.id,
        statement: probe.statement,
        runnable: typeof probe.run
      }))
    ).toEqual([
      {
        id: 'promotion-rejects-duplicate-support',
        statement: 'the promotion gate refuses a criterion supported by the same ticket twice',
        runnable: 'function'
      },
      {
        id: 'replay-reports-unmeasured-on-empty-facts',
        statement: 'replay reports an empty fact set as unmeasured, never as a clean run',
        runnable: 'function'
      },
      {
        id: 'slice-declaration-rejects-missing-discovery-point',
        statement: 'an execution slice without a discovery point is refused',
        runnable: 'function'
      }
    ]);
  });

  it('when each built-in probe runs on its own, should report the pinned outcome', () => {
    // given: the exported built-in probe registry
    // when: every probe is invoked directly
    // then: each one passes and says what it observed
    expect(BUILT_IN_PROBES.map((probe) => probe.run())).toEqual([
      {
        passed: true,
        detail: 'evaluatePromotion refused a duplicated supporting ticket with DUPLICATE_SUPPORT'
      },
      {
        passed: true,
        detail: 'replayCriterion reported measured=false for an empty fact set'
      },
      {
        passed: true,
        detail: 'validateSliceDeclaration refused an execution slice without a discovery point'
      }
    ]);
  });
});

describe('Scenario: behavior — a fresh import re-evaluates the registry', () => {
  it('when the module is imported after a reset, should expose the same three probes', async () => {
    // given: the module already loaded once by this file's static imports
    // when: the module registry is cleared and the module is evaluated again
    // then: the freshly built registry is the same three documented probes
    vi.resetModules();

    const fresh = await import('~/src/services/control/floor-benchmark.js');

    expect(
      fresh.BUILT_IN_PROBES.map((probe) => ({
        id: probe.id,
        statement: probe.statement,
        runnable: typeof probe.run
      }))
    ).toEqual([
      {
        id: 'promotion-rejects-duplicate-support',
        statement: 'the promotion gate refuses a criterion supported by the same ticket twice',
        runnable: 'function'
      },
      {
        id: 'replay-reports-unmeasured-on-empty-facts',
        statement: 'replay reports an empty fact set as unmeasured, never as a clean run',
        runnable: 'function'
      },
      {
        id: 'slice-declaration-rejects-missing-discovery-point',
        statement: 'an execution slice without a discovery point is refused',
        runnable: 'function'
      }
    ]);
    expect(fresh.runFloorBenchmark(fresh.BUILT_IN_PROBES).verdict).toBe('pass');
  });
});

describe('Scenario: behavior — results are ordered by id and stable for equal ids', () => {
  it('when two probes share an id, should keep their input order', () => {
    // given: two probes with the same id in a deliberate order and one after them
    // when: runFloorBenchmark sorts the results
    // then: the equal-id pair keeps its input order and no probe is dropped
    const report = runFloorBenchmark([
      makeProbe('probe-b', true, 'second'),
      makeProbe('probe-a', true, 'first'),
      makeProbe('probe-a', true, 'first-again')
    ]);

    expect(report.results.map((entry) => entry.detail)).toEqual(['first', 'first-again', 'second']);
  });

  it('when the registry is empty, should report insufficient evidence with zero totals', () => {
    // given: no probes at all
    // when: runFloorBenchmark runs the empty registry
    // then: the counts are zero and the verdict is insufficient-evidence
    const report = runFloorBenchmark([]);

    expect(report).toMatchObject({
      total: 0,
      passed: 0,
      failed: 0,
      verdict: 'insufficient-evidence'
    });
    expect(report.results).toEqual([]);
  });
});

describe('Scenario: behavior — reproducibility compares id sets, not counts', () => {
  it('when one report adds an id, should not be reproducible', () => {
    // given: a report and a report with one extra id
    // when: checkReproducible compares them
    // then: the larger id set is a different floor
    const base = runFloorBenchmark([makeProbe('probe-a', true, 'a')]);
    const extra = runFloorBenchmark([
      makeProbe('probe-a', true, 'a'),
      makeProbe('probe-b', true, 'b')
    ]);

    expect(checkReproducible(base, extra)).toBe(false);
    expect(checkReproducible(extra, base)).toBe(false);
  });

  it('when both reports list the same ids in a different order, should be reproducible', () => {
    // given: two reports over the same two ids, listed in opposite order
    // when: checkReproducible compares them both ways
    // then: the judgement is order-independent
    const forward = runFloorBenchmark([
      makeProbe('probe-a', true, 'a'),
      makeProbe('probe-b', true, 'b')
    ]);
    const reversed = {
      ...forward,
      results: [...forward.results].reverse()
    };

    expect(checkReproducible(forward, reversed)).toBe(true);
    expect(checkReproducible(reversed, forward)).toBe(true);
  });
});
