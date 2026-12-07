// src/services/context/harness-context-witness-compare.ts
//
// The comparison between peaks-loop's own ratio and the harness's percentage.
// Three answers, not two: "they agree", "they disagree", and "this sample
// cannot tell". The residual is the deviation with the measured sampling skew
// subtracted, so the only thing it can still carry is a denominator gap.

import {
  WITNESS_SCHEMA_VERSION,
  type HarnessContextWitness,
  type HarnessWitnessComparison,
  type WitnessAbsentCause,
  type WitnessVerdict
} from './harness-context-witness-model.js';
import {
  NO_NUMBERS,
  absentReason,
  sampleSupportsAgreement,
  unusableReason,
  witnessToleranceTokens,
  type ComparisonNumbers
} from './harness-context-witness-budget.js';

type ComparisonBase = Pick<
  HarnessWitnessComparison,
  | 'peaksRatio'
  | 'peaksTokens'
  | 'witnessTokens'
  | 'witnessedAt'
  | 'witnessRawPercentage'
  | 'witnessPercentageUnit'
>;

/** Every field a comparison carries besides its verdict and reason. */
function comparisonBase(input: {
  readonly witness: HarnessContextWitness | null;
  readonly peaksRatio: number;
  readonly peaksTokens: number | null;
}): ComparisonBase {
  return {
    peaksRatio: input.peaksRatio,
    peaksTokens: input.peaksTokens,
    witnessTokens: input.witness?.usageTokens ?? null,
    witnessedAt: input.witness?.capturedAt ?? null,
    witnessRawPercentage: input.witness?.usedPercentageRaw ?? null,
    witnessPercentageUnit: input.witness?.usedPercentageUnit ?? null
  };
}

function outcome(
  base: ComparisonBase,
  verdict: WitnessVerdict,
  reason: string | null,
  numbers: ComparisonNumbers
): HarnessWitnessComparison {
  return { ...base, verdict, reason, ...numbers };
}

function absentComparison(
  input: { readonly absentCause?: WitnessAbsentCause },
  base: ComparisonBase
): HarnessWitnessComparison {
  return outcome(base, 'absent', absentReason(input.absentCause ?? 'not-rendered'), NO_NUMBERS);
}

function schemaMismatchComparison(
  witness: HarnessContextWitness,
  base: ComparisonBase
): HarnessWitnessComparison {
  return outcome(
    base,
    'unverifiable',
    `this witness was recorded under schema v${witness.schemaVersion} and this revision reads ` +
      `v${WITNESS_SCHEMA_VERSION}, which do not agree on what the recorded percentage means; it is not ` +
      'compared, and the next render replaces it',
    NO_NUMBERS
  );
}

/** Two resolvable session ids that differ; a missing field is never a refusal. */
function isForeignSession(witness: HarnessContextWitness, outerSessionId: string | null): boolean {
  return (
    witness.outerSessionId !== null &&
    outerSessionId !== null &&
    witness.outerSessionId !== outerSessionId
  );
}

function foreignSessionComparison(
  input: { readonly peaksRatio: number },
  witness: HarnessContextWitness,
  base: ComparisonBase
): HarnessWitnessComparison {
  return outcome(
    base,
    'foreign-session',
    'the witness names a different harness session, so it says nothing about this one',
    {
      harnessPct: witness.usedPercentage,
      deviation: witness.usedPercentage === null ? null : input.peaksRatio - witness.usedPercentage,
      residual: null,
      tolerance: null
    }
  );
}

function unusablePercentageComparison(
  witness: HarnessContextWitness,
  base: ComparisonBase
): HarnessWitnessComparison {
  return outcome(base, 'unverifiable', unusableReason(witness), NO_NUMBERS);
}

function missingSnapshotComparison(
  input: { readonly peaksRatio: number },
  harnessPct: number,
  base: ComparisonBase
): HarnessWitnessComparison {
  return outcome(
    base,
    'unverifiable',
    'the probe and the witness do not both carry a token snapshot, so the two numbers cannot be shown to describe the same moment',
    {
      harnessPct,
      deviation: input.peaksRatio - harnessPct,
      residual: null,
      tolerance: null
    }
  );
}

/** The three numbers both sides must carry before a comparison is even possible. */
function tokenSnapshotOf(
  input: {
    readonly peaksTokens: number | null;
    readonly peaksWindowTokens: number | null;
  },
  witness: HarnessContextWitness
): { windowTokens: number; peaksTokens: number; witnessTokens: number } | null {
  const windowTokens = input.peaksWindowTokens;
  const peaksTokens = input.peaksTokens;
  const witnessTokens = witness.usageTokens;
  if (
    windowTokens === null ||
    windowTokens <= 0 ||
    peaksTokens === null ||
    witnessTokens === null
  ) {
    return null;
  }
  return { windowTokens, peaksTokens, witnessTokens };
}

/**
 * The decision once both token snapshots are known. `disagree` only claims that
 * SOME difference exists, and a residual past the budget is exactly that claim
 * — sound at any ratio, any witness age. `agree` claims there is no
 * difference, which needs the sample to be sharp enough to support it.
 */
function decideOnSample(input: {
  readonly peaksRatio: number;
  readonly harnessPct: number;
  readonly windowTokens: number;
  readonly peaksTokens: number;
  readonly witnessTokens: number;
  readonly base: ComparisonBase;
}): HarnessWitnessComparison {
  const deviation = input.peaksRatio - input.harnessPct;
  const skewRatio = (input.peaksTokens - input.witnessTokens) / input.windowTokens;
  const residual = deviation - skewRatio;
  const tolerance =
    witnessToleranceTokens({
      windowTokens: input.windowTokens,
      usedTokens: input.peaksTokens
    }) / input.windowTokens;
  if (Math.abs(residual) > tolerance) {
    return outcome(input.base, 'disagree', null, {
      harnessPct: input.harnessPct,
      deviation,
      residual,
      tolerance
    });
  }
  if (!sampleSupportsAgreement(input.harnessPct, tolerance)) {
    return outcome(
      input.base,
      'unverifiable',
      'the witness covers too small a share of the harness window for this sample to separate a real window difference from the budget’s own uncertainty',
      { harnessPct: input.harnessPct, deviation, residual, tolerance }
    );
  }
  return outcome(input.base, 'agree', null, {
    harnessPct: input.harnessPct,
    deviation,
    residual,
    tolerance
  });
}

/**
 * Compare peaks-loop's ratio with the harness's own percentage.
 *
 * Two identifiers must match before any comparison is allowed: the SESSION — a
 * witness written by another harness session is not evidence about this one,
 * refused only when both ids resolve and differ — and the MOMENT, decided by
 * the token counts.
 *
 * The moment is REMOVED, not budgeted. If the two ratios share a denominator
 * W, `peaksRatio - harnessPct == (peaksTokens - witnessTokens) / W` holds
 * identically. Subtracting the measured skew from the deviation and testing
 * the remainder against a budget that contains only rounding and numerator
 * disagreement makes the test invariant to skew by construction.
 */
export function compareHarnessWitness(input: {
  readonly witness: HarnessContextWitness | null;
  readonly peaksRatio: number;
  readonly peaksTokens: number | null;
  readonly peaksWindowTokens: number | null;
  readonly outerSessionId: string | null;
  readonly absentCause?: WitnessAbsentCause;
}): HarnessWitnessComparison {
  const base = comparisonBase(input);
  const witness = input.witness;
  if (witness === null) return absentComparison(input, base);
  // The version is the record's own statement of which unit rule normalised
  // `usedPercentage`. Reading an older record under the current rule takes a
  // value under a rule it was not written for, so the honest answer is to
  // abstain and let the next render replace it.
  if (witness.schemaVersion !== WITNESS_SCHEMA_VERSION) {
    return schemaMismatchComparison(witness, base);
  }
  if (isForeignSession(witness, input.outerSessionId)) {
    return foreignSessionComparison(input, witness, base);
  }
  const harnessPct = witness.usedPercentage;
  if (harnessPct === null) return unusablePercentageComparison(witness, base);
  const snapshot = tokenSnapshotOf(input, witness);
  if (snapshot === null) return missingSnapshotComparison(input, harnessPct, base);
  return decideOnSample({
    peaksRatio: input.peaksRatio,
    harnessPct,
    windowTokens: snapshot.windowTokens,
    peaksTokens: snapshot.peaksTokens,
    witnessTokens: snapshot.witnessTokens,
    base
  });
}
