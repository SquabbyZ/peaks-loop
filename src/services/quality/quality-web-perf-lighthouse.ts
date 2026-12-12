/**
 * Lighthouse execution and parsing for the web-performance check.
 */

/* eslint-disable no-magic-numbers -- performance budgets are protocol constants */

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { QualityWebPerfConfig, WebPerfMetric } from './quality-measurement-types.js';
import { QualityInputError } from './quality-types.js';

const require = createRequire(import.meta.url);
const LIGHTHOUSE_CLI = join(dirname(require.resolve('lighthouse/package.json')), 'cli', 'index.js');
export const LIGHTHOUSE_VERSION = '13.8.0';
const LIGHTHOUSE_TIMEOUT_MS = 180000;

export type LighthouseRunner = (input: {
  readonly url: string;
  readonly outputPath: string;
  readonly preset: 'desktop' | 'mobile';
}) => { readonly ok: boolean; readonly error?: string };

export const defaultLighthouseRunner: LighthouseRunner = (input) => {
  const run = spawnSync(
    process.execPath,
    [
      LIGHTHOUSE_CLI,
      input.url,
      '--output=json',
      `--output-path=${input.outputPath}`,
      '--only-categories=performance',
      `--preset=${input.preset}`,
      '--quiet',
      '--chrome-flags=--headless=new --no-sandbox'
    ],
    { encoding: 'utf8', timeout: LIGHTHOUSE_TIMEOUT_MS, windowsHide: true }
  );
  if (run.status !== 0) {
    const text = `${run.stderr ?? ''}\n${run.stdout ?? ''}`.trim();
    return {
      ok: false,
      error: text.length > 0 ? text.slice(0, 500) : `lighthouse exited with ${run.status}`
    };
  }
  return { ok: true };
};

export function safeUrl(
  raw: string,
  config: QualityWebPerfConfig
): { display: string; url: string } {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new QualityInputError('QUALITY_WEB_PERF_URL_UNSAFE', '--url is not a valid URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new QualityInputError('QUALITY_WEB_PERF_URL_UNSAFE', '--url must use https');
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new QualityInputError(
      'QUALITY_WEB_PERF_URL_UNSAFE',
      '--url must not carry credentials; use the configured environment address'
    );
  }
  if (!config.approvedHosts.includes(parsed.hostname)) {
    throw new QualityInputError(
      'QUALITY_WEB_PERF_HOST_UNAPPROVED',
      `host ${parsed.hostname} is not in config.webPerf.approvedHosts`
    );
  }
  const display = `${parsed.origin}${parsed.pathname}`;
  return { display, url: display };
}

export type MetricSpec = {
  readonly metric: string;
  readonly audit: string;
  readonly budget: number;
  readonly weight: number;
};

export function specsFor(budgets: NonNullable<QualityWebPerfConfig['budgets']>): MetricSpec[] {
  return [
    { metric: 'lcp', audit: 'largest-contentful-paint', budget: budgets.lcpMs, weight: 0.3 },
    { metric: 'cls', audit: 'cumulative-layout-shift', budget: budgets.cls, weight: 0.2 },
    { metric: 'tbt', audit: 'total-blocking-time', budget: budgets.tbtMs, weight: 0.3 },
    { metric: 'total_bytes', audit: 'total-byte-weight', budget: budgets.totalBytes, weight: 0.2 }
  ];
}

export type LighthouseResult = {
  readonly lighthouseVersion: string;
  readonly chromeVersion: string;
  readonly values: Readonly<Record<string, number>>;
};

function numericAudits(
  audits: Record<string, unknown>,
  specs: readonly MetricSpec[]
): Record<string, number> {
  const values: Record<string, number> = {};
  for (const spec of specs) {
    const audit = (audits[spec.audit] ?? {}) as Record<string, unknown>;
    const value = audit['numericValue'];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new QualityInputError(
        'QUALITY_WEB_PERF_METRICS_MISSING',
        `Lighthouse report has no numeric ${spec.audit}`
      );
    }
    values[spec.metric] = value;
  }
  return values;
}

function chromeVersionOf(environment: Record<string, unknown>): string {
  const agent =
    typeof environment['hostUserAgent'] === 'string' ? environment['hostUserAgent'] : '';
  return /Chrome\/([\d.]+)/.exec(agent)?.[1] ?? 'unknown';
}

export function readLighthouse(file: string, specs: readonly MetricSpec[]): LighthouseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new QualityInputError(
      'QUALITY_WEB_PERF_REPORT_INVALID',
      `Lighthouse report is not valid JSON: ${(error as Error).message}`
    );
  }
  const root = (parsed ?? {}) as Record<string, unknown>;
  const audits = (root['audits'] ?? {}) as Record<string, unknown>;
  const environment = (root['environment'] ?? {}) as Record<string, unknown>;
  return {
    lighthouseVersion:
      typeof root['lighthouseVersion'] === 'string'
        ? root['lighthouseVersion']
        : LIGHTHOUSE_VERSION,
    chromeVersion: chromeVersionOf(environment),
    values: numericAudits(audits, specs)
  };
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? 0;
  const low = sorted[middle - 1] ?? 0;
  const high = sorted[middle] ?? 0;
  return (low + high) / 2;
}

export function budgetScore(value: number, budget: number): number {
  if (value <= budget) return 100;
  return Math.max(0, 100 - Math.ceil(((value - budget) / budget) * 100));
}

export function metricsFor(
  values: Readonly<Record<string, number>>,
  specs: readonly MetricSpec[]
): WebPerfMetric[] {
  return specs.map((spec) => {
    const value = values[spec.metric] ?? 0;
    return {
      metric: spec.metric,
      value,
      budget: spec.budget,
      delta: Math.round((value - spec.budget) * 100) / 100
    };
  });
}
