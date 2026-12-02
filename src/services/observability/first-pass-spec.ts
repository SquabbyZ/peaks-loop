/**
 * `src/services/observability/first-pass-spec.ts`
 *
 * The versioned evaluator spec for the role first-pass projection. The
 * thresholds are reviewable defaults, not laws: changing them is a spec
 * edit, and the spec travels verbatim in every artifact and envelope so a
 * reader always knows which thresholds produced a verdict.
 */

export const FIRST_PASS_SIGNAL = 'role-first-pass' as const;

export type FirstPassSpec = {
  /** Increments when a threshold below changes meaning. */
  readonly specVersion: number;
  /** Above this share of unmeasured keys the window is insufficient data. */
  readonly unmeasuredMaxShare: number;
  /** Below this many measured keys the window is insufficient data. */
  readonly measuredMinKeys: number;
  /** Percentage points a role's first-pass rate must gain to claim improve. */
  readonly improvementMinDeltaPp: number;
};

export const FIRST_PASS_SPEC: FirstPassSpec = {
  specVersion: 1,
  unmeasuredMaxShare: 0.2,
  measuredMinKeys: 30,
  improvementMinDeltaPp: 5
};
