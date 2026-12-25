/**
 * `src/services/observability/benchmark-paired.ts`
 *
 * Paired comparison for the longitudinal benchmark: match the same `(rid, state)`
 * keys measured before and after, count the paired outcomes, and report the
 * exact two-sided McNemar p-value over the discordant pairs. Pure and derived at
 * read time — never stored in a measurement record, so its content hash and
 * schema stay unchanged.
 */

import { round2 } from './benchmark-split.js';
import type { BenchmarkKey } from './benchmark-types.js';

const KEY_SEPARATOR = '\u0000';
const DELTA_PP_SCALE = 100;
const LN2 = Math.log(2);

const PAIRED_ONLY_LIMITATION =
  'paired-only: only keys present in both before and after are paired; unmatched keys are excluded';
const MCNEMAR_LIMITATION =
  'mcnemar-exact: the p-value uses discordant pairs only and assumes independent pairs; it is not a causal claim';

/** A measurement or artifact carrying the key arrays of either split. */
export type PairedComparisonSubject = {
  readonly evaluation?: { readonly keys: readonly BenchmarkKey[] };
  readonly holdout?: { readonly keys: readonly BenchmarkKey[] };
};

export type BenchmarkPairedComparison = {
  readonly pairedKeys: number;
  readonly onlyBeforeKeys: number;
  readonly onlyAfterKeys: number;
  readonly improved: number;
  readonly regressed: number;
  readonly bothPass: number;
  readonly bothFail: number;
  readonly netFirstPassDeltaPp: number;
  readonly discordant: number;
  readonly mcnemarExactP: number;
  readonly limitations: string[];
};

function keyId(key: BenchmarkKey): string {
  return `${key.rid}${KEY_SEPARATOR}${key.state}`;
}

function keysById(subject: PairedComparisonSubject): Map<string, boolean> {
  const byId = new Map<string, boolean>();
  for (const split of [subject.evaluation, subject.holdout]) {
    for (const key of split?.keys ?? []) byId.set(keyId(key), key.firstPass);
  }
  return byId;
}

/**
 * Exact two-sided McNemar p-value: twice the lower binomial tail of the
 * discordant count with p = 0.5, capped at 1. Log terms are accumulated from
 * k = 0 to the smaller count so neither the binomial coefficient nor 2^-n
 * overflows or underflows.
 */
function mcnemarExactP(improved: number, regressed: number): number {
  const discordant = improved + regressed;
  if (discordant === 0) return 1;
  const smaller = Math.min(improved, regressed);
  const logs: number[] = [-discordant * LN2];
  let logTerm = logs[0] ?? 0;
  for (let k = 1; k <= smaller; k += 1) {
    logTerm += Math.log(discordant - k + 1) - Math.log(k);
    logs.push(logTerm);
  }
  const peak = logs[logs.length - 1] ?? 0;
  let sum = 0;
  for (const value of logs) sum += Math.exp(value - peak);
  return Math.min(1, 2 * Math.exp(peak) * sum);
}

/** Compare the overlapping `(rid, state)` keys measured before and after. */
export function buildPairedComparison(
  before: PairedComparisonSubject,
  after: PairedComparisonSubject
): BenchmarkPairedComparison {
  const beforeById = keysById(before);
  const afterById = keysById(after);
  let pairedKeys = 0;
  let improved = 0;
  let regressed = 0;
  let bothPass = 0;
  let bothFail = 0;
  for (const [id, beforePass] of beforeById) {
    const afterPass = afterById.get(id);
    if (afterPass === undefined) continue;
    pairedKeys += 1;
    if (!beforePass && afterPass) improved += 1;
    else if (beforePass && !afterPass) regressed += 1;
    else if (beforePass && afterPass) bothPass += 1;
    else bothFail += 1;
  }
  const onlyBeforeKeys = beforeById.size - pairedKeys;
  const onlyAfterKeys = afterById.size - pairedKeys;
  const netFirstPassDeltaPp =
    pairedKeys === 0 ? 0 : round2(((improved - regressed) / pairedKeys) * DELTA_PP_SCALE);
  return {
    pairedKeys,
    onlyBeforeKeys,
    onlyAfterKeys,
    improved,
    regressed,
    bothPass,
    bothFail,
    netFirstPassDeltaPp,
    discordant: improved + regressed,
    mcnemarExactP: mcnemarExactP(improved, regressed),
    limitations: [PAIRED_ONLY_LIMITATION, MCNEMAR_LIMITATION]
  };
}
