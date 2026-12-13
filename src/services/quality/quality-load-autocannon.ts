/**
 * autocannon execution for the load check: one endpoint over a configured stage
 * list, warmup once, an aggregate over the stages (conservative max p-values),
 * the one retry on an unstable error rate, and the sample minimum.
 */

/* eslint-disable no-magic-numbers -- latency ratios are protocol constants */

import type { AutocannonResult } from 'autocannon';

import { endpointUrl, type LatencyRunner } from './quality-api-latency-measure.js';
import type { LoadEndpoint, LoadEndpointMeasurement } from './quality-load-types.js';
import { QualityInputError } from './quality-types.js';

type StageResult = {
  readonly samples: number;
  readonly p50: number;
  readonly p95: number;
  readonly p97_5: number;
  readonly p99: number;
  readonly rps: number;
  readonly sent: number;
  readonly failed: number;
};

type Rates = {
  readonly firstErrorRate: number;
  readonly secondErrorRate: number;
};

export type LoadRun =
  | {
      readonly ok: true;
      readonly measurement: LoadEndpointMeasurement;
      readonly retry: Rates | null;
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly measurement: LoadEndpointMeasurement | null;
      readonly retry: Rates | null;
    };

function stageResult(result: AutocannonResult): StageResult {
  const p90 = result.latency.p90;
  const upper = result.latency.p97_5;
  return {
    samples: result.latency.totalCount,
    p50: Math.round(result.latency.p50 * 10) / 10,
    p95: Math.round((p90 + (upper - p90) * (5 / 7.5)) * 10) / 10,
    p97_5: Math.round(upper * 10) / 10,
    p99: Math.round(result.latency.p99 * 10) / 10,
    rps: Math.round((result.requests.average ?? 0) * 10) / 10,
    sent: result.requests.sent,
    failed: result.non2xx + result.errors
  };
}

function aggregate(stages: readonly StageResult[]): {
  readonly samples: number;
  readonly p50: number;
  readonly p95: number;
  readonly p97_5: number;
  readonly p99: number;
  readonly rps: number;
  readonly errorRate: number;
} {
  const sent = stages.reduce((sum, stage) => sum + stage.sent, 0);
  const failed = stages.reduce((sum, stage) => sum + stage.failed, 0);
  const pick = (key: 'p50' | 'p95' | 'p97_5' | 'p99'): number =>
    Math.max(...stages.map((stage) => stage[key]));
  return {
    samples: stages.reduce((sum, stage) => sum + stage.samples, 0),
    p50: pick('p50'),
    p95: pick('p95'),
    p97_5: pick('p97_5'),
    p99: pick('p99'),
    rps: Math.round((stages.reduce((sum, stage) => sum + stage.rps, 0) / stages.length) * 10) / 10,
    errorRate: sent === 0 ? 1 : Math.round((failed / sent) * 10000) / 10000
  };
}

function measurementOf(
  endpoint: LoadEndpoint,
  stages: readonly StageResult[],
  attempt: number
): LoadEndpointMeasurement {
  const total = aggregate(stages);
  return {
    endpointId: endpoint.id,
    method: endpoint.method,
    path: endpoint.path,
    samples: total.samples,
    p50: total.p50,
    // The interpolated p95 can hide a true tail; the api-latency check judges
    // max(estimate, p97.5), and this record carries that conservative value.
    p95: Math.max(total.p95, total.p97_5),
    p97_5: total.p97_5,
    p95Method: 'interpolated between p90 and p97.5, then raised to p97.5 when that is larger',
    p99: total.p99,
    rps: total.rps,
    errorRate: total.errorRate,
    p95BudgetMs: endpoint.p95BudgetMs,
    p99BudgetMs: endpoint.p99BudgetMs,
    minRps: endpoint.minRps,
    maxErrorRate: endpoint.maxErrorRate,
    attempt,
    stages: endpoint.stages.length
  };
}

async function runStages(input: {
  readonly endpoint: LoadEndpoint;
  readonly url: string;
  readonly runner: LatencyRunner;
}): Promise<StageResult[]> {
  const { endpoint, url, runner } = input;
  if (endpoint.warmup > 0) {
    // autocannon refuses more connections than requests; a short warmup uses
    // at most one connection per request.
    const connections = Math.max(
      1,
      Math.min(endpoint.stages[0]?.connections ?? 1, endpoint.warmup)
    );
    await runner({
      url,
      method: endpoint.method,
      timeoutMs: endpoint.timeoutMs,
      amount: endpoint.warmup,
      connections
    });
  }
  const results: StageResult[] = [];
  for (const stage of endpoint.stages) {
    const result = await runner({
      url,
      method: endpoint.method,
      timeoutMs: endpoint.timeoutMs,
      amount: stage.requests,
      connections: stage.connections
    });
    results.push(stageResult(result));
  }
  return results;
}

function refusal(
  code: string,
  message: string,
  measurement: LoadEndpointMeasurement | null,
  retry: Rates | null
): LoadRun {
  return { ok: false, code, message, measurement, retry };
}

export async function runLoadEndpoint(input: {
  readonly endpoint: LoadEndpoint;
  readonly runner: LatencyRunner;
}): Promise<LoadRun> {
  const { endpoint, runner } = input;
  let url: string;
  try {
    url = endpointUrl(endpoint);
  } catch (error) {
    if (!(error instanceof QualityInputError)) throw error;
    return refusal(error.code, error.message, null, null);
  }
  let stages = await runStages({ endpoint, url, runner });
  let measurement = measurementOf(endpoint, stages, 1);
  let retry: Rates | null = null;
  const firstErrorRate = measurement.errorRate;
  if (firstErrorRate > endpoint.maxErrorRate) {
    stages = await runStages({ endpoint, url, runner });
    measurement = measurementOf(endpoint, stages, 2);
    retry = { firstErrorRate, secondErrorRate: measurement.errorRate };
    if (measurement.errorRate > endpoint.maxErrorRate) {
      return refusal(
        'QUALITY_LOAD_UNSTABLE',
        `${endpoint.id}: error rate unstable (${percent(retry.firstErrorRate)} then ${percent(retry.secondErrorRate)}); environment unstable`,
        measurement,
        retry
      );
    }
  }
  if (measurement.samples < endpoint.minSamples) {
    return refusal(
      'QUALITY_LOAD_SAMPLES',
      `${endpoint.id}: ${measurement.samples} sample(s) measured; minimum is ${endpoint.minSamples}`,
      measurement,
      retry
    );
  }
  return { ok: true, measurement, retry };
}

function percent(rate: number): string {
  return `${Math.round(rate * 10000) / 100}%`;
}
