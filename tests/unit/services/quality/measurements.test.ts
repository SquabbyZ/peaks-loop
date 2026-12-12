// tests/unit/services/quality/measurements.test.ts
//
// Slice D: API latency (real autocannon against a local server), Lighthouse
// performance (injected runner), and the OpenAPI contract comparison.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadQualityConfig } from '../../../../src/services/quality/quality-config.js';
import { runApiLatencyCheck } from '../../../../src/services/quality/quality-api-latency.js';
import { runWebPerfCheck } from '../../../../src/services/quality/quality-web-perf.js';
import type { AutocannonResult } from 'autocannon';
import type { QualityCheckReport } from '../../../../src/services/quality/quality-types.js';

const NOW = new Date('2026-12-12T01:00:00.000Z');
const ENV_NAME = 'PEAKS_TEST_API_BASE';

let server: Server;

beforeAll(async () => {
  server = createServer((request, response) => {
    response.statusCode = request.url === '/error' ? 500 : 200;
    response.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error === undefined ? resolve() : reject(error)))
  );
});

afterEach(() => {
  delete process.env[ENV_NAME];
});

function baseUrl(): string {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function writeFile(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function writeJson(root: string, rel: string, value: unknown): void {
  writeFile(root, rel, `${JSON.stringify(value, null, 2)}\n`);
}

const API_ENDPOINT = {
  id: 'health',
  method: 'GET',
  path: '/ok',
  p95BudgetMs: 1000,
  p99BudgetMs: 1000,
  minSamples: 5,
  maxErrorRate: 0.01,
  timeoutMs: 10000,
  warmup: 2,
  baseUrlEnv: ENV_NAME
};

function fixedResult(p50: number, p90: number, p97_5: number, p99: number): AutocannonResult {
  return {
    requests: { sent: 20, sample: 20 },
    non2xx: 0,
    errors: 0,
    latency: { average: p50, p50, p90, p97_5, p99, totalCount: 20 }
  };
}

function runApiFixed(root: string, result: AutocannonResult): Promise<QualityCheckReport> {
  return runApiLatencyCheck({
    projectRoot: root,
    config: loadQualityConfig(root),
    releaseId: 'rel-1',
    stage: 'build',
    runner: async () => result,
    now: NOW
  });
}

function prepareApi(root: string, overrides: Record<string, unknown> = {}): void {
  writeJson(root, '.peaks/quality/config.json', {
    apiLatency: {
      endpoints: [{ ...API_ENDPOINT, ...overrides }],
      connections: 2,
      requests: 20
    }
  });
}

async function runApi(root: string): Promise<QualityCheckReport> {
  return runApiLatencyCheck({
    projectRoot: root,
    config: loadQualityConfig(root),
    releaseId: 'rel-1',
    stage: 'build',
    now: NOW
  });
}

const LIGHTHOUSE_FIXTURE = {
  lighthouseVersion: '13.8.0',
  environment: { hostUserAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36' },
  audits: {
    'largest-contentful-paint': { numericValue: 1200 },
    'cumulative-layout-shift': { numericValue: 0.02 },
    'total-blocking-time': { numericValue: 100 },
    'total-byte-weight': { numericValue: 500000 }
  }
};

function prepareWebPerf(root: string, budgets: Record<string, number>): void {
  writeJson(root, '.peaks/quality/config.json', {
    webPerf: {
      budgets,
      runs: 3,
      preset: 'desktop',
      approvedHosts: ['allowed.test']
    }
  });
}

function fixtureRunner(bytes: unknown) {
  return (input: { outputPath: string }) => {
    writeJson(dirname(input.outputPath), input.outputPath.split(/[\\/]/).pop() ?? 'lh.json', bytes);
    return { ok: true };
  };
}

function runWeb(
  root: string,
  url: string,
  runner?: ReturnType<typeof fixtureRunner>
): QualityCheckReport {
  return runWebPerfCheck({
    projectRoot: root,
    config: loadQualityConfig(root),
    releaseId: 'rel-1',
    stage: 'build',
    url,
    ...(runner === undefined ? {} : { runner }),
    now: NOW
  });
}

describe('API latency — AC-D-1..D-5', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-latency-');

  it('when every endpoint is within budget, should pass with measured percentiles', async () => {
    // given: a local server and generous budgets
    // when: autocannon measures after warmup
    // then: pass, with samples and p50/p95/p99 recorded
    const root = ws().path;
    process.env[ENV_NAME] = baseUrl();
    prepareApi(root);
    const report = await runApi(root);
    expect(report.status).toBe('pass');
    const measurement = report.measurements?.endpoints[0];
    expect(measurement?.samples).toBeGreaterThanOrEqual(5);
    expect(measurement?.p50).toBeGreaterThanOrEqual(0);
    expect(measurement?.p95).toBeGreaterThanOrEqual(measurement?.p50 ?? 0);
    expect(measurement?.p99).toBeGreaterThanOrEqual(measurement?.p95 ?? 0);
    expect(report.scorecard?.dimensions.map((dimension) => dimension.dimension)).toEqual([
      'p95_latency',
      'p99_latency',
      'error_rate'
    ]);
  });

  it('when p99 exceeds its budget but p95 is fine, should still fail', async () => {
    // given: a generous p95 budget and a tiny p99 budget
    // when: a fixed measurement has a normal p95 and a high p99
    // then: the p99 breach fails on its own
    const root = ws().path;
    process.env[ENV_NAME] = 'http://127.0.0.1:9';
    prepareApi(root, { p99BudgetMs: 0.1 });
    const report = await runApiFixed(root, fixedResult(1, 2, 3, 30));
    expect(report.status).toBe('fail');
    expect(report.findings?.map((finding) => finding.ruleId)).toContain(
      'QUALITY_API_P99_OVER_BUDGET'
    );
    expect(report.findings?.map((finding) => finding.ruleId)).not.toContain(
      'QUALITY_API_P95_OVER_BUDGET'
    );
  });

  it('when p95 exceeds its budget but p99 is fine, should fail', async () => {
    // given: a tiny p95 budget and a generous p99 budget
    // when: a fixed measurement has p90 10 and p97.5 20
    // then: the interpolated p95 breach fails
    const root = ws().path;
    process.env[ENV_NAME] = 'http://127.0.0.1:9';
    prepareApi(root, { p95BudgetMs: 10, p99BudgetMs: 1000 });
    const report = await runApiFixed(root, fixedResult(5, 10, 20, 25));
    expect(report.status).toBe('fail');
    expect(report.findings?.map((finding) => finding.ruleId)).toContain(
      'QUALITY_API_P95_OVER_BUDGET'
    );
    expect(report.findings?.map((finding) => finding.ruleId)).not.toContain(
      'QUALITY_API_P99_OVER_BUDGET'
    );
  });

  it('when samples are below the minimum, should not run and name both numbers', async () => {
    // given: 20 requests but a 100-sample minimum
    // when: the check measures
    // then: it is not-run and the evidence keeps the actual samples
    const root = ws().path;
    process.env[ENV_NAME] = baseUrl();
    prepareApi(root, { minSamples: 100 });
    const report = await runApi(root);
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_API_LATENCY_SAMPLES');
    expect(report.warnings[0]).toContain('minimum is 100');
    expect(report.measurements?.endpoints[0]?.samples).toBeLessThan(100);
  });

  it('when p97.5 is over budget but the interpolated p95 is not, should still fail conservatively', async () => {
    // given: p90 10, p97.5 110, budget 80 — the estimate is 76.7ms
    // when: the conservative rule sees the upper bound over budget
    // then: it fails, and the evidence records p90, p97.5 and the method
    const root = ws().path;
    process.env[ENV_NAME] = 'http://127.0.0.1:9';
    prepareApi(root, { p95BudgetMs: 80, p99BudgetMs: 1000 });
    const report = await runApiFixed(root, fixedResult(10, 10, 110, 120));
    expect(report.status).toBe('fail');
    const finding = report.findings?.find(
      (entry) => entry.ruleId === 'QUALITY_API_P95_OVER_BUDGET'
    );
    expect(finding?.message).toContain('p97.5 110');
    expect(finding?.message).toContain('conservatively');
    const measurement = report.measurements?.endpoints[0];
    expect(measurement?.p90).toBe(10);
    expect(measurement?.p97_5).toBe(110);
    expect(measurement?.p95Method).toContain('p97.5');
  });

  it('when the error rate stays over the limit after one retry, should not run', async () => {
    // given: a server that always returns 500 and a zero error budget
    // when: the check retries once
    // then: it is not-run as unstable, with both error rates and the exact phrase
    const root = ws().path;
    process.env[ENV_NAME] = baseUrl();
    prepareApi(root, { path: '/error', maxErrorRate: 0 });
    const report = await runApi(root);
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_API_LATENCY_UNSTABLE');
    expect(report.measurements?.retry?.firstErrorRate).toBe(1);
    expect(report.measurements?.retry?.secondErrorRate).toBe(1);
    expect(report.warnings[0]).toContain('环境不稳定，未运行（按失败处理）');
    const evidence = readFileSync(join(root, report.evidencePath ?? ''), 'utf8');
    expect(evidence).toContain('环境不稳定，未运行（按失败处理）');
  });

  it('when the environment variable is missing, should not run', async () => {
    // given: an endpoint whose base URL env var is unset
    // when: the check runs
    // then: it is not-run with the named missing-env code
    const root = ws().path;
    prepareApi(root);
    const report = await runApi(root);
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_API_LATENCY_ENV_MISSING');
  });

  it('when the same injected measurement runs twice, should produce the same result hash', async () => {
    // given: a fixed autocannon-shaped result
    // when: the check runs twice
    // then: findings, scorecard and result hash are identical
    const fixed: AutocannonResult = {
      requests: { sent: 20, sample: 20 },
      non2xx: 0,
      errors: 0,
      latency: { average: 5, p50: 4, p90: 6, p97_5: 8, p99: 9, totalCount: 20 }
    };
    const root = ws().path;
    process.env[ENV_NAME] = 'http://127.0.0.1:9';
    prepareApi(root);
    const runner = async (): Promise<AutocannonResult> => fixed;
    const first = await runApiLatencyCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      runner,
      now: NOW
    });
    const second = await runApiLatencyCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      runner,
      now: NOW
    });
    expect(second.findings).toEqual(first.findings);
    expect(second.scorecard).toEqual(first.scorecard);
    expect(second.resultHash).toBe(first.resultHash);
  });
});

describe('Web performance — AC-D-1, D-7..D-9', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-webperf-');

  it('when the Lighthouse metrics are within budget, should pass with medians', () => {
    // given: a fixed Lighthouse report and generous budgets
    // when: the check takes the median of three runs
    // then: pass, with version, Chrome and report paths recorded
    const root = ws().path;
    prepareWebPerf(root, { lcpMs: 2500, cls: 0.1, tbtMs: 200, totalBytes: 1000000 });
    const report = runWeb(root, 'https://allowed.test/page', fixtureRunner(LIGHTHOUSE_FIXTURE));
    expect(report.status).toBe('pass');
    expect(report.scorecard?.dimensions.map((dimension) => dimension.dimension)).toEqual([
      'lcp',
      'cls',
      'tbt',
      'total_bytes'
    ]);
    expect(report.measurements?.lighthouse?.runs).toBe(3);
    expect(report.measurements?.lighthouse?.chromeVersion).toBe('131.0.0.0');
    expect(report.measurements?.lighthouse?.reportPaths).toHaveLength(3);
  });

  it('when a metric is just over budget, should fail with the delta', () => {
    // given: a 1000 ms LCP budget against a 1200 ms measurement
    // when: the check compares
    // then: it fails and names the metric, budget and delta
    const root = ws().path;
    prepareWebPerf(root, { lcpMs: 1000, cls: 0.1, tbtMs: 200, totalBytes: 1000000 });
    const report = runWeb(root, 'https://allowed.test/page', fixtureRunner(LIGHTHOUSE_FIXTURE));
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.ruleId).toBe('QUALITY_WEB_PERF_OVER_BUDGET');
    expect(report.findings?.[0]?.message).toContain('lcp');
    expect(report.findings?.[0]?.message).toContain('200');
  });

  it('when Lighthouse or Chrome is unavailable, should not run', () => {
    // given: a runner that reports a missing Chrome
    // when: the check runs
    // then: it is not-run, never a pass
    const root = ws().path;
    prepareWebPerf(root, { lcpMs: 2500, cls: 0.1, tbtMs: 200, totalBytes: 1000000 });
    const report = runWeb(root, 'https://allowed.test/page', () => ({
      ok: false,
      error: 'Chrome not found'
    }));
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_WEB_PERF_LIGHTHOUSE_UNAVAILABLE');
  });

  it('when the URL is not https, carries credentials or uses an unapproved host, should not run', () => {
    // given: three unsafe URLs
    // when: each check runs
    // then: each is not-run and the credential value never reaches evidence
    const root = ws().path;
    prepareWebPerf(root, { lcpMs: 2500, cls: 0.1, tbtMs: 200, totalBytes: 1000000 });
    const plain = runWeb(root, 'http://allowed.test/page', fixtureRunner(LIGHTHOUSE_FIXTURE));
    expect(plain.reasonCode).toBe('QUALITY_WEB_PERF_URL_UNSAFE');
    const credentialed = runWeb(
      root,
      'https://user:password@allowed.test/page',
      fixtureRunner(LIGHTHOUSE_FIXTURE)
    );
    expect(credentialed.reasonCode).toBe('QUALITY_WEB_PERF_URL_UNSAFE');
    const evidence = readFileSync(join(root, credentialed.evidencePath ?? ''), 'utf8');
    expect(evidence).not.toContain('password');
    const unapproved = runWeb(root, 'https://other.test/page', fixtureRunner(LIGHTHOUSE_FIXTURE));
    expect(unapproved.reasonCode).toBe('QUALITY_WEB_PERF_HOST_UNAPPROVED');
  });

  it('when no budgets are configured, should not run', () => {
    // given: webPerf without budgets
    // when: the check runs
    // then: it is not-run and claims no pass
    const root = ws().path;
    writeJson(root, '.peaks/quality/config.json', {
      webPerf: { runs: 3, approvedHosts: ['allowed.test'] }
    });
    const report = runWeb(root, 'https://allowed.test/page', fixtureRunner(LIGHTHOUSE_FIXTURE));
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_WEB_PERF_BUDGETS_MISSING');
  });

  it('when the same fixture runs twice, should produce the same result hash', () => {
    // given: a fixed report and runner
    // when: the check runs twice
    // then: the result hash ignores the per-run report paths
    const root = ws().path;
    prepareWebPerf(root, { lcpMs: 2500, cls: 0.1, tbtMs: 200, totalBytes: 1000000 });
    const first = runWeb(root, 'https://allowed.test/page', fixtureRunner(LIGHTHOUSE_FIXTURE));
    const second = runWeb(root, 'https://allowed.test/page', fixtureRunner(LIGHTHOUSE_FIXTURE));
    expect(second.scorecard).toEqual(first.scorecard);
    expect(second.resultHash).toBe(first.resultHash);
  });
});
