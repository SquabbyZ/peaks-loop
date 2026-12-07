// src/services/loop/evaluator-dispatcher-types.ts
//
// The verdict envelope and dispatch options the evaluator dispatcher shares with
// its envelope parsers and per-kind senders. They left
// `evaluator-dispatcher.ts` so that module stays under the raw-line cap; the
// type is byte-identical and still exported from the original path.
import type { EvaluatorKind } from '../workflow/workflow-spec.js';

/** Standard evaluator verdict envelope — matches the union members
 *  consumed by `envelopesToAggregatorInput`. */
export interface EvaluatorVerdictEnvelope {
  readonly kind: EvaluatorKind;
  readonly passed: boolean;
  readonly gateAction: 'pass' | 'warn' | 'block';
  /** Severity-graded violations (file + line + hint). */
  readonly violations: ReadonlyArray<{
    readonly severity: 'CRITICAL' | 'HIGH' | 'MED' | 'LOW';
    readonly file: string;
    readonly line: number;
    readonly hint: string;
    readonly dimension?: string;
  }>;
  /** Summary line; surfaced in the nextActions list. */
  readonly summary: string;
  /** Wall-time the evaluator took (seconds). */
  readonly wallSeconds: number;
  /** When true, the evaluator fell back to a stub because the binary was
   *  unavailable in this environment. Surfaces in the verdict envelope so
   *  the user can rerun on a real peaks-loop install. */
  readonly degraded: boolean;
}

export interface DispatchOptions {
  readonly projectRoot: string;
  readonly rid: string;
  /** Session id — required by `monotonic-improvement` so the guard
   *  can read the prior cycle from the slice dir. Other evaluators
   *  ignore it. */
  readonly sessionId?: string;
  readonly scope?: string;
  readonly threshold?: string;
  /** Override the peaks binary path (default: `node bin/peaks.js` from cwd). */
  readonly peaksBin?: string;
}

/** Longest slice of raw stdout a degraded envelope carries as its summary. */
export const STDOUT_SUMMARY_MAX_CHARS = 200;
