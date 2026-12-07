/**
 * rid `2026-09-13-statusline-window-witness` — AC2/AC3/AC4: the comparison
 * itself, the control group that proves it can come out both ways, and the
 * tolerance/abstention boundaries. Split out of the original file (5.0.8);
 * every case is moved verbatim. Capture (AC1) lives in the sibling file.
 *
 * Dimensions covered: render, behavior, integration. Omitted: a11y (no
 * human-visible output beyond the one-way sentence, asserted in the behavior
 * suite).
 *
 * Style: BDD given/when/then per peaks-loop 4.0.11+ contract.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  WITNESS_NUMERATOR_FRACTION,
  WITNESS_PERCENT_ROUNDING_FRACTION,
  WITNESS_SCHEMA_VERSION,
  compareHarnessWitness,
  describeHarnessWitness,
  witnessToleranceTokens
} from '~/src/services/context/harness-context-witness';
import {
  FRESH_TOLERANCE,
  WINDOW,
  cleanupTmpRoots,
  compareWith,
  makeProject,
  witnessAt,
  witnessOf,
  withSessionDir
} from './_harness-context-witness-helpers.js';

declareDimensions(
  'tests/unit/services/context/harness-context-witness.test.ts',
  ['render', 'behavior', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'No human-visible output beyond the one-way sentence, asserted in the behavior suite.'
    }
  ]
);

afterEach(cleanupTmpRoots);

describe('harness context witness — comparison (AC2/AC3/AC4)', () => {
  describe('(render)', () => {
    it('when the witness is absent, should report `absent` — not agreement, not disagreement', () => {
      const comparison = compareWith(null);
      expect(comparison.verdict).toBe('absent');
      expect(comparison.harnessPct).toBeNull();
      expect(comparison.deviation).toBeNull();
      expect(describeHarnessWitness(comparison)).toBeNull();
    });

    it('when the witness belongs to another harness session, should refuse to compare it', () => {
      const comparison = compareWith(witnessOf({ outerSessionId: 'other-session' }), {
        outerSessionId: 'this-session'
      });
      expect(comparison.verdict).toBe('foreign-session');
      expect(describeHarnessWitness(comparison)).toBeNull();
    });

    it('when one id is unresolvable, should compare anyway (leniency is one-way by design)', () => {
      // given: the witness names a session, this side cannot resolve one
      const comparison = compareWith(witnessOf({ outerSessionId: 'other-session' }), {
        outerSessionId: null
      });
      // then: a missing field never becomes a permanent "cannot tell"
      expect(comparison.verdict).toBe('agree');
    });
  });

  describe('(behavior)', () => {
    it('AC4 control A — when both sides describe the same moment and agree, should NOT alert', () => {
      // given: identical token snapshot, harness percentage == peaks ratio
      const comparison = compareWith(witnessOf({ usedPercentage: 0.9, usageTokens: 900_000 }));
      // then
      expect(comparison.verdict).toBe('agree');
      expect(comparison.deviation).toBeCloseTo(0, 10);
      expect(comparison.tolerance).toBeCloseTo(FRESH_TOLERANCE, 10);
      expect(describeHarnessWitness(comparison)).toBeNull();
    });

    it('AC4 control B — when both sides describe the same moment and DISAGREE, should alert', () => {
      // given: the SAME token snapshot and the SAME probe ratio as control A —
      // only the harness's percentage moves. This is the shape of a real
      // denominator mismatch (the harness compacting against ~1/5th of the
      // window peaks-loop divides by), not an arbitrary large delta.
      const comparison = compareWith(witnessOf({ usedPercentage: 0.18, usageTokens: 900_000 }));
      // then
      expect(comparison.verdict).toBe('disagree');
      expect(comparison.deviation).toBeCloseTo(0.72, 10);
      const sentence = describeHarnessWitness(comparison);
      expect(sentence).not.toBeNull();
      // the sentence states the two numbers it is comparing, and asks nothing
      expect(sentence).toContain('90.0%');
      expect(sentence).toContain('18.0%');
      expect(sentence).not.toContain('?');
    });

    it('when the deviation sits just inside the tolerance, should agree — and just outside, should disagree', () => {
      // given: two inputs 0.001 apart, straddling the computed budget
      const inside = compareWith(
        witnessOf({ usedPercentage: 0.9 - (FRESH_TOLERANCE - 0.001), usageTokens: 900_000 })
      );
      const outside = compareWith(
        witnessOf({ usedPercentage: 0.9 - (FRESH_TOLERANCE + 0.001), usageTokens: 900_000 })
      );
      // then: the tolerance is not merely present, it is the thing deciding
      expect(inside.verdict).toBe('agree');
      expect(outside.verdict).toBe('disagree');
    });

    it('when the witness is stale but consistent, should subtract the skew and not alert', () => {
      // given: a witness captured 750,000 tokens ago, whose reading is exactly
      // what that much smaller count implies — 15% of the window against
      // peaks-loop's 90%. A guard that merely BUDGETED the skew would "agree"
      // for the wrong reason here, and would go on agreeing for any window
      // difference small enough to hide inside the same allowance.
      const comparison = compareWith(witnessOf({ usedPercentage: 0.15, usageTokens: 150_000 }));
      // then: the deviation is real (75 points) and the residual is zero,
      // because under equal denominators the two differences are the same
      // number; the budget stayed the rounding-and-numerator one.
      expect(comparison.deviation).toBeCloseTo(0.75, 10);
      expect(comparison.residual).toBeCloseTo(0, 10);
      expect(comparison.tolerance).toBeCloseTo((0.005 * WINDOW + 0.0017 * 900_000) / WINDOW, 10);
      expect(comparison.tolerance).toBeLessThan(0.007);
      expect(describeHarnessWitness(comparison)).toBeNull();
      // ...and the answer is the THIRD one, not `agree`: the residual is
      // exactly zero, but a witness at 15% of the window cannot separate the
      // smallest real window difference from the budget, so this sample cannot
      // support a claim that the denominators match. A consistent witness is
      // not the same fact as a sharp one.
      expect(comparison.verdict).toBe('unverifiable');
    });

    it('when the same staleness cannot explain the difference, should disagree', () => {
      // given: the SAME 150,000-token skew as the case above, but the witness
      // reports 5% where that skew implies 15%. Removing the skew exactly is
      // what exposes this; adding it to the budget is what hid it.
      const comparison = compareWith(witnessOf({ usedPercentage: 0.05, usageTokens: 150_000 }));
      // then
      expect(comparison.residual).toBeCloseTo(0.1, 10);
      expect(comparison.verdict).toBe('disagree');
      // and the printed evidence names the raw value and the reading taken
      const sentence = describeHarnessWitness(comparison);
      expect(sentence).not.toBeNull();
      expect(sentence).not.toContain('?');
    });

    it('when the harness percentage is on neither scale, should abstain — never a disagreement', () => {
      // given: a recorded render whose payload reported 150 (the ledger keeps
      // the raw value); a unit misfire must not be able to look like a
      // denominator difference
      const comparison = compareWith(
        witnessOf({ usedPercentage: null, usedPercentageRaw: 150, usedPercentageUnit: null })
      );
      // then
      expect(comparison.verdict).toBe('unverifiable');
      expect(comparison.harnessPct).toBeNull();
      expect(comparison.reason).toContain('150');
      expect(describeHarnessWitness(comparison)).toBeNull();
    });

    it('when the render recorded no percentage at all, should say so rather than blame the statusline', () => {
      // given: a ledger entry from a payload with no `context_window`
      const comparison = compareWith(
        witnessOf({ usedPercentage: null, usedPercentageRaw: null, usedPercentageUnit: null })
      );
      // then: the cause is named, and it is not "nothing rendered here"
      expect(comparison.verdict).toBe('unverifiable');
      expect(comparison.reason).toContain('no `used_percentage`');
      expect(describeHarnessWitness(comparison)).toBeNull();
    });

    it('when the payload settled no scale for its percentage, should name that cause and not the other two', () => {
      // given: a recorded render whose percentage was in range on both scales
      // with nothing to settle which (see the capture case)
      const comparison = compareWith(
        witnessOf({
          usedPercentage: null,
          usedPercentageRaw: 1,
          usedPercentageUnit: 'unestablished'
        })
      );
      // then: the three `unverifiable` causes are three different sentences —
      // "the payload said nothing", "the payload said 1 and meant either scale",
      // "the payload said 150 which is on neither" — because a reader who is
      // told the wrong cause looks in the wrong place
      expect(comparison.verdict).toBe('unverifiable');
      expect(comparison.harnessPct).toBeNull();
      expect(comparison.reason).toContain('1');
      expect(comparison.reason).toContain('no token snapshot');
      expect(comparison.reason).not.toContain('neither scale');
      expect(describeHarnessWitness(comparison)).toBeNull();
    });

    it('when there is no witness file, should name which of the two absences this is', () => {
      // given: the same verdict from two different states
      const noDir = compareWith(null, { absentCause: 'session-dir-missing' });
      const noRender = compareWith(null, { absentCause: 'not-rendered' });
      // then: the reason is not one fixed string for every cause
      expect(noDir.verdict).toBe('absent');
      expect(noRender.verdict).toBe('absent');
      expect(noDir.reason).toContain('no runtime directory');
      expect(noRender.reason).toContain('no render has been recorded');
      expect(noDir.reason).not.toBe(noRender.reason);
    });

    it('when either side has no token snapshot, should abstain — the moment cannot be established', () => {
      const noWitnessTokens = compareWith(witnessOf({ usageTokens: null }));
      const noProbeTokens = compareWith(witnessOf(), { peaksTokens: null });
      const noWindow = compareWith(witnessOf(), { peaksWindowTokens: null });
      for (const comparison of [noWitnessTokens, noProbeTokens, noWindow]) {
        expect(comparison.verdict).toBe('unverifiable');
        expect(describeHarnessWitness(comparison)).toBeNull();
      }
    });

    it('when the witness is too small a share of the window, should abstain', () => {
      // given: both sides describe the SAME moment at 2% of the window — an
      // exactly consistent witness. The residual is zero, and the answer is
      // still not `agree`: a 3% window difference would leave a residual of
      // 0.03 x 0.02 / 1.03 = 0.00058 here, far inside the budget's own
      // uncertainty, so no sample at this size can support the claim. 2% is
      // also far below any compact threshold, where the question does not
      // matter operationally.
      const comparison = compareWith(witnessOf({ usedPercentage: 0.02, usageTokens: 20_000 }), {
        peaksRatio: 0.02,
        peaksTokens: 20_000
      });
      expect(comparison.residual).toBeCloseTo(0, 10);
      expect(comparison.verdict).toBe('unverifiable');
    });
  });

  describe('(integration)', () => {
    it('when the window changes, should scale the rounding term and not the measured one', () => {
      // given: the same token count against two windows
      const small = witnessToleranceTokens({ windowTokens: 200_000, usedTokens: 300_000 });
      const large = witnessToleranceTokens({ windowTokens: 1_000_000, usedTokens: 300_000 });
      // then: rounding is a fraction OF THE WINDOW; the numerator term is a
      // fraction of the tokens and must not move with the window
      expect(large - small).toBeCloseTo(
        WITNESS_PERCENT_ROUNDING_FRACTION * (1_000_000 - 200_000),
        10
      );
      expect(small).toBeGreaterThan(WITNESS_NUMERATOR_FRACTION * 300_000);
      expect(witnessToleranceTokens({ windowTokens: WINDOW, usedTokens: 300_000 })).toBeCloseTo(
        5_510,
        10
      );
    });

    it('when the ratio sits where the sharpness gate decides the answer, should abstain', () => {
      // given: 120,000 of a 1,000,000 window, witnessed at the same moment. The
      // budget is 0.005 + 0.0017 x 0.12 = 0.005204, and a 3% window difference
      // would leave 0.03 x 0.12 / 1.03 = 0.0035 of residual — inside the
      // budget's own uncertainty, so no sample at this ratio can support an
      // `agree`, however good the token alignment.
      const comparison = compareWith(witnessOf({ usedPercentage: 0.12, usageTokens: 120_000 }), {
        peaksRatio: 0.12,
        peaksTokens: 120_000
      });
      // then: abstaining is the honest answer. (The arithmetic is written as
      // literals, not derived from the constants: an expectation recomputed
      // from the thing under test cannot notice that the thing moved, which is
      // how a gate of 0.05 once left every case here green.)
      expect(comparison.verdict).toBe('unverifiable');
      expect(comparison.tolerance).toBeCloseTo(0.005 + 0.0017 * 0.12, 10);
      expect((0.03 * 0.12) / 1.03).toBeLessThan(2 * comparison.tolerance!);
    });

    it('when the witness file was written by an earlier revision, should abstain rather than read it under the new rule', () => {
      // given: the file the cycle-0 writer left on disk — no
      // `usedPercentageRaw`, no `usedPercentageUnit`, and a `usedPercentage`
      // normalised by the OLD unit rule, which read the payload's bare `1` as a
      // fraction, i.e. 100% of the window. These files exist for anyone who ran
      // that revision.
      const root = makeProject();
      const dir = withSessionDir(root);
      writeFileSync(
        join(dir, 'harness-context-witness.json'),
        `${JSON.stringify({
          schemaVersion: 1,
          capturedAt: '2026-09-13T10:00:00.000Z',
          usedPercentage: 1,
          modelWindowTokens: WINDOW,
          usageTokens: 900_000,
          outerSessionId: null
        })}\n`,
        'utf8'
      );
      // when
      const comparison = compareWith(witnessAt(root));
      // then: the version is branched on, and the OLD value is not compared as
      // if it were current. The control is the bare-`1` capture case: the same
      // payload through the current writer reads 0.01 (a percent), which is
      // `agree` here — reading the stored 1 as if it were current would instead
      // report a confident disagreement and blame the two denominators for a
      // unit misfire.
      expect(comparison.verdict).toBe('unverifiable');
      expect(comparison.harnessPct).toBeNull();
      expect(comparison.reason).toContain('v1');
      expect(comparison.reason).toContain(`v${WITNESS_SCHEMA_VERSION}`);
      expect(describeHarnessWitness(comparison)).toBeNull();
    });

    it('should pin the witness schema version to its declared value', () => {
      // Also a literal, and now load-bearing: the comparison branches on this
      // value, so a silent bump re-reads every witness already on disk under a
      // rule it was not written with — which is the defect the branch exists to
      // prevent. Moving it must be a deliberate act with a migration, not a
      // side effect of adding a field.
      expect(WITNESS_SCHEMA_VERSION).toBe(2);
    });

    it('should report the real-world 3.3% window gap at every skew, not only at some', () => {
      // THE REGRESSION THIS PINS. With the sampling skew added to the budget
      // instead of subtracted from the deviation, this gap — 1,000,000 against
      // the harness's ~967,000, the smallest real denominator difference and
      // the one this slice exists to surface — was reported `agree` for skews
      // of 12,400 to 22,100 tokens, and gaps up to 5.3% never surfaced at all.
      const W = 1_000_000;
      const harnessWindow = W / 1.033;
      const peaksTokens = Math.round(0.96 * W);
      const verdicts = new Set<string>();
      for (let skew = 0; skew <= 0.03; skew += 0.0005) {
        const witnessTokens = peaksTokens - Math.round(skew * W);
        verdicts.add(
          compareHarnessWitness({
            witness: witnessOf({
              usedPercentage: witnessTokens / harnessWindow,
              usageTokens: witnessTokens
            }),
            peaksRatio: 0.96,
            peaksTokens,
            peaksWindowTokens: W,
            outerSessionId: null
          }).verdict
        );
      }
      expect([...verdicts]).toEqual(['disagree']);
    });
  });
});
