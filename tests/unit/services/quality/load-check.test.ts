// tests/unit/services/quality/load-check.test.ts
//
// MVU 5: the concurrency/load check. autocannon runs against a real local
// server; artillery is validated with a real dry run and measured through an
// injected runner. Thresholds, the sample minimum, the one retry and the
// evidence fields are asserted.
//
// Dimensions covered:
//   - behavior:    pass/fail/not-run, retry, RPS, samples, config refusal
//   - render:      the measurement summary, Markdown evidence and scorecard
//   - integration: a real loopback autocannon run and a real artillery dry run
//   - a11y:        omitted — the CLI envelope is asserted in the load CLI test

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadQualityConfig } from '~/src/services/quality/quality-config.js';
import { runLoadCheck } from '~/src/services/quality/quality-load.js';
import {
  ARTILLERY_REMEDIATION,
  ArtilleryUnavailableError,
  defaultScenarioDryRunner,
  type ScenarioRunner
} from '~/src/services/quality/quality-load-artillery.js';
import type { LatencyRunner } from '~/src/services/quality/quality-api-latency-measure.js';
import type { QualityCheckReport, QualityConfig } from '~/src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/load-check.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'the CLI envelope is asserted in the load CLI test' }]
);

const NOW = new Date('2026-12-13T10:00:00.000Z');
const ENV_NAME = 'PEAKS_TEST_LOAD_BASE';
const ws = withTmpWorkspacePerTest('peaks-load-');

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

function root(): string {
  return ws().path;
}

function baseUrl(): string {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function write(rootDir: string, rel: string, content: string): void {
  const file = join(rootDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function config(load: unknown): QualityConfig {
  write(root(), '.peaks/quality/config.json', `${JSON.stringify({ load }, null, 2)}\n`);
  return loadQualityConfig(root());
}

function result(input: { p50: number; p99: number; sent?: number; failed?: number; rps?: number }) {
  const sent = input.sent ?? 10;
  return {
    requests: { sent, sample: sent, average: input.rps ?? 100, total: sent },
    non2xx: input.failed ?? 0,
    errors: 0,
    latency: {
      average: input.p50,
      p50: input.p50,
      p90: input.p99 - 1,
      p97_5: input.p99,
      p99: input.p99,
      totalCount: sent
    }
  };
}

const ENDPOINT = {
  id: 'health',
  method: 'GET',
  path: '/ok',
  baseUrlEnv: ENV_NAME,
  p95BudgetMs: 1000,
  p99BudgetMs: 1000,
  minRps: 1,
  maxErrorRate: 0.01,
  minSamples: 5,
  timeoutMs: 5000,
  warmup: 1,
  stages: [{ connections: 2, requests: 10 }]
};

const SCENARIO = {
  id: 'login-chain',
  file: 'load/scenario.yml',
  baseUrlEnv: ENV_NAME,
  target: 'http',
  p95BudgetMs: 1000,
  p99BudgetMs: 1000,
  minRps: 1,
  maxErrorRate: 0.01,
  minSamples: 5
};

function scenarioRunner(run: {
  samples?: number;
  p95?: number;
  p99?: number;
  rps?: number;
  errorRate?: number;
}): ScenarioRunner {
  return async () => ({
    samples: run.samples ?? 10,
    p50: run.p95 ?? 10,
    p95: run.p95 ?? 10,
    p99: run.p99 ?? 20,
    rps: run.rps ?? 50,
    errorRate: run.errorRate ?? 0
  });
}

function endpointRunner(fn: LatencyRunner): LatencyRunner {
  return fn;
}

async function run(
  load: unknown,
  input: { runner?: LatencyRunner; scenarioRunner?: ScenarioRunner; dryRunner?: () => boolean } = {}
): Promise<QualityCheckReport> {
  return runLoadCheck({
    projectRoot: root(),
    config: config(load),
    releaseId: 'rel-1',
    stage: 'pre-release',
    now: NOW,
    ...(input.runner === undefined ? {} : { runner: input.runner }),
    ...(input.scenarioRunner === undefined ? {} : { scenarioRunner: input.scenarioRunner }),
    ...(input.dryRunner === undefined ? {} : { dryRunner: input.dryRunner })
  });
}

describe('(behavior) the load check judges the configured budgets', () => {
  it('when autocannon runs against a local server within budget, should pass', async () => {
    // given: a real loopback endpoint with a small stage
    // when: the load check runs
    // then: it passes with samples, RPS and the evidence fields
    process.env[ENV_NAME] = baseUrl();
    const report = await run({ endpoints: [ENDPOINT] });
    expect(report.kind).toBe('load');
    expect(report.status).toBe('pass');
    expect(report.findings).toEqual([]);
    expect(report.measurements?.toolVersion).toContain('autocannon@9.0.0');
    expect(report.measurements?.toolVersion).toContain('artillery@2.0.34');
    expect(report.measurements?.load?.endpoints[0]?.samples).toBeGreaterThanOrEqual(5);
    expect(report.evidencePath).toContain('.peaks/');
    expect(report.resultHash).not.toBeNull();
  });

  it('when p95 is over its budget, should fail with the load rule', async () => {
    // given: a runner returning p95 over the budget
    // when: the load check runs
    // then: the p95 rule fails and the score is below 100
    process.env[ENV_NAME] = baseUrl();
    const runner = endpointRunner(async () => result({ p50: 200, p99: 2000 }));
    const report = await run({ endpoints: [{ ...ENDPOINT, p99BudgetMs: 5000 }] }, { runner });
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.ruleId).toBe('QUALITY_LOAD_P95_OVER_BUDGET');
    expect(report.scorecard?.total).toBeLessThan(100);
  });

  it('when p97.5 is over the p95 budget, should fail conservatively', async () => {
    // given: an interpolated p95 under budget but a p97.5 over it
    // when: the load check runs
    // then: the conservative p95 is recorded and the criterion fails
    process.env[ENV_NAME] = baseUrl();
    const runner = endpointRunner(async () => ({
      requests: { sent: 10, sample: 10, average: 100, total: 10 },
      non2xx: 0,
      errors: 0,
      latency: { average: 50, p50: 50, p90: 100, p97_5: 1400, p99: 1500, totalCount: 10 }
    }));
    const report = await run(
      { endpoints: [{ ...ENDPOINT, p95BudgetMs: 1000, p99BudgetMs: 2000 }] },
      { runner }
    );
    expect(report.status).toBe('fail');
    expect(report.measurements?.load?.endpoints[0]?.p95).toBe(1400);
    expect(report.measurements?.load?.endpoints[0]?.p97_5).toBe(1400);
    expect(report.measurements?.load?.endpoints[0]?.p95Method).toContain('raised to p97.5');
  });

  it('when RPS is below the minimum, should fail with the throughput rule', async () => {
    // given: a runner returning low RPS
    // when: the load check runs
    // then: the RPS rule fails
    process.env[ENV_NAME] = baseUrl();
    const runner = endpointRunner(async () => result({ p50: 10, p99: 20, rps: 2 }));
    const report = await run({ endpoints: [{ ...ENDPOINT, minRps: 50 }] }, { runner });
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.ruleId).toBe('QUALITY_LOAD_RPS_UNDER_MIN');
  });

  it('when samples are below the minimum, should be not-run', async () => {
    // given: a runner returning fewer samples than required
    // when: the load check runs
    // then: the check is not-run, not a pass
    process.env[ENV_NAME] = baseUrl();
    const runner = endpointRunner(async () => result({ p50: 10, p99: 20, sent: 1 }));
    const report = await run({ endpoints: [ENDPOINT] }, { runner });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_LOAD_SAMPLES');
  });

  it('when the error rate is retried and recovers, should pass with both rates', async () => {
    // given: a first attempt over the error limit and a clean retry
    // when: the load check runs
    // then: the retry is recorded and the check passes
    process.env[ENV_NAME] = baseUrl();
    let call = 0;
    const runner = endpointRunner(async () => {
      call += 1;
      return call === 1 ? result({ p50: 10, p99: 20, failed: 5 }) : result({ p50: 10, p99: 20 });
    });
    const report = await run({ endpoints: [{ ...ENDPOINT, warmup: 0 }] }, { runner });
    expect(report.status).toBe('pass');
    expect(report.measurements?.retry?.firstErrorRate).toBeGreaterThan(0.01);
    expect(report.measurements?.retry?.secondErrorRate).toBe(0);
  });

  it('when both attempts are over the error limit, should be not-run unstable', async () => {
    // given: both attempts over the error limit
    // when: the load check runs
    // then: it is not-run with both rates, never a pass
    process.env[ENV_NAME] = baseUrl();
    const runner = endpointRunner(async () => result({ p50: 10, p99: 20, failed: 5 }));
    const report = await run({ endpoints: [{ ...ENDPOINT, warmup: 0 }] }, { runner });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_LOAD_UNSTABLE');
    expect(report.measurements?.retry?.firstErrorRate).toBeGreaterThan(0.01);
    expect(report.measurements?.retry?.secondErrorRate).toBeGreaterThan(0.01);
  });
});

describe('(integration) artillery scenarios and safety', () => {
  it('when a scenario file is well formed, should pass its dry run', () => {
    // given: a tiny artillery scenario
    // when: the real dry run validates it
    // then: validation succeeds without sending load
    write(
      root(),
      'load/scenario.yml',
      [
        'config:',
        `  target: "${baseUrl()}"`,
        '  phases:',
        '    - duration: 1',
        '      arrivalRate: 1',
        'scenarios:',
        '  - flow:',
        '      - get:',
        '          url: /ok'
      ].join('\n')
    );
    expect(defaultScenarioDryRunner(join(root(), 'load/scenario.yml'))).toBe(true);
  });

  it('when a scenario file is malformed, should fail the dry run', () => {
    // given: a file with no config block
    // when: the dry runner validates it
    // then: it is refused before any traffic
    write(root(), 'load/bad.yml', 'scenarios:\n  - flow: []\n');
    expect(defaultScenarioDryRunner(join(root(), 'load/bad.yml'))).toBe(false);
    expect(defaultScenarioDryRunner(join(root(), 'load/missing.yml'))).toBe(false);
  });

  it('when a scenario is below its sample minimum, should be not-run', async () => {
    // given: a scenario run with too few samples
    // when: the load check runs
    // then: it is not-run, never a pass
    write(root(), 'load/scenario.yml', 'config: {}\n');
    const report = await run(
      { scenarios: [SCENARIO] },
      { scenarioRunner: scenarioRunner({ samples: 1 }), dryRunner: () => true }
    );
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_LOAD_SAMPLES');
  });

  it('when a scenario error rate stays unstable after one retry, should be not-run', async () => {
    // given: both attempts over the error limit
    // when: the load check runs
    // then: it is not-run with both rates
    write(root(), 'load/scenario.yml', 'config: {}\n');
    const report = await run(
      { scenarios: [SCENARIO] },
      { scenarioRunner: scenarioRunner({ errorRate: 0.5 }), dryRunner: () => true }
    );
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_LOAD_UNSTABLE');
    expect(report.measurements?.retry?.firstErrorRate).toBe(0.5);
  });

  it('when no endpoint and no scenario are configured, should be not-run', async () => {
    // given: an empty load config
    // when: the load check runs
    // then: there is nothing to measure and the check is not-run
    const report = await run({});
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_LOAD_NO_TARGETS');
  });

  it('when a scenario is within its own budget, should pass', async () => {
    // given: a scenario with an injected successful run
    // when: the load check runs
    // then: the scenario is measured and the check passes
    write(root(), 'load/scenario.yml', 'config: {}\n');
    const report = await run(
      { scenarios: [SCENARIO] },
      { scenarioRunner: scenarioRunner({}), dryRunner: () => true }
    );
    expect(report.status).toBe('pass');
    expect(report.measurements?.load?.scenarios[0]?.scenarioId).toBe('login-chain');
    expect(report.measurements?.load?.scenarios[0]?.rps).toBe(50);
  });

  it('when a scenario is over its p95 budget, should fail', async () => {
    // given: a scenario run over its budget
    // when: the load check runs
    // then: the p95 rule fails
    write(root(), 'load/scenario.yml', 'config: {}\n');
    const report = await run(
      { scenarios: [SCENARIO] },
      { scenarioRunner: scenarioRunner({ p95: 2000, p99: 2500 }), dryRunner: () => true }
    );
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.ruleId).toBe('QUALITY_LOAD_P95_OVER_BUDGET');
  });

  it('when a scenario file is outside the project, should be not-run', async () => {
    // given: a scenario file that escapes the project
    // when: the load check runs
    // then: the path guard refuses it
    const report = await run(
      { scenarios: [{ ...SCENARIO, file: '../outside.yml' }] },
      { scenarioRunner: scenarioRunner({}), dryRunner: () => true }
    );
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_LOAD_SCENARIO_PATH_UNSAFE');
  });

  it('when artillery is missing, should be not-run with the install remediation', async () => {
    // given: a scenario whose runner reports the optional add-on missing
    // when: the load check runs
    // then: it is not-run with the named code, never a pass and never a thrown crash
    write(root(), 'load/scenario.yml', 'config: {}\n');
    const report = await run(
      { scenarios: [SCENARIO] },
      {
        scenarioRunner: async () => {
          throw new ArtilleryUnavailableError(ARTILLERY_REMEDIATION);
        },
        dryRunner: () => true
      }
    );
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_LOAD_ARTILLERY_MISSING');
    expect(report.warnings?.[0]).toContain('optional');
  });

  it('when the config asks for a distributed run, should be not-run locally', async () => {
    // given: distributed true
    // when: the load check runs
    // then: it refuses locally, documented but not executed
    const report = await run({ endpoints: [ENDPOINT], distributed: true });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_LOAD_DISTRIBUTED_UNAVAILABLE');
  });

  it('when the config uses the Playwright engine, should refuse the config', () => {
    // given: a scenario targeting the Playwright engine
    // when: the config is loaded
    // then: it is refused, never silently accepted
    expect(() => config({ scenarios: [{ ...SCENARIO, target: 'playwright' }] })).toThrowError(
      /must not be playwright/
    );
  });
});

describe('(render) the load evidence is repeatable', () => {
  it('when the same measurements run twice, should produce the same result hash', async () => {
    // given: the same injected measurement on two runs
    // when: both reports are built
    // then: the result hash is identical and the summary carries RPS
    process.env[ENV_NAME] = baseUrl();
    const runner = endpointRunner(async () => result({ p50: 10, p99: 20, rps: 80 }));
    const first = await run({ endpoints: [ENDPOINT] }, { runner });
    const second = await run({ endpoints: [ENDPOINT] }, { runner });
    expect(first.resultHash).toBe(second.resultHash);
    expect(first.measurements?.load?.endpoints[0]?.rps).toBe(80);
    const markdownPath = (first.evidencePath ?? '').replace(/\.json$/, '.md');
    const markdown = readFileSync(join(root(), markdownPath), 'utf8');
    expect(markdown).toContain('rps 80');
  });
});
