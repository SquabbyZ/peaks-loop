import type { SpecTerminationStrategy } from './spec-service.js';
import type { EvaluatorVerdictEnvelope } from './evaluator-dispatcher.js';
import type { MonotonicReport, MonotonicScoreRow } from './monotonic-guard.js';

export type RunDriverCode =
  | 'RUN_OK'
  | 'RUN_OK_REGRESSION'
  | 'SPEC_NOT_FOUND'
  | 'SPEC_INVALID'
  | 'UNKNOWN_TERMINATION_STRATEGY'
  | 'MONOTONICITY_VIOLATION'
  | 'EVALUATOR_THREW'
  | 'LOCKED'
  | 'EVALUATOR_UNKNOWN'
  | 'RUN_FAILED';

export interface RunDriverOptions {
  readonly projectRoot: string;
  readonly sid: string;
  readonly rid: string;
  /** Monotonic threshold (0..1). Default 0.05. */
  readonly threshold?: number;
  /** Override the strategy (otherwise read from spec.yaml). */
  readonly strategyOverride?: SpecTerminationStrategy;
  /** Override max-cycles (otherwise read from spec.yaml). */
  readonly maxCyclesOverride?: number;
  /** When true, persist cycle rows + a summary.json to disk. Default true. */
  readonly persist?: boolean;
  /** Test seam: when set, used as the dispatch path instead of `node bin/peaks.js`. */
  readonly peaksBin?: string;
  /** Test seam: when set, replaces the per-evaluator dispatcher (no shell-out). */
  readonly dispatchOverride?: (
    kind: string,
    ctx: { projectRoot: string; rid: string; sid: string }
  ) => EvaluatorVerdictEnvelope;
}

export interface CycleRecord {
  readonly cycle: number;
  readonly rows: readonly MonotonicScoreRow[];
  readonly persistedAt: string | null;
  readonly monotonicReport: MonotonicReport;
}

export interface RunDriverResult {
  readonly code: RunDriverCode;
  readonly ok: boolean;
  readonly message: string;
  readonly strategy: SpecTerminationStrategy | 'unknown';
  readonly maxCycles: number;
  readonly cycles: readonly CycleRecord[];
  readonly finalReport: MonotonicReport | null;
  readonly summary: {
    readonly reachedMaxCycles: boolean;
    readonly regressionCount: number;
    readonly totalCycles: number;
  };
}
