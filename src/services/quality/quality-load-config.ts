/**
 * Config parsing for the load check. A malformed entry is a refusal, never a
 * default. No field lowers a budget: budgets and minimums are read as given.
 */

import { QualityInputError } from './quality-types.js';
import type {
  LoadEndpoint,
  LoadScenario,
  LoadScenarioTarget,
  LoadStage,
  QualityLoadConfig
} from './quality-load-types.js';

export const DEFAULT_LOAD: QualityLoadConfig = {
  endpoints: [],
  scenarios: [],
  distributed: false
};

const TARGETS: readonly LoadScenarioTarget[] = ['http', 'ws', 'grpc'];
const DEFAULT_CONNECTIONS = 10;
const DEFAULT_REQUESTS = 100;
const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_MIN_RPS = 1;
const DEFAULT_MAX_ERROR_RATE = 0;

function objectOf(value: unknown, name: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', `${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

function stringOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', `${name} must be a non-empty string`);
  }
  return value.trim();
}

function numberOf(value: unknown, name: string, minimum: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', `${name} must be >= ${minimum}`);
  }
  return value;
}

function rateOf(value: unknown, name: string): number {
  const rate = numberOf(value, name, 0);
  if (rate > 1) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', `${name} must be between 0 and 1`);
  }
  return rate;
}

function stageOf(value: unknown, name: string): LoadStage {
  const stage = objectOf(value, name);
  return {
    connections: numberOf(stage['connections'], `${name}.connections`, 1),
    requests: numberOf(stage['requests'], `${name}.requests`, 1)
  };
}

function stagesOf(value: unknown, name: string, fallback: LoadStage): LoadStage[] {
  if (value === undefined) return [fallback];
  if (!Array.isArray(value) || value.length === 0) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', `${name} must be a non-empty array`);
  }
  return value.map((entry, index) => stageOf(entry, `${name}[${index}]`));
}

function endpointOf(raw: unknown, index: number): LoadEndpoint {
  const name = `load.endpoints[${index}]`;
  const entry = objectOf(raw, name);
  const connections = numberOf(
    entry['connections'] ?? DEFAULT_CONNECTIONS,
    `${name}.connections`,
    1
  );
  const requests = numberOf(entry['requests'] ?? DEFAULT_REQUESTS, `${name}.requests`, 1);
  return {
    id: stringOf(entry['id'], `${name}.id`),
    method: stringOf(entry['method'], `${name}.method`).toUpperCase(),
    path: stringOf(entry['path'], `${name}.path`),
    baseUrlEnv: stringOf(entry['baseUrlEnv'], `${name}.baseUrlEnv`),
    p95BudgetMs: numberOf(entry['p95BudgetMs'], `${name}.p95BudgetMs`, 1),
    p99BudgetMs: numberOf(entry['p99BudgetMs'], `${name}.p99BudgetMs`, 1),
    minRps: numberOf(entry['minRps'] ?? DEFAULT_MIN_RPS, `${name}.minRps`, 1),
    maxErrorRate: rateOf(entry['maxErrorRate'] ?? DEFAULT_MAX_ERROR_RATE, `${name}.maxErrorRate`),
    minSamples: numberOf(entry['minSamples'], `${name}.minSamples`, 1),
    timeoutMs: numberOf(entry['timeoutMs'] ?? DEFAULT_TIMEOUT_MS, `${name}.timeoutMs`, 1),
    warmup: numberOf(entry['warmup'] ?? 0, `${name}.warmup`, 0),
    stages: stagesOf(entry['stages'], `${name}.stages`, { connections, requests })
  };
}

function targetOf(value: unknown, name: string): LoadScenarioTarget {
  const target = stringOf(value, name);
  if (target === 'playwright') {
    throw new QualityInputError(
      'QUALITY_CONFIG_CORRUPT',
      `${name} must not be playwright; the load check uses the artillery HTTP, WebSocket or gRPC engine`
    );
  }
  if (!TARGETS.includes(target as LoadScenarioTarget)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', `${name} must be http, ws or grpc`);
  }
  return target as LoadScenarioTarget;
}

function scenarioOf(raw: unknown, index: number): LoadScenario {
  const name = `load.scenarios[${index}]`;
  const entry = objectOf(raw, name);
  return {
    id: stringOf(entry['id'], `${name}.id`),
    file: stringOf(entry['file'], `${name}.file`),
    baseUrlEnv: stringOf(entry['baseUrlEnv'], `${name}.baseUrlEnv`),
    target: targetOf(entry['target'], `${name}.target`),
    p95BudgetMs: numberOf(entry['p95BudgetMs'], `${name}.p95BudgetMs`, 1),
    p99BudgetMs: numberOf(entry['p99BudgetMs'], `${name}.p99BudgetMs`, 1),
    minRps: numberOf(entry['minRps'] ?? DEFAULT_MIN_RPS, `${name}.minRps`, 1),
    maxErrorRate: rateOf(entry['maxErrorRate'] ?? DEFAULT_MAX_ERROR_RATE, `${name}.maxErrorRate`),
    minSamples: numberOf(entry['minSamples'], `${name}.minSamples`, 1)
  };
}

export function parseLoad(value: unknown): QualityLoadConfig {
  if (value === undefined) return DEFAULT_LOAD;
  const root = objectOf(value, 'config.load');
  const endpoints = root['endpoints'] ?? [];
  const scenarios = root['scenarios'] ?? [];
  if (!Array.isArray(endpoints)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', 'load.endpoints must be an array');
  }
  if (!Array.isArray(scenarios)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', 'load.scenarios must be an array');
  }
  return {
    endpoints: endpoints.map((entry, index) => endpointOf(entry, index)),
    scenarios: scenarios.map((entry, index) => scenarioOf(entry, index)),
    distributed: root['distributed'] === true
  };
}
