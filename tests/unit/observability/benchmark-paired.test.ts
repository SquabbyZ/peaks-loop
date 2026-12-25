// tests/unit/observability/benchmark-paired.test.ts
//
// WHY THIS FILE EXISTS. The earlier statistics block reports confidence
// intervals over two unpaired time windows, so a causal claim still needs a
// paired view. These tests pin key matching across both splits, the paired
// outcome buckets, the net first-pass delta in percentage points, and the exact
// two-sided McNemar p-value at its boundaries (zero discordant, symmetric,
// asymmetric) plus the explicit unmatched-key limitation.

import { describe, expect, it } from 'vitest';

import {
  buildPairedComparison,
  type PairedComparisonSubject
} from '~/src/services/observability/benchmark-paired.js';
import type { BenchmarkKey } from '~/src/services/observability/benchmark-types.js';
import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/observability/benchmark-paired.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'the paired comparison is pure and touches no filesystem, env or clock boundary'
    },
    {
      dim: 'a11y',
      reason: 'the module returns data and renders no human-visible surface'
    }
  ]
);

function key(rid: string, firstPass: boolean, state = 'qa-handoff'): BenchmarkKey {
  return { rid, state, role: 'rd', firstPass, at: '2026-11-01T00:00:00.000Z' };
}

/** Put the first keys in evaluation and the rest in holdout. */
function subject(
  keys: readonly BenchmarkKey[],
  evaluationCount = keys.length
): PairedComparisonSubject {
  return {
    evaluation: { keys: keys.slice(0, evaluationCount) },
    holdout: { keys: keys.slice(evaluationCount) }
  };
}

describe('behavior — paired outcome buckets across both splits', () => {
  it('when keys pass, fail, improve and regress, should count each bucket and exclude unmatched keys', () => {
    // given: four shared keys plus one only-before and one only-after key
    // when:  the paired comparison runs over evaluation and holdout splits
    // then:  each bucket is counted and the unmatched keys are reported separately
    const before = subject(
      [
        key('both-pass', true),
        key('both-fail', false),
        key('regressed', true),
        key('improved', false),
        key('only-before', true)
      ],
      2
    );
    const after = subject(
      [
        key('both-pass', true),
        key('both-fail', false),
        key('regressed', false),
        key('improved', true),
        key('only-after', false)
      ],
      2
    );

    const result = buildPairedComparison(before, after);

    expect(result.pairedKeys).toBe(4);
    expect(result.onlyBeforeKeys).toBe(1);
    expect(result.onlyAfterKeys).toBe(1);
    expect(result.improved).toBe(1);
    expect(result.regressed).toBe(1);
    expect(result.bothPass).toBe(1);
    expect(result.bothFail).toBe(1);
    expect(result.discordant).toBe(2);
    expect(result.netFirstPassDeltaPp).toBe(0);
    expect(result.mcnemarExactP).toBe(1);
  });

  it('when an object carries no holdout keys, should pair the keys that are present', () => {
    // given: a before subject with evaluation keys only
    // when:  the paired comparison runs
    // then:  only the shared evaluation keys are paired
    const before: PairedComparisonSubject = { evaluation: { keys: [key('a', true)] } };
    const after = subject([key('a', true), key('b', true)]);

    const result = buildPairedComparison(before, after);

    expect(result.pairedKeys).toBe(1);
    expect(result.bothPass).toBe(1);
    expect(result.onlyAfterKeys).toBe(1);
  });

  it('when the same rid moves to a different state, should keep the two keys separate', () => {
    // given: one rid measured on two different states before and after
    // when:  the paired comparison runs
    // then:  the keys do not pair and both sides keep one unmatched key
    const before = subject([key('slice', true, 'rd-handoff')]);
    const after = subject([key('slice', false, 'qa-handoff')]);

    const result = buildPairedComparison(before, after);

    expect(result.pairedKeys).toBe(0);
    expect(result.onlyBeforeKeys).toBe(1);
    expect(result.onlyAfterKeys).toBe(1);
    expect(result.netFirstPassDeltaPp).toBe(0);
    expect(result.mcnemarExactP).toBe(1);
  });

  it('when no keys overlap, should report an empty paired set with zero delta', () => {
    // given: disjoint before and after key sets
    // when:  the paired comparison runs
    // then:  no key is paired, the delta is zero and the p-value is one
    const result = buildPairedComparison(
      subject([key('before', true)]),
      subject([key('after', true)])
    );

    expect(result.pairedKeys).toBe(0);
    expect(result.onlyBeforeKeys).toBe(1);
    expect(result.onlyAfterKeys).toBe(1);
    expect(result.discordant).toBe(0);
    expect(result.netFirstPassDeltaPp).toBe(0);
    expect(result.mcnemarExactP).toBe(1);
  });
});

describe('behavior — exact McNemar boundaries and net delta', () => {
  it('when no key is discordant, should report a p-value of one', () => {
    // given: ten paired keys that keep the same outcome on both sides
    // when:  the paired comparison runs
    // then:  there are no discordant pairs and the p-value is one
    const keys = Array.from({ length: 10 }, (_, index) => key(`k-${String(index)}`, index < 5));
    const result = buildPairedComparison(subject(keys), subject(keys));

    expect(result.discordant).toBe(0);
    expect(result.bothPass).toBe(5);
    expect(result.bothFail).toBe(5);
    expect(result.mcnemarExactP).toBe(1);
  });

  it('when discordant pairs are symmetric, should cap the two-sided p-value at one', () => {
    // given: five improved and five regressed paired keys
    // when:  the paired comparison runs
    // then:  the exact p-value exceeds one and is capped at one
    const before = subject([
      ...Array.from({ length: 5 }, (_, i) => key(`up-${String(i)}`, false)),
      ...Array.from({ length: 5 }, (_, i) => key(`down-${String(i)}`, true))
    ]);
    const after = subject([
      ...Array.from({ length: 5 }, (_, i) => key(`up-${String(i)}`, true)),
      ...Array.from({ length: 5 }, (_, i) => key(`down-${String(i)}`, false))
    ]);

    const result = buildPairedComparison(before, after);

    expect(result.discordant).toBe(10);
    expect(result.mcnemarExactP).toBe(1);
    expect(result.netFirstPassDeltaPp).toBe(0);
  });

  it('when every discordant pair improved, should compute the exact one-sided tail doubled', () => {
    // given: ten improved keys and no regressed key
    // when:  the paired comparison runs
    // then:  the exact two-sided p-value is 2 / 2^10 and the delta is 100 percentage points
    const before = subject(Array.from({ length: 10 }, (_, i) => key(`up-${String(i)}`, false)));
    const after = subject(Array.from({ length: 10 }, (_, i) => key(`up-${String(i)}`, true)));

    const result = buildPairedComparison(before, after);

    expect(result.improved).toBe(10);
    expect(result.regressed).toBe(0);
    expect(result.mcnemarExactP).toBeCloseTo(2 / 1024, 12);
    expect(result.netFirstPassDeltaPp).toBe(100);
  });

  it('when discordant pairs are asymmetric, should match the exact binomial sum and round the delta', () => {
    // given: three improved, one regressed and sixty paired keys in total
    // when:  the paired comparison runs
    // then:  the p-value is 2 * (C(4,0) + C(4,1)) / 2^4 and the delta rounds to two decimals
    const shared = Array.from({ length: 56 }, (_, i) => key(`same-${String(i)}`, true));
    const before = subject([
      ...shared,
      ...Array.from({ length: 3 }, (_, i) => key(`up-${String(i)}`, false)),
      key('down-0', true)
    ]);
    const after = subject([
      ...shared,
      ...Array.from({ length: 3 }, (_, i) => key(`up-${String(i)}`, true)),
      key('down-0', false)
    ]);

    const result = buildPairedComparison(before, after);

    expect(result.pairedKeys).toBe(60);
    expect(result.discordant).toBe(4);
    expect(result.mcnemarExactP).toBeCloseTo(0.625, 12);
    expect(result.netFirstPassDeltaPp).toBe(3.33);
  });
});

describe('render — limitations keep the pairing scope visible', () => {
  it('when a comparison is built, should state that only overlapping keys are paired and unmatched keys are excluded', () => {
    // given: one shared key and one unmatched key on each side
    // when:  the paired comparison runs
    // then:  the limitations name the paired-only scope and the excluded unmatched keys
    const result = buildPairedComparison(
      subject([key('shared', true), key('before-only', true)]),
      subject([key('shared', true), key('after-only', true)])
    );

    expect(result.limitations).toHaveLength(2);
    expect(result.limitations[0]).toContain(
      'only keys present in both before and after are paired'
    );
    expect(result.limitations[0]).toContain('unmatched keys are excluded');
  });
});
