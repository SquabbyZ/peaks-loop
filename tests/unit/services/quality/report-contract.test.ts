// tests/unit/services/quality/report-contract.test.ts
//
// Every real check report carries the shared contract: a weighted scorecard,
// plain-language findings and the four control-loop answers.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { PNG } from 'pngjs';
import { afterEach, describe, expect, it } from 'vitest';

import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  loadQualityConfig,
  QUALITY_SCOPE_REL
} from '../../../../src/services/quality/quality-config.js';
import { freezeScope, writeScope } from '../../../../src/services/quality/quality-scope-io.js';
import { runRouteCheck } from '../../../../src/services/quality/quality-route-check.js';
import { runStyleCheck } from '../../../../src/services/quality/quality-style-report.js';
import { runTestCaseCheck } from '../../../../src/services/quality/quality-testcases-report.js';
import { runApiLatencyCheck } from '../../../../src/services/quality/quality-api-latency.js';
import { runWebPerfCheck } from '../../../../src/services/quality/quality-web-perf.js';
import { runContractCheck } from '../../../../src/services/quality/quality-contract.js';
import { runDesignCheck } from '../../../../src/services/quality/quality-design.js';
import { checkReportProblems } from '../../../../src/services/quality/quality-report-contract.js';
import {
  QUALITY_SCHEMA_VERSION,
  type QualityCheckReport
} from '../../../../src/services/quality/quality-types.js';
import type { AutocannonResult } from 'autocannon';

const NOW = new Date('2026-12-12T01:00:00.000Z');
const ENV = 'PEAKS_CONTRACT_API';

afterEach(() => {
  delete process.env[ENV];
});

function writeFile(root: string, rel: string, content: string | Buffer): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function writeJson(root: string, rel: string, value: unknown): void {
  writeFile(root, rel, `${JSON.stringify(value, null, 2)}\n`);
}

function config(root: string, value: unknown): void {
  writeJson(root, '.peaks/quality/config.json', value);
}

function png(color: (x: number, y: number) => [number, number, number]): Buffer {
  const image = new PNG({ width: 20, height: 10 });
  for (let y = 0; y < 10; y += 1) {
    for (let x = 0; x < 20; x += 1) {
      const [red, green, blue] = color(x, y);
      const at = (y * 20 + x) * 4;
      image.data[at] = red;
      image.data[at + 1] = green;
      image.data[at + 2] = blue;
      image.data[at + 3] = 255;
    }
  }
  return PNG.sync.write(image);
}

function expectContract(report: QualityCheckReport): void {
  expect(checkReportProblems(report), `${report.checkId} contract`).toEqual([]);
}

const CASE_HEADER =
  'id | title | function point | preconditions | steps | test data | expected result | assertions | tags | priority | owner | cleanup | type | http status | business code | key fields';

function caseRow(id: string, tags: string, code: string): string {
  return `| ${[id, `Case ${id}`, 'login', 'user exists', 'submit -> 200', 'user=alice', 'ok', `HTTP 200; business code = ${code}; data.token = present`, tags, 'P1', 'alice', 'none', 'api', '200', code, 'data.token'].join(' | ')} |`;
}

describe('shared report contract — every check', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-contract-all-');

  it('when the routes check passes, should carry the shared contract', async () => {
    // given: a minimal real project fixture for this check
    // when: the check produces its report
    // then: the report satisfies the shared contract
    const root = ws().path;
    writeJson(root, 'base-manifest.json', { buildId: 'base', commit: 'base1', routes: [] });
    writeJson(root, 'head-manifest.json', {
      buildId: 'head',
      commit: 'head1',
      routes: [{ route: '/home', sourceFile: 'src/pages/home.tsx', line: 1 }]
    });
    config(root, {
      buildManifestPath: 'head-manifest.json',
      baseManifestPath: 'base-manifest.json',
      requiredChecks: ['routes']
    });
    writeScope(
      root,
      QUALITY_SCOPE_REL,
      freezeScope(
        {
          schemaVersion: QUALITY_SCHEMA_VERSION,
          releaseId: 'rel-1',
          baseCommit: 'base1',
          headCommit: 'head1',
          requirementTickets: [],
          bugTickets: [],
          diff: { newRoutes: [], changedRoutes: [], newApis: [], changedApis: [] },
          routeDecisions: [
            {
              route: '/home',
              decision: 'production',
              basis: 'fixture',
              ticketIds: [],
              sourceFile: 'src/pages/home.tsx',
              line: 1
            }
          ],
          sourceProvenance: [],
          confirmedBy: null,
          confirmedAt: null,
          frozenBy: null,
          frozenAt: null,
          scopeHash: null
        },
        'QA',
        '2026-12-12T00:00:00.000Z'
      )
    );
    const report = await runRouteCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      now: NOW
    });
    expect(report.status).toBe('pass');
    expectContract(report);
  });

  it('when the style check passes, should carry the shared contract', async () => {
    // given: a minimal real project fixture for this check
    // when: the check produces its report
    // then: the report satisfies the shared contract
    const root = ws().path;
    config(root, {
      style: {
        componentDirs: ['src/components'],
        styleDirs: ['src/styles'],
        tokenFiles: ['src/styles/tokens.css']
      }
    });
    writeFile(root, 'src/styles/tokens.css', ':root { --color: #ffffff; }\n');
    writeFile(root, 'src/components/Button.css', '.button { color: var(--color); }\n');
    const report = await runStyleCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      now: NOW
    });
    expect(report.status).toBe('pass');
    expectContract(report);
  });

  it('when the testcases check passes, should carry the shared contract', async () => {
    // given: a minimal real project fixture for this check
    // when: the check produces its report
    // then: the report satisfies the shared contract
    const root = ws().path;
    config(root, { testCases: { threshold: 85 } });
    writeFile(
      root,
      'cases.md',
      [
        `| ${CASE_HEADER} |`,
        `| ${Array.from({ length: 16 }, () => '---').join(' | ')} |`,
        caseRow('TC-C-P1', 'C01', '0'),
        caseRow('TC-C-E1', 'C02', '1'),
        caseRow('TC-C-E2', 'C03', '2'),
        caseRow('TC-C-E3', 'C12', '3')
      ].join('\n')
    );
    const report = runTestCaseCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      inputPath: 'cases.md',
      now: NOW
    });
    expect(report.status).toBe('pass');
    expectContract(report);
  });

  it('when api-latency passes, should carry the shared contract', async () => {
    // given: a minimal real project fixture for this check
    // when: the check produces its report
    // then: the report satisfies the shared contract
    const root = ws().path;
    process.env[ENV] = 'http://127.0.0.1:9';
    config(root, {
      apiLatency: {
        endpoints: [
          {
            id: 'health',
            method: 'GET',
            path: '/ok',
            p95BudgetMs: 1000,
            p99BudgetMs: 1000,
            minSamples: 5,
            maxErrorRate: 0.01,
            timeoutMs: 1000,
            warmup: 0,
            baseUrlEnv: ENV
          }
        ],
        connections: 1,
        requests: 10
      }
    });
    const fixed: AutocannonResult = {
      requests: { sent: 10, sample: 10 },
      non2xx: 0,
      errors: 0,
      latency: { average: 2, p50: 2, p90: 3, p97_5: 4, p99: 5, totalCount: 10 }
    };
    const report = await runApiLatencyCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      runner: async () => fixed,
      now: NOW
    });
    expect(report.status).toBe('pass');
    expectContract(report);
  });

  it('when web-perf passes, should carry the shared contract', async () => {
    // given: a minimal real project fixture for this check
    // when: the check produces its report
    // then: the report satisfies the shared contract
    const root = ws().path;
    config(root, {
      webPerf: {
        budgets: { lcpMs: 2500, cls: 0.1, tbtMs: 200, totalBytes: 1000000 },
        runs: 1,
        approvedHosts: ['allowed.test']
      }
    });
    const fixture = {
      lighthouseVersion: '13.8.0',
      environment: { hostUserAgent: 'Chrome/131.0.0.0' },
      audits: {
        'largest-contentful-paint': { numericValue: 1000 },
        'cumulative-layout-shift': { numericValue: 0.01 },
        'total-blocking-time': { numericValue: 50 },
        'total-byte-weight': { numericValue: 100000 }
      }
    };
    const report = runWebPerfCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      url: 'https://allowed.test/page',
      runner: (input) => {
        writeFileSync(input.outputPath, `${JSON.stringify(fixture)}\n`);
        return { ok: true };
      },
      now: NOW
    });
    expect(report.status).toBe('pass');
    expectContract(report);
  });

  it('when the contract check passes, should carry the shared contract', async () => {
    // given: a minimal real project fixture for this check
    // when: the check produces its report
    // then: the report satisfies the shared contract
    const root = ws().path;
    const doc = {
      openapi: '3.0.0',
      info: { title: 't', version: '1' },
      paths: {
        '/v1/x': {
          get: {
            operationId: 'getX',
            responses: { '200': { description: 'ok' } }
          }
        }
      }
    };
    writeJson(root, 'base.json', doc);
    writeJson(root, 'head.json', doc);
    config(root, {
      contract: {
        baselinePath: 'base.json',
        currentPath: 'head.json',
        baselineConfirmedBy: 'alice',
        baselineConfirmedAt: '2026-12-12T00:00:00.000Z'
      }
    });
    const report = runContractCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      now: NOW
    });
    expect(report.status).toBe('pass');
    expectContract(report);
  });

  it('when the design check passes, should carry the shared contract', async () => {
    // given: a minimal real project fixture for this check
    // when: the check produces its report
    // then: the report satisfies the shared contract
    const root = ws().path;
    writeFile(
      root,
      'design.png',
      png(() => [255, 255, 255])
    );
    writeFile(
      root,
      'actual.png',
      png(() => [255, 255, 255])
    );
    config(root, { design: { maxDiffPct: 2, grid: { columns: 4, rows: 2 } } });
    const report = await runDesignCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      expected: 'design.png',
      actual: 'actual.png',
      now: NOW
    });
    expect(report.status).toBe('pass');
    expectContract(report);
  });
});
