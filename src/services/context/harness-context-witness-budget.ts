// src/services/context/harness-context-witness-budget.ts
//
// The comparison's budget and its explanatory sentences. The budget says how
// much of a difference two equal denominators can still produce; the reasons
// say, in the reader's own words, why a record could not be compared.

import {
  MIN_DETECTABLE_WINDOW_DIFFERENCE,
  WITNESS_NUMERATOR_FRACTION,
  WITNESS_PERCENT_ROUNDING_FRACTION,
  type HarnessContextWitness,
  type HarnessWitnessComparison,
  type WitnessAbsentCause
} from './harness-context-witness-model.js';

/** The four quantities a comparison carries about the two ratios. */
export type ComparisonNumbers = Pick<
  HarnessWitnessComparison,
  'harnessPct' | 'deviation' | 'residual' | 'tolerance'
>;

/** The values every non-numeric outcome carries. */
export const NO_NUMBERS: ComparisonNumbers = {
  harnessPct: null,
  deviation: null,
  residual: null,
  tolerance: null
};

/**
 * The budget, in tokens: what a difference between the two ratios can be
 * explained by WITHOUT the two denominators being different, once the sampling
 * skew has been taken out.
 *
 *   rounding     0.005 x window        — the harness's percentage is rounded
 *   numerator    0.0017 x usedTokens   — measured disagreement of the two sums
 *
 * Sample skew is deliberately NOT a term here: it is measured per sample from
 * the two token counts and subtracted from the deviation.
 */
export function witnessToleranceTokens(input: {
  readonly windowTokens: number;
  readonly usedTokens: number;
}): number {
  return (
    WITNESS_PERCENT_ROUNDING_FRACTION * input.windowTokens +
    WITNESS_NUMERATOR_FRACTION * input.usedTokens
  );
}

/**
 * Whether this sample can support an `agree`.
 *
 * `agree` is a claim that the two denominators MATCH. A window difference `d`
 * shows up in the residual as `-d x harnessPct/(1+d)` — it carries the
 * witness's ratio, not peaks-loop's. The observation also carries an error of
 * up to one budget. The smallest difference this guard claims to detect has to
 * leave a residual bigger than twice the budget, or it hides inside the
 * budget's own uncertainty and the strongest answer goes to a real gap.
 */
export function sampleSupportsAgreement(harnessPct: number, tolerance: number): boolean {
  const smallestGapSignal =
    (MIN_DETECTABLE_WINDOW_DIFFERENCE * Math.abs(harnessPct)) /
    (1 + MIN_DETECTABLE_WINDOW_DIFFERENCE);
  return smallestGapSignal > 2 * tolerance;
}

/** Which of the three `absent` states applies, in the reader's own words. */
export function absentReason(cause: WitnessAbsentCause): string {
  if (cause === 'session-dir-missing') {
    return 'this session has no runtime directory yet, so nothing has been captured for it';
  }
  if (cause === 'unreadable') {
    return (
      'a witness file exists for this session but could not be read as a record — the statusline DID ' +
      'render here, and its record is unreadable, malformed, or not the shape this reader expects'
    );
  }
  return 'no render has been recorded for this session — the statusline has not rendered through peaks-loop here';
}

/** Why a recorded render cannot be compared, in the reader's own words. */
export function unusableReason(witness: HarnessContextWitness): string {
  if (witness.usedPercentageRaw === null) {
    return 'the payload carried no `used_percentage`, so this render recorded nothing to compare';
  }
  if (witness.usedPercentageUnit === 'unestablished') {
    return (
      `the payload reported used_percentage ${witness.usedPercentageRaw} and carried no token snapshot ` +
      'to settle whether that is a fraction or a percent; the raw value is recorded, and no comparison is ' +
      'made from it'
    );
  }
  return (
    `the payload reported used_percentage ${witness.usedPercentageRaw}, which is on neither scale ` +
    '(a 0..1 fraction or a 0..100 percent); the raw value is recorded, and no comparison is made from it'
  );
}
