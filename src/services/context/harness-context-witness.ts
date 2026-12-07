/**
 * Harness context witness — peaks-loop's second scale, captured from the
 * harness instead of re-derived by peaks-loop.
 *
 * The harness pipes a JSON session payload on the statusline command's stdin,
 * and that payload is the ONLY supported programming channel that carries the
 * harness's OWN context numbers (`context_window.used_percentage` and
 * `context_window.context_window_size`). peaks-loop's own ratio is derived
 * separately (transcript estimate) and divides by a window peaks-loop writes
 * into the harness's settings. Two derivations, two authors — and nothing
 * compared them. This entry point is the comparison.
 *
 * WHAT IS NOT COMPARED, and why — read before changing anything here:
 * `context_window_size` is the MODEL window. peaks-loop's denominator is the
 * AUTO-COMPACT window it configures. They are semantically different objects
 * that happen to be equal on some machines. The comparison is therefore
 * `peaks ratio` vs `used_percentage` — two fractions "used / some window" —
 * and NEVER a comparison of the two windows as if they were one field.
 *
 * WHY A THIRD ANSWER. This guard has three outcomes, not two: after "they
 * agree" and "they disagree" there is "this sample cannot tell". A guard with
 * only two answers cannot distinguish "correctly silent" from "broken".
 * `unverifiable` is the third answer, and it is the honest one whenever the
 * two numbers are not known to describe the same moment — and also whenever
 * the sample is too coarse to separate a real window difference from the
 * budget's own uncertainty.
 *
 * THE FILE IS A RENDER LEDGER, NOT ONLY A WITNESS. It is written on every
 * render that receives a payload, including a render whose payload carried no
 * usable percentage. That is what makes `absent` diagnosable: "no file" means
 * nothing rendered here, and "a file with no percentage" means one did and its
 * payload had nothing to read. A lower-information render never overwrites a
 * higher-information one.
 *
 * The implementation is split into siblings: the model (types, constants,
 * percentage reader), the parser, the file store, and the comparison. This
 * module re-exports every part of the public surface so importers keep their
 * path, and keeps the CLI convenience that reads and compares in one call.
 */
import { existsSync } from 'node:fs';
import { getSessionDir } from '../session/getSessionDir.js';
import { compareHarnessWitness } from './harness-context-witness-compare.js';
import type { HarnessWitnessComparison } from './harness-context-witness-model.js';
import { readHarnessWitness } from './harness-context-witness-store.js';

export {
  HARNESS_CONTEXT_WITNESS_FILE,
  WITNESS_SCHEMA_VERSION,
  WITNESS_PERCENT_ROUNDING_FRACTION,
  WITNESS_NUMERATOR_FRACTION,
  MIN_DETECTABLE_WINDOW_DIFFERENCE,
  type PercentageUnit,
  type HarnessContextWitness,
  type WitnessVerdict,
  type WitnessAbsentCause,
  type HarnessWitnessComparison
} from './harness-context-witness-model.js';
export { parseHarnessWitness } from './harness-context-witness-parse.js';
export {
  harnessWitnessPath,
  writeHarnessWitness,
  readHarnessWitness,
  type HarnessWitnessRead
} from './harness-context-witness-store.js';
export { witnessToleranceTokens } from './harness-context-witness-budget.js';
export { compareHarnessWitness } from './harness-context-witness-compare.js';
export { describeHarnessWitness } from './harness-context-witness-describe.js';

/** Convenience for the CLI: read + compare in one call. */
export function readAndCompareHarnessWitness(input: {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly peaksRatio: number;
  readonly peaksTokens: number | null;
  readonly peaksWindowTokens: number | null;
  readonly outerSessionId: string | null;
}): HarnessWitnessComparison {
  const read = readHarnessWitness({ projectRoot: input.projectRoot, sessionId: input.sessionId });
  return compareHarnessWitness({
    witness: read.kind === 'valid' ? read.witness : null,
    peaksRatio: input.peaksRatio,
    peaksTokens: input.peaksTokens,
    peaksWindowTokens: input.peaksWindowTokens,
    outerSessionId: input.outerSessionId,
    // Only the reader knows the session directory, so only the reader can tell
    // the two no-file states apart. The third cause is not a directory
    // question — `invalid` IS the fact that a render happened — so it is
    // answered by the read and never falls through to the ternary.
    absentCause:
      read.kind === 'invalid'
        ? 'unreadable'
        : existsSync(getSessionDir(input.projectRoot, input.sessionId))
          ? 'not-rendered'
          : 'session-dir-missing'
  });
}
