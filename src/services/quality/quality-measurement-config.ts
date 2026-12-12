/**
 * Config parsing for the slice-D measurements: API latency, web performance and
 * the OpenAPI contract. Kept apart from the main config module so both stay
 * under the source line cap; malformed input is a refusal, never a default.
 */

import { QualityInputError } from './quality-types.js';
import type {
  ApiLatencyEndpoint,
  QualityApiLatencyConfig,
  QualityContractConfig,
  QualityWebPerfConfig,
  WebPerfBudgets
} from './quality-measurement-types.js';

export const DEFAULT_API_LATENCY: QualityApiLatencyConfig = {
  endpoints: [],
  connections: 10,
  requests: 100
};

export const DEFAULT_WEB_PERF: QualityWebPerfConfig = {
  budgets: null,
  runs: 3,
  preset: 'desktop',
  approvedHosts: []
};

export const DEFAULT_CONTRACT: QualityContractConfig = {
  baselinePath: null,
  currentPath: null,
  baselineConfirmedBy: null,
  baselineConfirmedAt: null
};

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function positive(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', `${name} must be a positive number`);
  }
  return value;
}

function nonNegative(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', `${name} must be a non-negative number`);
  }
  return value;
}

function stringArray(value: unknown, name: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', `${name} must be a string array`);
  }
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function parseEndpoint(raw: unknown, index: number): ApiLatencyEndpoint {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new QualityInputError(
      'QUALITY_CONFIG_CORRUPT',
      `apiLatency.endpoints[${index}] must be an object`
    );
  }
  const entry = raw as Record<string, unknown>;
  const id = asString(entry['id']);
  const method = asString(entry['method']);
  const path = asString(entry['path']);
  const baseUrlEnv = asString(entry['baseUrlEnv']);
  if (id === null || method === null || path === null || baseUrlEnv === null) {
    throw new QualityInputError(
      'QUALITY_CONFIG_CORRUPT',
      `apiLatency.endpoints[${index}] needs id, method, path and baseUrlEnv`
    );
  }
  const maxErrorRate = nonNegative(
    entry['maxErrorRate'],
    `apiLatency.endpoints[${index}].maxErrorRate`
  );
  if (maxErrorRate > 1) {
    throw new QualityInputError(
      'QUALITY_CONFIG_CORRUPT',
      `apiLatency.endpoints[${index}].maxErrorRate must be between 0 and 1`
    );
  }
  return {
    id,
    method: method.toUpperCase(),
    path,
    p95BudgetMs: positive(entry['p95BudgetMs'], `apiLatency.endpoints[${index}].p95BudgetMs`),
    p99BudgetMs: positive(entry['p99BudgetMs'], `apiLatency.endpoints[${index}].p99BudgetMs`),
    minSamples: positive(entry['minSamples'], `apiLatency.endpoints[${index}].minSamples`),
    maxErrorRate,
    timeoutMs: positive(entry['timeoutMs'], `apiLatency.endpoints[${index}].timeoutMs`),
    warmup: nonNegative(entry['warmup'], `apiLatency.endpoints[${index}].warmup`),
    baseUrlEnv
  };
}

export function parseApiLatency(value: unknown): QualityApiLatencyConfig {
  if (value === undefined) return DEFAULT_API_LATENCY;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', 'config.apiLatency must be an object');
  }
  const root = value as Record<string, unknown>;
  const endpoints = root['endpoints'];
  if (endpoints !== undefined && !Array.isArray(endpoints)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', 'apiLatency.endpoints must be an array');
  }
  return {
    endpoints: (endpoints ?? []).map((entry, index) => parseEndpoint(entry, index)),
    connections:
      root['connections'] === undefined
        ? DEFAULT_API_LATENCY.connections
        : positive(root['connections'], 'apiLatency.connections'),
    requests:
      root['requests'] === undefined
        ? DEFAULT_API_LATENCY.requests
        : positive(root['requests'], 'apiLatency.requests')
  };
}

function parseBudgets(value: unknown): WebPerfBudgets | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', 'webPerf.budgets must be an object');
  }
  const root = value as Record<string, unknown>;
  return {
    lcpMs: positive(root['lcpMs'], 'webPerf.budgets.lcpMs'),
    cls: nonNegative(root['cls'], 'webPerf.budgets.cls'),
    tbtMs: positive(root['tbtMs'], 'webPerf.budgets.tbtMs'),
    totalBytes: positive(root['totalBytes'], 'webPerf.budgets.totalBytes')
  };
}

export function parseWebPerf(value: unknown): QualityWebPerfConfig {
  if (value === undefined) return DEFAULT_WEB_PERF;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', 'config.webPerf must be an object');
  }
  const root = value as Record<string, unknown>;
  const preset = root['preset'] === undefined ? DEFAULT_WEB_PERF.preset : root['preset'];
  if (preset !== 'desktop' && preset !== 'mobile') {
    throw new QualityInputError(
      'QUALITY_CONFIG_CORRUPT',
      'webPerf.preset must be desktop or mobile'
    );
  }
  return {
    budgets: parseBudgets(root['budgets']),
    runs:
      root['runs'] === undefined ? DEFAULT_WEB_PERF.runs : positive(root['runs'], 'webPerf.runs'),
    preset,
    approvedHosts: stringArray(root['approvedHosts'], 'webPerf.approvedHosts')
  };
}

export function parseContract(value: unknown): QualityContractConfig {
  if (value === undefined) return DEFAULT_CONTRACT;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', 'config.contract must be an object');
  }
  const root = value as Record<string, unknown>;
  const confirmation =
    root['baselineConfirmation'] !== null && typeof root['baselineConfirmation'] === 'object'
      ? (root['baselineConfirmation'] as Record<string, unknown>)
      : {};
  return {
    baselinePath: asString(root['baselinePath']),
    currentPath: asString(root['currentPath']),
    baselineConfirmedBy:
      asString(root['baselineConfirmedBy']) ?? asString(confirmation['confirmedBy']),
    baselineConfirmedAt:
      asString(root['baselineConfirmedAt']) ?? asString(confirmation['confirmedAt'])
  };
}
