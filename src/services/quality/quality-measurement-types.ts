/**
 * Measurement types for the API-latency, web-performance and contract checks.
 * Kept in their own module so the shared quality types stay under the cap.
 */

import type { E2eMeasurements } from './quality-e2e-types.js';
import type { AiEvalMeasurements } from './quality-ai-eval-types.js';
import type { LoadMeasurements } from './quality-load-types.js';
import type { SideEffectsMeasurements } from './quality-side-effects-types.js';
import type { CliMeasurements } from './quality-cli-types.js';

export type ApiLatencyEndpoint = {
  readonly id: string;
  readonly method: string;
  readonly path: string;
  readonly p95BudgetMs: number;
  readonly p99BudgetMs: number;
  readonly minSamples: number;
  readonly maxErrorRate: number;
  readonly timeoutMs: number;
  readonly warmup: number;
  readonly baseUrlEnv: string;
};

export type QualityApiLatencyConfig = {
  readonly endpoints: readonly ApiLatencyEndpoint[];
  readonly connections: number;
  readonly requests: number;
};

export type WebPerfBudgets = {
  readonly lcpMs: number;
  readonly cls: number;
  readonly tbtMs: number;
  readonly totalBytes: number;
};

export type QualityWebPerfConfig = {
  readonly budgets: WebPerfBudgets | null;
  readonly runs: number;
  readonly preset: 'desktop' | 'mobile';
  readonly approvedHosts: readonly string[];
};

export type QualityContractConfig = {
  readonly baselinePath: string | null;
  readonly currentPath: string | null;
  readonly baselineConfirmedBy: string | null;
  readonly baselineConfirmedAt: string | null;
};

export type ApiLatencyMeasurement = {
  readonly endpointId: string;
  readonly method: string;
  readonly path: string;
  readonly samples: number;
  readonly p50: number;
  readonly p90: number;
  readonly p95: number;
  readonly p97_5: number;
  readonly p99: number;
  readonly p95Method: string;
  readonly p95BudgetMs: number;
  readonly p99BudgetMs: number;
  readonly errorRate: number;
  readonly maxErrorRate: number;
  readonly attempt: number;
};

export type WebPerfMetric = {
  readonly metric: string;
  readonly value: number;
  readonly budget: number;
  readonly delta: number;
};

export type MeasurementSummary = {
  readonly kind:
    'api-latency' | 'web-perf' | 'contract' | 'load' | 'e2e' | 'ai-eval' | 'side-effects' | 'cli';
  readonly toolVersion: string;
  readonly environmentHash: string;
  readonly endpoints: readonly ApiLatencyMeasurement[];
  readonly retry: { readonly firstErrorRate: number; readonly secondErrorRate: number } | null;
  readonly lighthouse: {
    readonly version: string;
    readonly chromeVersion: string;
    readonly runs: number;
    readonly reportPaths: readonly string[];
    readonly metrics: readonly WebPerfMetric[];
  } | null;
  readonly contract: {
    readonly baseline: string | null;
    readonly current: string | null;
    readonly breaking: number;
  } | null;
  /** Set only by the load check; absent from the other measurement evidence. */
  readonly load?: LoadMeasurements | null;
  /** Set only by the e2e check; absent from the other measurement evidence. */
  readonly e2e?: E2eMeasurements | null;
  /** Set only by the ai-eval check; absent from the other measurement evidence. */
  readonly aiEval?: AiEvalMeasurements | null;
  /** Set only by the side-effects check; absent from the other measurement evidence. */
  readonly sideEffects?: SideEffectsMeasurements | null;
  /** Set only by the cli check; absent from the other measurement evidence. */
  readonly cli?: CliMeasurements | null;
};
