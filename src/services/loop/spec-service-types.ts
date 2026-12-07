// src/services/loop/spec-service-types.ts
//
// The shapes and defaults of a `LoopSpec` — the project-level spec origin the
// loop commands read and write. They left `spec-service.ts` so that module stays
// under the raw-line cap; every name is byte-identical and still exported from
// the original path.
/** Spec origin — exposed as part of `peaks loop spec` output. */
export type SpecOrigin =
  { kind: 'project'; path: string } | { kind: 'global'; path: string } | { kind: 'missing' };

export interface SpecEvaluatorEntry {
  readonly kind: string;
  readonly gate?: string;
  readonly scope?: string;
}

export interface SpecSlaEntry {
  readonly evaluator: string;
  readonly maxScore: number;
}

export type SpecTerminationStrategy = 'max-cycles' | 'monotonic-violation' | 'manual';

/** Default termination strategy — wired by `peaks loop run` so a
 *  spec.yaml produced by `loop spec bootstrap` actually drives the
 *  loop driver. Previously the string was declared-and-validated but
 *  never consumed (P0 in dogfood audit). */
export const MONOTONIC_TERMINATION: SpecTerminationStrategy = 'monotonic-violation';

/** Default max-cycles value (used when the strategy is `max-cycles`
 *  and the spec doesn't pin a value). Mirrors the slice dispatch
 *  prompt's `termination.maxCycles` default. */
export const DEFAULT_MAX_CYCLES = 5;

export interface SpecTermination {
  readonly strategy: SpecTerminationStrategy;
  readonly maxCycles?: number;
}

export interface LoopSpec {
  readonly schemaVersion: 1;
  readonly rid: string;
  readonly evaluators: readonly SpecEvaluatorEntry[];
  readonly sla: readonly SpecSlaEntry[];
  readonly termination: SpecTermination;
}

export interface SpecLintReport {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly normalizedSpec?: LoopSpec;
}
