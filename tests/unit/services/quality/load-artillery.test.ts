// tests/unit/services/quality/load-artillery.test.ts
//
// MVU 5 repair: the real artillery 2.0.34 report shapes (modern aggregate and
// legacy aggregate), failure counting that ignores 2xx, and one real
// end-to-end scenario run against a separate target process.
//
// Dimensions covered:
//   - behavior:    modern/legacy parsing, failure counting, error rate
//   - render:      the normalized ScenarioRun fields
//   - integration: a real artillery run against a separate server process
//   - a11y:        omitted — no operator-facing output originates here

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  ArtilleryUnavailableError,
  defaultScenarioRunner,
  parseArtilleryReport,
  requireArtilleryBin,
  resolveArtilleryBin
} from '~/src/services/quality/quality-load-artillery.js';

declareDimensions(
  'tests/unit/services/quality/load-artillery.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'no operator-facing output originates in the report parser' }]
);

const ENV_NAME = 'PEAKS_TEST_ARTILLERY_BASE';
const ws = withTmpWorkspacePerTest('peaks-artillery-');

let target: ChildProcess;
let targetBase = '';

beforeAll(async () => {
  target = spawn(
    process.execPath,
    [
      '-e',
      [
        "const http=require('node:http');",
        "const server=http.createServer((request,response)=>{response.statusCode=200;response.end('ok')});",
        "server.listen(0,'127.0.0.1',()=>console.log('PORT:'+server.address().port));"
      ].join('')
    ],
    { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }
  );
  await new Promise<void>((resolve, reject) => {
    let buffer = '';
    target.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const port = /PORT:(\d+)/.exec(buffer)?.[1];
      if (port !== undefined) {
        targetBase = `http://127.0.0.1:${port}`;
        resolve();
      }
    });
    target.on('error', reject);
  });
});

afterAll(() => {
  target.kill();
});

function root(): string {
  return ws().path;
}

function write(rel: string, content: string): string {
  const file = join(root(), rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
  return file;
}

describe('(behavior) the real artillery report shapes are parsed', () => {
  it('when artillery is not installed, should throw the named unavailable error', () => {
    // given: a resolver that reports no artillery bin
    // when: the runner requires the bin
    // then: the named error carries the optional remediation, never a plain module error
    let thrown: unknown;
    try {
      requireArtilleryBin(() => null);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ArtilleryUnavailableError);
    expect((thrown as Error).message).toContain('optional add-on');
    expect((thrown as Error).message).toContain('PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1');
  });

  it('when artillery is installed under projectRoot node_modules, should resolve its bin', async () => {
    // given: own tree lacks artillery, while projectRoot has node_modules/artillery/package.json
    // when: resolveArtilleryBin is called with projectRoot and with an empty project
    // then: the project-local bin path resolves when present and stays null when absent
    vi.resetModules();
    vi.doMock('node:module', () => ({
      createRequire: () => ({
        resolve: () => {
          throw new Error('MODULE_NOT_FOUND');
        }
      })
    }));
    const { resolveArtilleryBin: resolveIsolated } =
      await import('~/src/services/quality/quality-load-artillery.js');
    const base = join(root(), 'isolated-artillery');
    const pkgDir = join(base, 'app', 'node_modules', 'artillery');
    mkdirSync(join(pkgDir, 'bin'), { recursive: true });
    writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name: 'artillery' }), 'utf8');
    writeFileSync(join(pkgDir, 'bin', 'run'), '#!/usr/bin/env node\n', 'utf8');
    expect(resolveIsolated(join(base, 'app', 'load'))).toBe(join(pkgDir, 'bin', 'run'));
    const noBinRoot = join(base, 'no-bin');
    const noBinPkg = join(noBinRoot, 'node_modules', 'artillery');
    mkdirSync(noBinPkg, { recursive: true });
    writeFileSync(join(noBinPkg, 'package.json'), JSON.stringify({ name: 'artillery' }), 'utf8');
    expect(resolveIsolated(noBinRoot)).toBeNull();
    const emptyProject = join(base, 'empty-project');
    mkdirSync(emptyProject, { recursive: true });
    expect(resolveIsolated(emptyProject)).toBeNull();
    vi.doUnmock('node:module');
    vi.resetModules();
  });

  it('when a modern aggregate has 2xx codes and a histogram, should parse it', () => {
    // given: the v2 modern aggregate with counters, rates and a histogram
    // when: the report is parsed
    // then: samples, percentiles, RPS and a zero error rate come from it
    const parsed = parseArtilleryReport({
      aggregate: {
        counters: {
          'http.requests': 10,
          'http.responses': 10,
          'http.codes.200': 10,
          'vusers.completed': 10
        },
        rates: { 'http.request_rate': 100 },
        histograms: {
          'http.response_time': { count: 10, p50: 5, p95: 12, p99: 18 }
        }
      }
    });
    expect(parsed.samples).toBe(10);
    expect(parsed.p95).toBe(12);
    expect(parsed.p99).toBe(18);
    expect(parsed.rps).toBe(100);
    expect(parsed.errorRate).toBe(0);
  });

  it('when a modern aggregate has non-2xx codes and errors, should count only failures', () => {
    // given: 7 successes, 2 server errors and 1 transport error over 10 requests
    // when: the report is parsed
    // then: only the 3 failures count, not the 7 successes
    const parsed = parseArtilleryReport({
      aggregate: {
        counters: {
          'http.requests': 10,
          'http.responses': 9,
          'http.codes.200': 7,
          'http.codes.500': 2,
          'errors.ERR_SOCKET_TIMEOUT': 1
        },
        rates: { 'http.request_rate': 50 }
      }
    });
    expect(parsed.errorRate).toBe(0.3);
  });

  it('when a legacy aggregate is written, should parse latency and requestsCompleted', () => {
    // given: the ARTILLERY_USE_LEGACY_REPORT_FORMAT shape
    // when: the report is parsed
    // then: latency, RPS, samples and only the non-2xx code count as failures
    const parsed = parseArtilleryReport({
      aggregate: {
        requestsCompleted: 10,
        latency: { p50: 5, p95: 9, p99: 12 },
        rps: { mean: 50, count: 10 },
        codes: { '200': 9, '500': 1 },
        errors: {}
      }
    });
    expect(parsed.samples).toBe(10);
    expect(parsed.p95).toBe(9);
    expect(parsed.rps).toBe(50);
    expect(parsed.errorRate).toBe(0.1);
  });

  it('when a real failing aggregate has only transport errors, should read a 1.0 rate', () => {
    // given: the captured failing shape (2 requests, 2 transport errors)
    // when: the report is parsed
    // then: the error rate is 1 and samples are 0
    const parsed = parseArtilleryReport({
      aggregate: {
        counters: {
          'vusers.created': 2,
          'http.requests': 2,
          'errors.ERR_SOCKET_TIMEOUT': 2,
          'plugins.metrics-by-endpoint./ok.errors.ERR_SOCKET_TIMEOUT': 2,
          'vusers.failed': 2
        },
        rates: { 'http.request_rate': 2 },
        histograms: {}
      }
    });
    expect(parsed.samples).toBe(0);
    expect(parsed.errorRate).toBe(1);
  });
});

describe('(integration) a real artillery scenario runs end to end', () => {
  it.skipIf(resolveArtilleryBin() === null)(
    'when the scenario target is a separate process, should parse a real report',
    async () => {
      // given: a separate target server process and a tiny scenario
      // when: the real artillery runner executes it
      // then: samples, RPS and a zero error rate are returned
      const url = targetBase;
      process.env[ENV_NAME] = url;
      const file = write(
        'load/real.yml',
        [
          'config:',
          `  target: "${url}"`,
          '  phases:',
          '    - duration: 1',
          '      arrivalRate: 2',
          'scenarios:',
          '  - flow:',
          '      - get:',
          '          url: /ok'
        ].join('\n')
      );
      const run = await defaultScenarioRunner({ file, baseUrlEnv: ENV_NAME });
      expect(run.samples).toBeGreaterThan(0);
      expect(run.errorRate).toBe(0);
      expect(run.rps).toBeGreaterThan(0);
    },
    30000
  );
});
