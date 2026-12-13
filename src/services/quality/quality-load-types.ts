/**
 * Types for the concurrency/load check (MVU 5): an autocannon endpoint set with
 * per-endpoint thresholds and stages, plus artillery scenarios with their own
 * thresholds. Budgets are config-only and are never lowered by the run.
 */

export type LoadStage = {
  readonly connections: number;
  readonly requests: number;
};

export type LoadEndpoint = {
  readonly id: string;
  readonly method: string;
  readonly path: string;
  readonly baseUrlEnv: string;
  readonly p95BudgetMs: number;
  readonly p99BudgetMs: number;
  readonly minRps: number;
  readonly maxErrorRate: number;
  readonly minSamples: number;
  readonly timeoutMs: number;
  readonly warmup: number;
  readonly stages: readonly LoadStage[];
};

export type LoadScenarioTarget = 'http' | 'ws' | 'grpc';

export type LoadScenario = {
  readonly id: string;
  readonly file: string;
  readonly baseUrlEnv: string;
  readonly target: LoadScenarioTarget;
  readonly p95BudgetMs: number;
  readonly p99BudgetMs: number;
  readonly minRps: number;
  readonly maxErrorRate: number;
  readonly minSamples: number;
};

export type QualityLoadConfig = {
  readonly endpoints: readonly LoadEndpoint[];
  readonly scenarios: readonly LoadScenario[];
  readonly distributed: boolean;
};

export type LoadEndpointMeasurement = {
  readonly endpointId: string;
  readonly method: string;
  readonly path: string;
  readonly samples: number;
  readonly p50: number;
  readonly p95: number;
  readonly p97_5: number;
  readonly p95Method: string;
  readonly p99: number;
  readonly rps: number;
  readonly errorRate: number;
  readonly p95BudgetMs: number;
  readonly p99BudgetMs: number;
  readonly minRps: number;
  readonly maxErrorRate: number;
  readonly attempt: number;
  readonly stages: number;
};

export type LoadScenarioMeasurement = {
  readonly scenarioId: string;
  readonly target: LoadScenarioTarget;
  readonly samples: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly rps: number;
  readonly errorRate: number;
  readonly p95BudgetMs: number;
  readonly p99BudgetMs: number;
  readonly minRps: number;
  readonly maxErrorRate: number;
  readonly attempt: number;
};

export type LoadMeasurements = {
  readonly endpoints: readonly LoadEndpointMeasurement[];
  readonly scenarios: readonly LoadScenarioMeasurement[];
  readonly distributed: boolean;
};
