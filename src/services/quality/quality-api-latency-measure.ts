/**
 * autocannon execution for the API-latency check: URL resolution, warmup,
 * measurement, the one retry on an unstable error rate, and the sample minimum.
 */

/* eslint-disable no-magic-numbers -- latency ratios are protocol constants */

import type { AutocannonResult } from 'autocannon';

import type { ApiLatencyEndpoint, ApiLatencyMeasurement } from './quality-measurement-types.js';
import { QualityInputError } from './quality-types.js';

export const AUTOCANNON_VERSION = '9.0.0';

export type LatencyRunner = (input: {
  readonly url: string;
  readonly method: string;
  readonly timeoutMs: number;
  readonly amount: number;
  readonly connections: number;
}) => Promise<AutocannonResult>;

export const defaultRunner: LatencyRunner = async (input) => {
  // Loaded on the first real measurement: the module graph pays autocannon's
  // ~137 ms import at every file that merely imports the latency check.
  const { default: autocannon } = await import('autocannon');
  return autocannon({
    url: input.url,
    method: input.method,
    timeout: input.timeoutMs,
    amount: input.amount,
    connections: input.connections
  });
};

export function endpointUrl(endpoint: ApiLatencyEndpoint): string {
  const base = process.env[endpoint.baseUrlEnv];
  if (base === undefined || base.trim().length === 0) {
    throw new QualityInputError(
      'QUALITY_API_LATENCY_ENV_MISSING',
      `${endpoint.id}: environment variable ${endpoint.baseUrlEnv} is not set`
    );
  }
  const url = new URL(endpoint.path, base.endsWith('/') ? base : `${base}/`);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new QualityInputError(
      'QUALITY_API_LATENCY_URL_UNSAFE',
      `${endpoint.id}: ${endpoint.baseUrlEnv} must resolve to an http(s) URL`
    );
  }
  url.username = '';
  url.password = '';
  return url.toString();
}

function p95Of(result: AutocannonResult): number {
  const p90 = result.latency.p90;
  const upper = result.latency.p97_5;
  return Math.round((p90 + (upper - p90) * (5 / 7.5)) * 10) / 10;
}

export function errorRateOf(result: AutocannonResult): number {
  const sent = result.requests.sent;
  if (sent === 0) return 1;
  return Math.round(((result.non2xx + result.errors) / sent) * 10000) / 10000;
}

const P95_METHOD =
  'interpolated between p90 and p97.5; the budget rule also fails when p97.5 exceeds the budget';

function measurementOf(
  endpoint: ApiLatencyEndpoint,
  result: AutocannonResult,
  attempt: number,
  errorRate: number
): ApiLatencyMeasurement {
  return {
    endpointId: endpoint.id,
    method: endpoint.method,
    path: endpoint.path,
    samples: result.latency.totalCount,
    p50: Math.round(result.latency.p50 * 10) / 10,
    p90: Math.round(result.latency.p90 * 10) / 10,
    p95: p95Of(result),
    p97_5: Math.round(result.latency.p97_5 * 10) / 10,
    p99: Math.round(result.latency.p99 * 10) / 10,
    p95Method: P95_METHOD,
    p95BudgetMs: endpoint.p95BudgetMs,
    p99BudgetMs: endpoint.p99BudgetMs,
    errorRate,
    maxErrorRate: endpoint.maxErrorRate,
    attempt
  };
}

type RetryRates = {
  readonly firstErrorRate: number;
  readonly secondErrorRate: number;
};

export type EndpointRun =
  | {
      readonly ok: true;
      readonly measurement: ApiLatencyMeasurement;
      readonly retry: RetryRates | null;
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly measurement: ApiLatencyMeasurement | null;
      readonly retry: RetryRates | null;
    };

function measure(input: {
  readonly endpoint: ApiLatencyEndpoint;
  readonly url: string;
  readonly amount: number;
  readonly connections: number;
  readonly runner: LatencyRunner;
}): Promise<AutocannonResult> {
  return input.runner({
    url: input.url,
    method: input.endpoint.method,
    timeoutMs: input.endpoint.timeoutMs,
    amount: input.amount,
    connections: input.connections
  });
}

function refusal(
  code: string,
  message: string,
  measurement: ApiLatencyMeasurement | null,
  retry: RetryRates | null
): EndpointRun {
  return { ok: false, code, message, measurement, retry };
}

export async function runEndpoint(input: {
  readonly endpoint: ApiLatencyEndpoint;
  readonly requests: number;
  readonly connections: number;
  readonly runner: LatencyRunner;
  readonly envHash: string;
}): Promise<EndpointRun> {
  const { endpoint, requests, connections, runner, envHash } = input;
  let url: string;
  try {
    url = endpointUrl(endpoint);
  } catch (error) {
    if (!(error instanceof QualityInputError)) throw error;
    return refusal(error.code, error.message, null, null);
  }
  if (endpoint.warmup > 0) {
    await measure({ endpoint, url, amount: endpoint.warmup, connections, runner });
  }
  let result = await measure({ endpoint, url, amount: requests, connections, runner });
  let rate = errorRateOf(result);
  let retry: RetryRates | null = null;
  let attempt = 1;
  if (rate > endpoint.maxErrorRate) {
    result = await measure({ endpoint, url, amount: requests, connections, runner });
    const second = errorRateOf(result);
    retry = { firstErrorRate: rate, secondErrorRate: second };
    rate = second;
    attempt = 2;
    if (second > endpoint.maxErrorRate) {
      return refusal(
        'QUALITY_API_LATENCY_UNSTABLE',
        `环境不稳定，未运行（按失败处理）：${endpoint.id}: error rate ${percent(retry.firstErrorRate)} then ${percent(second)} exceeds ${percent(endpoint.maxErrorRate)}; environment unstable (env ${envHash})`,
        measurementOf(endpoint, result, attempt, rate),
        retry
      );
    }
  }
  const measurement = measurementOf(endpoint, result, attempt, rate);
  if (measurement.samples < endpoint.minSamples) {
    return refusal(
      'QUALITY_API_LATENCY_SAMPLES',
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
