// src/services/context/harness-context-witness-model.ts
//
// Types, constants and the percentage reader for the harness context witness.
// The parser, the file store and the comparison are siblings; none of them is
// imported here, so this module has no dependency on the rest of the family.

export const HARNESS_CONTEXT_WITNESS_FILE = 'harness-context-witness.json';
export const WITNESS_SCHEMA_VERSION = 2;

/**
 * Contributor 1 of the budget: the harness reports a rounded percentage.
 * "Pre-calculated percentage of context window used" is not documented as
 * fractional, so the conservative reading is an integer percent, i.e. up to
 * ±0.5 percentage points = ±0.005 of the window. If the real payload turns out
 * to carry decimals this term shrinks tenfold and the guard gets sharper.
 */
export const WITNESS_PERCENT_ROUNDING_FRACTION = 0.005;

/**
 * Contributor 2: the two sides do not sum exactly the same token quantities.
 * Measured on 2026-09-13: the harness's own pre-compact count (963,306 tokens)
 * exceeded peaks-loop's transcript estimate (961,658) by 1,648 tokens = 0.171%.
 * Used as a fraction of the tokens, not of the window.
 */
export const WITNESS_NUMERATOR_FRACTION = 0.0017;

/**
 * The smallest window difference this guard claims to detect, and therefore
 * the yardstick for "is this sample sharp enough to answer at all".
 *
 * The harness compacts a native-1M model at ~967,000 by default while
 * peaks-loop writes the model ceiling, so 1,000,000 vs 967,000 — a 3.3%
 * difference — is the smallest real-world disagreement between the two
 * denominators today. Anything the guard reports as "agree" while its own
 * budget is wider than that difference is a claim it cannot support.
 *
 * The constant is a floor on the SAMPLE, and the sample it floors is the
 * witness's, not peaks-loop's: a gap of this size leaves a residual
 * proportional to the witness's ratio, so a stale or low witness shrinks the
 * signal while the budget's rounding term does not shrink with it. See
 * `sampleSupportsAgreement` in the budget sibling, where it is applied.
 */
export const MIN_DETECTABLE_WINDOW_DIFFERENCE = 0.03;

/**
 * The largest raw value a FRACTION reading can carry. Above it the fraction
 * reading is out of range, so the value has exactly ONE in-range reading —
 * percent — and the unit needs no other evidence.
 */
const FRACTION_MAX = 1;

/** Upper bound of a sane percentage scale; above this the payload is not a percent. */
const PERCENT_SCALE_MAX = 100;

/**
 * The two readings of a raw value differ by exactly 100x, so their geometric
 * midpoint sits at `raw / 10`. The divisor is named so the reader's arithmetic
 * states its meaning rather than carrying a bare literal.
 */
const GEOMETRIC_MIDPOINT_DIVISOR = 10;

/** The three prompt-side components peaks-loop's own `rawTokens` sums. */
const USAGE_TOKEN_KEYS = [
  'input_tokens',
  'cache_read_input_tokens',
  'cache_creation_input_tokens'
] as const;

/**
 * Which of the two in-range readings of a raw percentage was taken, or that
 * neither could be taken. `unestablished` is not a reading: the payload said a
 * percentage and carried nothing that could settle which scale it is on.
 */
export type PercentageUnit = 'fraction' | 'percent' | 'unestablished';

/**
 * A harness context snapshot, as written to
 * `<projectRoot>/.peaks/_runtime/<sessionId>/harness-context-witness.json`.
 *
 * The path is peaks-loop's own session runtime directory — deliberately NOT
 * the harness's settings file or any other harness-owned location.
 */
export interface HarnessContextWitness {
  readonly schemaVersion: number;
  /** When peaks-loop received the render payload. */
  readonly capturedAt: string;
  /**
   * `context_window.used_percentage`, normalised to 0..1. `null` when this
   * render's payload had no percentage this module could read — the record is
   * still written, because "a render happened and carried nothing usable" is
   * a different fact from "nothing rendered", and the two are told apart by
   * exactly this file existing or not.
   */
  readonly usedPercentage: number | null;
  /**
   * The payload's `used_percentage` VERBATIM, before any normalisation. Kept
   * so a human can tell a unit misread from a real disagreement: the number
   * above is a 0..1 fraction and this one is not, and only this one shows what
   * the harness actually said.
   */
  readonly usedPercentageRaw: number | null;
  /** Which reading `usedPercentage` was normalised from, or why none was taken. */
  readonly usedPercentageUnit: PercentageUnit | null;
  /** `context_window.context_window_size`. Recorded, never the comparison's denominator. */
  readonly modelWindowTokens: number | null;
  /**
   * Sum of the prompt-side `context_window.current_usage` components. This is
   * the ALIGNMENT KEY: comparing it with a probe's `rawTokens` is how the
   * guard learns whether the two numbers describe the same API response, and
   * therefore how much of any difference is sampling skew rather than a real
   * disagreement. `output_tokens` is excluded so the sum is the same quantity
   * peaks-loop's transcript estimate sums.
   */
  readonly usageTokens: number | null;
  /** The harness session id from the payload, for the foreign-session check. */
  readonly outerSessionId: string | null;
}

export type WitnessVerdict = 'absent' | 'foreign-session' | 'unverifiable' | 'agree' | 'disagree';

/**
 * Why there is no witness to compare. The first two leave the same file system
 * state — no file — so the caller, which knows the session directory, resolves
 * which applies and this module turns it into a sentence.
 *
 * The third (`unreadable`) is decided by the READ, not by the directory: a
 * file that exists but cannot be used is evidence that a render DID happen, so
 * calling it `not-rendered` names the wrong cause.
 */
export type WitnessAbsentCause = 'session-dir-missing' | 'not-rendered' | 'unreadable';

export interface HarnessWitnessComparison {
  readonly verdict: WitnessVerdict;
  /** Why the verdict is what it is, when it is not `agree` / `disagree`. */
  readonly reason: string | null;
  readonly harnessPct: number | null;
  readonly peaksRatio: number;
  /** `peaksRatio - harnessPct`; `null` when the harness side is unknown. */
  readonly deviation: number | null;
  /**
   * The quantity the verdict is actually decided on: `deviation` minus the
   * sampling skew the two token snapshots measure. Equal denominators put this
   * at zero no matter how stale the witness is, so a non-zero residual is the
   * window difference itself rather than the sample's age.
   */
  readonly residual: number | null;
  /** The budget `residual` was tested against, as a fraction of the window. */
  readonly tolerance: number | null;
  readonly witnessedAt: string | null;
  readonly witnessTokens: number | null;
  readonly peaksTokens: number | null;
  /** The harness's raw `used_percentage`, verbatim — see `usedPercentageRaw`. */
  readonly witnessRawPercentage: number | null;
  /** Which reading produced `harnessPct`, so a unit misread is visible. */
  readonly witnessPercentageUnit: PercentageUnit | null;
}

/** The outcome of `resolvePercentage`: a normalised value, the raw value, and the reading taken. */
export interface PercentageResolution {
  readonly value: number | null;
  readonly raw: number | null;
  readonly unit: PercentageUnit | null;
}

export function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Pick the reading of a raw `used_percentage` whose unit the payload does not
 * state.
 *
 * Above `FRACTION_MAX` only the percent reading is in range, so the value
 * decides. At or below it both readings are in range and the value cannot
 * decide, so the witness's OWN token snapshot does: the two readings differ by
 * exactly 100x, which puts their geometric midpoint at `raw / 10`.
 * `unestablished` when the payload did not carry enough to compute that ratio:
 * the value is in range on both scales and nothing in the payload says which
 * one the harness meant.
 *
 * NOTE: this reads the harness's field against the harness's own window. It is
 * not the comparison's denominator (see the model header).
 */
export function readPercentageUnit(raw: number, tokensPerWindow: number | null): PercentageUnit {
  if (raw > FRACTION_MAX) return 'percent';
  if (tokensPerWindow === null) return 'unestablished';
  return tokensPerWindow < raw / GEOMETRIC_MIDPOINT_DIVISOR ? 'percent' : 'fraction';
}

/**
 * Normalise a harness percentage to 0..1, keeping the raw value either way.
 *
 * A value on neither scale (negative, or above 100) is refused rather than
 * clamped — a witness nobody can interpret must not be compared — but it is
 * still RETURNED with its raw value attached, because discarding it is what
 * left a refused payload indistinguishable from a render that never happened.
 *
 * A value that is in range on BOTH scales, with no snapshot to settle which,
 * is refused the same way — no reading is taken.
 */
export function resolvePercentage(
  raw: unknown,
  tokensPerWindow: number | null
): PercentageResolution {
  const value = finiteNumber(raw);
  if (value === null || value < 0 || value > PERCENT_SCALE_MAX) {
    return { value: null, raw: value, unit: null };
  }
  const unit = readPercentageUnit(value, tokensPerWindow);
  if (unit === 'unestablished') return { value: null, raw: value, unit };
  return { value: unit === 'percent' ? value / PERCENT_SCALE_MAX : value, raw: value, unit };
}

/** Sum the prompt-side usage components, or `null` when none is present. */
export function sumUsageTokens(currentUsage: unknown): number | null {
  if (currentUsage === null || typeof currentUsage !== 'object' || Array.isArray(currentUsage)) {
    return null;
  }
  const record = currentUsage as Record<string, unknown>;
  let sum = 0;
  let seen = false;
  for (const key of USAGE_TOKEN_KEYS) {
    const value = finiteNumber(record[key]);
    if (value !== null) {
      sum += value;
      seen = true;
    }
  }
  return seen ? sum : null;
}
