// tests/unit/observability/benchmark-statistics.test.ts
//
// WHY THIS FILE EXISTS. The benchmark statistics module is the quantitative
// validation layer over a frozen benchmark: Wilson 95% intervals for each
// split's first-pass rate, the unmeasured summary, and an explicit adequacy
// verdict with reasons. These tests pin the Wilson boundaries (empty, all-pass,
// mixed), the rounding conventions, both input carriers (measurement counts
// and artifact baseline), and every adequacy threshold.

import { describe, expect, it } from 'vitest';

import {
  buildBenchmarkStatistics,
  wilson95Interval
} from '~/src/services/observability/benchmark-statistics.js';
import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/observability/benchmark-statistics.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'the statistics module is pure and touches no filesystem, env or clock boundary'
    },
    {
      dim: 'a11y',
      reason: 'the statistics module returns data and renders no human-visible surface'
    }
  ]
);

function split(
  keysCount: number,
  firstPass: number
): {
  keysCount: number;
  firstPass: number;
} {
  return { keysCount, firstPass };
}

describe('behavior — Wilson 95% interval boundaries', () => {
  it('when total is zero, should return the full [0, 1] interval', () => {
    // given: an empty key set with zero hits
    // when: the Wilson interval and split statistics are computed
    // then: the interval spans the whole range and the rate is zero
    expect(wilson95Interval(0, 0)).toEqual({ lower: 0, upper: 1 });

    const stats = buildBenchmarkStatistics({
      evaluation: split(0, 0),
      holdout: split(0, 0)
    });

    expect(stats.evaluation.firstPassRate).toBe(0);
    expect(stats.evaluation.score).toBe(0);
    expect(stats.evaluation.ci95).toEqual({
      scoreLower: 0,
      scoreUpper: 10,
      rateLower: 0,
      rateUpper: 1
    });
  });

  it('when every key passes, should keep the lower bound below one-observed and cap the upper at one', () => {
    // given: forty passing evaluation keys and ten passing holdout keys
    // when: the split statistics are built from the counts alone
    // then: the score and rate are derived and the Wilson upper bound is one
    const stats = buildBenchmarkStatistics({
      evaluation: split(40, 40),
      holdout: split(10, 10)
    });

    expect(stats.evaluation.score).toBe(10);
    expect(stats.evaluation.firstPassRate).toBe(1);
    expect(stats.evaluation.ci95).toEqual({
      scoreLower: 9.12,
      scoreUpper: 10,
      rateLower: 0.9124,
      rateUpper: 1
    });
  });

  it('when the split is mixed, should round the interval with the rate and score conventions', () => {
    // given: a 32-of-40 evaluation split and a 2-of-10 holdout split
    // when: the split statistics are built
    // then: the rate and score are derived and the interval is rounded to four/two decimals
    const stats = buildBenchmarkStatistics({
      evaluation: split(40, 32),
      holdout: split(10, 2)
    });

    expect(stats.evaluation.firstPassRate).toBe(0.8);
    expect(stats.evaluation.score).toBe(8);
    expect(stats.evaluation.ci95).toEqual({
      scoreLower: 6.52,
      scoreUpper: 8.95,
      rateLower: 0.6524,
      rateUpper: 0.895
    });
    expect(stats.holdout.firstPassRate).toBe(0.2);
    expect(stats.holdout.score).toBe(2);
    expect(stats.holdout.ci95.rateLower).toBe(0.0567);
    expect(stats.holdout.ci95.rateUpper).toBe(0.5098);
  });
});

describe('render — unmeasured summary, thresholds and limitations', () => {
  it('when a measurement carries counts, should report its unmeasured figures', () => {
    // given: a split pair with measurement-style counts
    // when: the statistics are built
    // then: the unmeasured summary echoes the counts and every adequacy threshold is exposed
    const stats = buildBenchmarkStatistics({
      evaluation: split(40, 32),
      holdout: split(10, 9),
      counts: { unmeasuredKeys: 3, unmeasuredEvents: 5, unmeasuredShare: 0.1071 }
    });

    expect(stats.unmeasured).toEqual({ keys: 3, events: 5, share: 0.1071 });
    expect(stats.sampleAdequacy).toEqual({
      evaluationMinKeys: 30,
      holdoutMinKeys: 10,
      maxUnmeasuredShare: 0.2,
      adequate: true,
      reasons: []
    });
    expect(stats.limitations).toEqual([
      'no-replay: before and after are different time windows/key sets, not paired replay'
    ]);
  });

  it('when an artifact baseline supplies unmeasured figures, should read them from the baseline', () => {
    // given: a split pair with an artifact-style baseline summary
    // when: the statistics are built
    // then: the unmeasured summary comes from the baseline block
    const stats = buildBenchmarkStatistics({
      evaluation: split(40, 40),
      holdout: split(10, 10),
      baseline: { unmeasured: { keys: 2, events: 4, share: 0.0476 } }
    });

    expect(stats.unmeasured).toEqual({ keys: 2, events: 4, share: 0.0476 });
  });

  it('when neither counts nor baseline is supplied, should default the unmeasured summary to zero', () => {
    // given: only the evaluation and holdout split counts
    // when: the statistics are built
    // then: the unmeasured summary is all zeros
    const stats = buildBenchmarkStatistics({
      evaluation: split(30, 30),
      holdout: split(10, 10)
    });

    expect(stats.unmeasured).toEqual({ keys: 0, events: 0, share: 0 });
  });
});

describe('behavior — sample adequacy thresholds and reasons', () => {
  it('when every threshold is met exactly, should report adequate with no reasons', () => {
    // given: thirty evaluation keys, ten holdout keys and an unmeasured share of 0.2
    // when: the statistics are built
    // then: adequacy is true and the reasons list stays empty
    const stats = buildBenchmarkStatistics({
      evaluation: split(30, 24),
      holdout: split(10, 8),
      counts: { unmeasuredKeys: 10, unmeasuredEvents: 10, unmeasuredShare: 0.2 }
    });

    expect(stats.sampleAdequacy.adequate).toBe(true);
    expect(stats.sampleAdequacy.reasons).toEqual([]);
  });

  it('when evaluation keys are below thirty, should list the evaluation reason', () => {
    // given: twenty-nine evaluation keys with the other thresholds met
    // when: the statistics are built
    // then: adequacy is false and the only reason names the evaluation key count
    const stats = buildBenchmarkStatistics({
      evaluation: split(29, 29),
      holdout: split(10, 10)
    });

    expect(stats.sampleAdequacy.adequate).toBe(false);
    expect(stats.sampleAdequacy.reasons).toEqual(['evaluation keys 29 < 30']);
  });

  it('when holdout keys are below ten, should list the holdout reason', () => {
    // given: nine holdout keys with the other thresholds met
    // when: the statistics are built
    // then: adequacy is false and the only reason names the holdout key count
    const stats = buildBenchmarkStatistics({
      evaluation: split(40, 40),
      holdout: split(9, 9)
    });

    expect(stats.sampleAdequacy.adequate).toBe(false);
    expect(stats.sampleAdequacy.reasons).toEqual(['holdout keys 9 < 10']);
  });

  it('when the unmeasured share exceeds 0.2, should list the unmeasured reason', () => {
    // given: an unmeasured share of 0.21 with both split minimums met
    // when: the statistics are built
    // then: adequacy is false and the only reason names the unmeasured share
    const stats = buildBenchmarkStatistics({
      evaluation: split(40, 40),
      holdout: split(10, 10),
      counts: { unmeasuredKeys: 21, unmeasuredEvents: 21, unmeasuredShare: 0.21 }
    });

    expect(stats.sampleAdequacy.adequate).toBe(false);
    expect(stats.sampleAdequacy.reasons).toEqual(['unmeasured share 0.21 > 0.20']);
  });

  it('when several thresholds fail, should list every reason', () => {
    // given: five evaluation keys, three holdout keys and a 0.5 unmeasured share
    // when: the statistics are built
    // then: adequacy is false and all three reasons are listed in threshold order
    const stats = buildBenchmarkStatistics({
      evaluation: split(5, 5),
      holdout: split(3, 3),
      counts: { unmeasuredKeys: 10, unmeasuredEvents: 10, unmeasuredShare: 0.5 }
    });

    expect(stats.sampleAdequacy.adequate).toBe(false);
    expect(stats.sampleAdequacy.reasons).toEqual([
      'evaluation keys 5 < 30',
      'holdout keys 3 < 10',
      'unmeasured share 0.50 > 0.20'
    ]);
  });
});
