/**
 * `src/services/evolution/evolution-errors.ts`
 *
 * The integrity error the ratchet raises at its service boundary. It lives in
 * its own module so the service, the measured-proposal loader and the holdout
 * guard can all throw the same class without importing the service itself.
 */

export type EvolutionIntegrityErrorCode =
  | 'EVOLUTION_MULTI_OBJECT'
  | 'EVOLUTION_MULTI_DIMENSION'
  | 'EVOLUTION_SELF_SCORE'
  | 'EVOLUTION_DELTA_BELOW_THRESHOLD'
  | 'EVOLUTION_MISSING_USER_CONFIRMATION'
  | 'EVOLUTION_BELOW_RUBRIC'
  | 'EVOLUTION_POLICY_REQUIRES_MEASUREMENT'
  | 'EVOLUTION_MANUAL_SCORE_REFUSED'
  | 'EVOLUTION_BENCHMARK_NOT_FOUND'
  | 'EVOLUTION_MEASUREMENT_INVALID'
  | 'EVOLUTION_HOLDOUT_BENCHMARK_MISMATCH';

export class EvolutionIntegrityError extends Error {
  readonly code: EvolutionIntegrityErrorCode;
  readonly findings: ReadonlyArray<{ path: string; message: string }>;

  constructor(
    code: EvolutionIntegrityErrorCode,
    message: string,
    findings: ReadonlyArray<{ path: string; message: string }> = []
  ) {
    super(message);
    this.name = 'EvolutionIntegrityError';
    this.code = code;
    this.findings = findings;
  }
}
