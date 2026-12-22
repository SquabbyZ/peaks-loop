// tests/unit/services/quality/quality-web-perf-branches.test.ts
//
// Edge branches of the Lighthouse web-performance check: unavailable runner
// without an error string, missing report file, invalid report JSON, a zero-run
// configuration, an omitted clock and multi-run medians.
//
// Dimensions:
//   - behavior:    refusal codes, zero-run summary and median reduction
//   - render:      the report shape (status, reasonCode, warnings, lighthouse summary)
//   - integration: real temp project, evidence files and injected runner
//   - a11y:        OMITTED — report fields are machine data, warnings asserted in behavior

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { loadQualityConfig } from '../../../../src/services/quality/quality-config.js';
import {
  LIGHTHOUSE_VERSION,
  type LighthouseRunner
} from '../../../../src/services/quality/quality-web-perf-lighthouse.js';
import { runWebPerfCheck } from '../../../../src/services/quality/quality-web-perf.js';

declareDimensions(
  'tests/unit/services/quality/quality-web-perf-branches.test.ts',
  ['behavior', 'render', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'report fields are machine data; warning text is asserted in behavior'
    }
  ]
);

const NOW = new Date('2026-12-12T01:00:00.000Z');
const BUDGETS = { lcpMs: 2500, cls: 0.1, tbtMs: 200, totalBytes: 1000000 };
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(webPerf: Record<string, unknown> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-webperf-branches-'));
  roots.push(root);
  mkdirSync(join(root, '.peaks', 'quality'), { recursive: true });
  writeFileSync(
    join(root, '.peaks', 'quality', 'config.json'),
    JSON.stringify({
      webPerf: {
        budgets: BUDGETS,
        runs: 1,
        preset: 'desktop',
        approvedHosts: ['allowed.test'],
        ...webPerf
      }
    }),
    'utf8'
  );
  return root;
}

function lighthouseReport(lcp = 1200): Record<string, unknown> {
  return {
    lighthouseVersion: '13.8.0',
    environment: { hostUserAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36' },
    audits: {
      'largest-contentful-paint': { numericValue: lcp },
      'cumulative-layout-shift': { numericValue: 0.02 },
      'total-blocking-time': { numericValue: 100 },
      'total-byte-weight': { numericValue: 500000 }
    }
  };
}

function writingRunner(body: unknown): LighthouseRunner {
  return (input) => {
    mkdirSync(dirname(input.outputPath), { recursive: true });
    writeFileSync(input.outputPath, typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
    return { ok: true };
  };
}

describe('Scenario: behavior — refusal paths never read as a pass', () => {
  it('when the runner fails without an error message, should name an unknown error', () => {
    // given: a runner that reports failure with no error text
    // when: the check runs
    // then: it is not-run and the warning says unknown error
    const root = makeRoot();
    const report = runWebPerfCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      url: 'https://allowed.test/page',
      runner: () => ({ ok: false }),
      now: NOW
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_WEB_PERF_LIGHTHOUSE_UNAVAILABLE');
    expect(report.warnings[0]).toBe('Lighthouse or Chrome unavailable: unknown error');
  });

  it('when the runner exits ok but writes no report file, should refuse as report missing', () => {
    // given: a runner that writes nothing
    // when: the check runs
    // then: it is not-run with the missing-report code
    const root = makeRoot();
    const report = runWebPerfCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      url: 'https://allowed.test/page',
      runner: () => ({ ok: true }),
      now: NOW
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_WEB_PERF_REPORT_MISSING');
    expect(report.warnings[0]).toBe('Lighthouse exited 0 but wrote no report file');
  });

  it('when the runner writes invalid JSON, should refuse as report invalid', () => {
    // given: a runner that writes a non-JSON report body
    // when: the check runs
    // then: the QualityInputError is converted into a not-run refusal
    const root = makeRoot();
    const report = runWebPerfCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      url: 'https://allowed.test/page',
      runner: writingRunner('{ not json'),
      now: NOW
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_WEB_PERF_REPORT_INVALID');
    expect(report.warnings[0]).toContain('Lighthouse report is not valid JSON');
  });

  it('when the report lacks a numeric metric, should refuse as metrics missing', () => {
    // given: a report with the LCP audit missing its numericValue
    // when: the check runs
    // then: the check refuses instead of inventing a value
    const root = makeRoot();
    const incomplete = lighthouseReport();
    (incomplete['audits'] as Record<string, unknown>)['largest-contentful-paint'] = {};
    const report = runWebPerfCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      url: 'https://allowed.test/page',
      runner: writingRunner(incomplete),
      now: NOW
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_WEB_PERF_METRICS_MISSING');
  });

  it('when the URL is not parseable or the host is unapproved, should refuse before running', () => {
    // given: a malformed URL and an unapproved host
    // when: each check runs with a runner that would succeed
    // then: both refuse without invoking the runner
    const root = makeRoot();
    let calls = 0;
    const runner: LighthouseRunner = (input) => {
      calls += 1;
      return writingRunner(lighthouseReport())(input);
    };
    const malformed = runWebPerfCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      url: 'not a url',
      runner,
      now: NOW
    });
    expect(malformed.status).toBe('not-run');
    expect(malformed.reasonCode).toBe('QUALITY_WEB_PERF_URL_UNSAFE');
    expect(malformed.warnings[0]).toBe('--url is not a valid URL');
    const unapproved = runWebPerfCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      url: 'https://other.test/page',
      runner,
      now: NOW
    });
    expect(unapproved.status).toBe('not-run');
    expect(unapproved.reasonCode).toBe('QUALITY_WEB_PERF_HOST_UNAPPROVED');
    expect(calls).toBe(0);
  });
});

describe('Scenario: render — summary fallbacks and medians', () => {
  it('when zero runs are configured, should build a passing report with version fallbacks', () => {
    // given: a config whose run count is zero and no injected runner
    // when: the check runs
    // then: no runner is invoked and the summary falls back to the constant version and unknown Chrome
    const root = makeRoot();
    const config = loadQualityConfig(root);
    const report = runWebPerfCheck({
      projectRoot: root,
      config: { ...config, webPerf: { ...config.webPerf, runs: 0 } },
      releaseId: 'rel-1',
      stage: 'build',
      url: 'https://allowed.test/page',
      now: NOW
    });
    expect(report.status).toBe('pass');
    const lighthouse = report.measurements?.lighthouse;
    expect(lighthouse?.version).toBe(LIGHTHOUSE_VERSION);
    expect(lighthouse?.chromeVersion).toBe('unknown');
    expect(lighthouse?.runs).toBe(0);
    expect(lighthouse?.reportPaths).toEqual([]);
    expect(report.measurements?.toolVersion).toBe(`lighthouse@${LIGHTHOUSE_VERSION}`);
    expect(lighthouse?.metrics.map((metric) => metric.value)).toEqual([0, 0, 0, 0]);
  });

  it('when two runs disagree, should reduce each metric to the median', () => {
    // given: two runs whose LCP values are 1000 and 1400
    // when: the check runs
    // then: the recorded LCP is the 1200 median and both report paths are listed
    const root = makeRoot({ runs: 2 });
    let call = 0;
    const runner: LighthouseRunner = (input) => {
      call += 1;
      return writingRunner(lighthouseReport(call === 1 ? 1000 : 1400))(input);
    };
    const report = runWebPerfCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      url: 'https://allowed.test/page',
      runner,
      now: NOW
    });
    expect(report.status).toBe('pass');
    expect(report.measurements?.lighthouse?.runs).toBe(2);
    expect(report.measurements?.lighthouse?.reportPaths).toHaveLength(2);
    expect(report.measurements?.lighthouse?.metrics[0]?.value).toBe(1200);
    expect(report.scorecard?.dimensions[0]?.evidence).toBe('median over 2 run(s); budget 2500');
  });

  it('when an over-budget value is measured, should fail with a finding and scorecard', () => {
    // given: an LCP of 3000 against a 2500 budget
    // when: the check runs
    // then: the report fails and names the over-budget delta
    const root = makeRoot();
    const report = runWebPerfCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      url: 'https://allowed.test/page',
      runner: writingRunner(lighthouseReport(3000)),
      now: NOW
    });
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.ruleId).toBe('QUALITY_WEB_PERF_OVER_BUDGET');
    expect(report.findings?.[0]?.message).toBe('lcp 3000 exceeds budget 2500 by 500');
    expect(report.scorecard?.dimensions[0]?.score).toBeLessThan(100);
  });
});

describe('Scenario: integration — the clock may be omitted and evidence is written', () => {
  it('when now is omitted, should stamp the current time and write evidence under the temp root', () => {
    // given: a passing run without an injected clock
    // when: the check runs
    // then: start and finish are valid ISO timestamps and the evidence file exists
    const root = makeRoot();
    const report = runWebPerfCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      url: 'https://allowed.test/page',
      runner: writingRunner(lighthouseReport())
    });
    expect(report.status).toBe('pass');
    expect(Number.isNaN(Date.parse(report.startedAt))).toBe(false);
    expect(Date.parse(report.finishedAt)).toBeGreaterThanOrEqual(Date.parse(report.startedAt));
    expect(report.evidencePath).not.toBeNull();
    const evidence = readFileSync(join(root, report.evidencePath ?? ''), 'utf8');
    expect(evidence).toContain('"checkId": "web-perf"');
  });
});
