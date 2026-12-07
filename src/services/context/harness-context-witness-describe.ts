// src/services/context/harness-context-witness-describe.ts
//
// The one-way sentence for a disagreeing witness. Advising, never asking: an
// auto-compact observation must never become a user question.

import type { HarnessWitnessComparison } from './harness-context-witness-model.js';

function percentText(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function skewClause(skew: number | null): string {
  return skew === null
    ? ''
    : `, of which the measured sampling skew explains ${percentText(Math.abs(skew))}`;
}

function readAsSuffix(comparison: HarnessWitnessComparison): string {
  if (comparison.witnessPercentageUnit === null) return '';
  return ` (raw ${comparison.witnessRawPercentage}, read as a ${comparison.witnessPercentageUnit})`;
}

/**
 * The sentence states the quantity that decided it (the residual, after the
 * measured skew was removed) and the raw harness value with the reading that
 * was taken from it. Both are there so a reader can tell a real denominator
 * difference from a unit misread without going back to the file.
 */
export function describeHarnessWitness(comparison: HarnessWitnessComparison): string | null {
  if (comparison.verdict !== 'disagree') return null;
  const skew =
    comparison.deviation === null || comparison.residual === null
      ? null
      : comparison.deviation - comparison.residual;
  return (
    `Harness context witness disagrees: the harness reports ${percentText(comparison.harnessPct ?? 0)} used${readAsSuffix(comparison)}, ` +
    `peaks-loop computes ${percentText(comparison.peaksRatio)} (deviation ${percentText(Math.abs(comparison.deviation ?? 0))}` +
    `${skewClause(skew)}, ` +
    `leaving ${percentText(Math.abs(comparison.residual ?? 0))} against a budget of ${percentText(comparison.tolerance ?? 0)}). ` +
    'The two ratios do not share a denominator: ' +
    "peaks-loop's configured auto-compact window and the harness's effective auto-compact window are " +
    'different numbers. Nothing is blocked.'
  );
}
