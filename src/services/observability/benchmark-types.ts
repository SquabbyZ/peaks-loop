/**
 * `src/services/observability/benchmark-types.ts`
 *
 * The shapes a benchmark artifact and a runtime measurement record carry, plus
 * the one error type the benchmark services raise. The splits hold the frozen
 * key set itself, so a measurement can be recomputed and compared rather than
 * trusted as a bare number.
 */

import type { FirstPassSpec } from './first-pass-spec.js';
import type { BENCHMARK_KEY_ORDER, BENCHMARK_SAMPLING_RULE } from './benchmark-spec.js';

export type BenchmarkPhase = 'before' | 'after';

/** One measured `(sliceRid, detail.to)` key and its first measurable instant. */
export type BenchmarkKey = {
  readonly rid: string;
  readonly state: string;
  readonly role: string;
  readonly firstPass: boolean;
  readonly at: string;
};

export type BenchmarkRoleRow = {
  readonly role: string;
  readonly keys: number;
  readonly firstPass: number;
  readonly blocked: number;
  readonly firstPassRate: number;
};

export type BenchmarkSplit = {
  readonly keys: readonly BenchmarkKey[];
  readonly keysCount: number;
  readonly firstPass: number;
  readonly blocked: number;
  readonly firstPassRate: number;
  readonly score: number;
};

export type BenchmarkWindow = {
  readonly from: string | null;
  readonly to: string | null;
};

export type BenchmarkSampling = {
  readonly rule: typeof BENCHMARK_SAMPLING_RULE;
  readonly order: typeof BENCHMARK_KEY_ORDER;
  readonly evaluationShare: number;
  readonly holdoutShare: number;
};

export type BenchmarkHoldoutGuard = {
  readonly minKeys: number;
  readonly maxDropPp: number;
};

export type BenchmarkBaseline = {
  readonly score: number;
  readonly holdoutScore: number;
  readonly measured: { readonly keys: number; readonly events: number };
  readonly unmeasured: {
    readonly keys: number;
    readonly events: number;
    readonly share: number;
  };
  /** Move-only keys: outside the prerequisite population, never in the share. */
  readonly notApplicable: { readonly keys: number };
  readonly roles: readonly BenchmarkRoleRow[];
};

export type BenchmarkArtifact = {
  readonly schemaVersion: 1;
  readonly benchmarkId: string;
  readonly benchmarkSpecVersion: number;
  /** When the freeze ran (UTC, whole seconds); absent on older artifacts. */
  readonly frozenAt?: string;
  readonly window: BenchmarkWindow;
  readonly sampling: BenchmarkSampling;
  readonly spec: FirstPassSpec;
  readonly holdoutGuard: BenchmarkHoldoutGuard;
  readonly evaluation: BenchmarkSplit;
  readonly holdout: BenchmarkSplit;
  readonly baseline: BenchmarkBaseline;
  readonly contentHash: string;
};

export type BenchmarkCounts = {
  readonly measuredKeys: number;
  readonly measuredEvents: number;
  readonly unmeasuredKeys: number;
  readonly unmeasuredEvents: number;
  readonly unmeasuredShare: number;
  /** Move-only keys: outside the prerequisite population, never in the share. */
  readonly notApplicableKeys: number;
};

export type BenchmarkMeasurement = {
  readonly schemaVersion: 1;
  readonly benchmarkId: string;
  readonly phase: BenchmarkPhase;
  readonly benchmarkSpecVersion: number;
  readonly window: BenchmarkWindow;
  readonly spec: FirstPassSpec;
  readonly evaluation: BenchmarkSplit;
  readonly holdout: BenchmarkSplit;
  readonly counts: BenchmarkCounts;
  readonly usable: boolean;
  readonly contentHash: string;
};

export type BenchmarkErrorCode =
  | 'BENCHMARK_INVALID_ID'
  | 'BENCHMARK_INSUFFICIENT_DATA'
  | 'BENCHMARK_NOT_FOUND'
  | 'BENCHMARK_INVALID_ARTIFACT'
  | 'BENCHMARK_HASH_MISMATCH'
  | 'BENCHMARK_INVALID_PHASE'
  | 'BENCHMARK_MEASUREMENT_NOT_FOUND'
  | 'BENCHMARK_INVALID_MEASUREMENT'
  | 'BENCHMARK_WINDOW_IN_FUTURE'
  | 'BENCHMARK_INVALID_WINDOW_BOUND'
  | 'BENCHMARK_WINDOW_BOUNDS_CONFLICT'
  | 'BENCHMARK_POLICY_NOT_COMMITTED';

export class BenchmarkError extends Error {
  readonly code: BenchmarkErrorCode;

  constructor(code: BenchmarkErrorCode, message: string) {
    super(message);
    this.name = 'BenchmarkError';
    this.code = code;
  }
}
