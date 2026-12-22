// tests/unit/services/quality/quality-web-perf-lighthouse.test.ts
//
// Behaviour-focused coverage for quality-web-perf-lighthouse.ts: URL safety,
// lighthouse report parsing/validation, metric math, and the runner's spawn
// result mapping. `node:child_process` is mocked so the runner tests never
// actually launch Chrome.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  LIGHTHOUSE_VERSION,
  budgetScore,
  defaultLighthouseRunner,
  median,
  metricsFor,
  readLighthouse,
  safeUrl,
  specsFor,
  type MetricSpec
} from '../../../../src/services/quality/quality-web-perf-lighthouse.js';
import { QualityInputError } from '../../../../src/services/quality/quality-types.js';

declareDimensions('tests/unit/services/quality/quality-web-perf-lighthouse.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const budgets = { lcpMs: 2500, cls: 0.1, tbtMs: 200, totalBytes: 100_000 };
const specs = specsFor(budgets);
const config = {
  budgets,
  runs: 3,
  preset: 'desktop' as const,
  approvedHosts: ['example.com']
};
const spawnMock = vi.mocked(spawnSync);

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-web-perf-'));
  spawnMock.mockClear();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function mockSpawn(result: Record<string, unknown>): void {
  spawnMock.mockReturnValue(result as never);
}

function writeReport(name: string, content: string): string {
  const file = join(root, name);
  writeFileSync(file, content, 'utf8');
  return file;
}

function validReport(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    lighthouseVersion: '12.0.0',
    environment: { hostUserAgent: 'Chrome/120.0.6099.109 Safari/537.36' },
    audits: {
      'largest-contentful-paint': { numericValue: 1200 },
      'cumulative-layout-shift': { numericValue: 0.01 },
      'total-blocking-time': { numericValue: 50 },
      'total-byte-weight': { numericValue: 50_000 }
    },
    ...overrides
  });
}

function captureError(fn: () => unknown): QualityInputError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(QualityInputError);
    return error as QualityInputError;
  }
  throw new Error('expected QualityInputError to be thrown');
}

describe('Scenario: defaultLighthouseRunner maps spawn outcomes', () => {
  it('when lighthouse exits 0, should return ok and pass the expected flags', () => {
    // given: spawnSync reports a clean lighthouse run
    // when: defaultLighthouseRunner runs for a mobile URL
    // then: it returns ok and invokes node's lighthouse CLI with the declared flags
    mockSpawn({ status: 0, stdout: 'ok', stderr: '' });

    const result = defaultLighthouseRunner({
      url: 'https://example.com/page',
      outputPath: 'out.json',
      preset: 'mobile'
    });

    expect(result).toEqual({ ok: true });
    expect(spawnMock).toHaveBeenCalledTimes(1);
    const [bin, args, options] = spawnMock.mock.calls[0] ?? [];
    expect(bin).toBe(process.execPath);
    expect(args as string[]).toContain('https://example.com/page');
    expect(args as string[]).toContain('--output=json');
    expect(args as string[]).toContain('--output-path=out.json');
    expect(args as string[]).toContain('--preset=mobile');
    expect(options).toMatchObject({ encoding: 'utf8', windowsHide: true });
  });

  it('when lighthouse exits non-zero with stderr, should return the trimmed diagnostic', () => {
    // given: spawnSync reports status 1 with stderr and stdout text
    // when: defaultLighthouseRunner runs
    // then: the error combines stderr then stdout, trimmed
    mockSpawn({ status: 1, stdout: 'details', stderr: ' fatal boom ' });

    const result = defaultLighthouseRunner({
      url: 'https://example.com',
      outputPath: 'out.json',
      preset: 'desktop'
    });

    expect(result.ok).toBe(false);
    expect(result.error).toBe('fatal boom \ndetails');
  });

  it('when the diagnostic is very long, should truncate the error to 500 characters', () => {
    // given: spawnSync fails with 600 characters of stderr
    // when: defaultLighthouseRunner runs
    // then: the returned error is capped at 500 characters
    mockSpawn({ status: 1, stdout: '', stderr: 'x'.repeat(600) });

    const result = defaultLighthouseRunner({
      url: 'https://example.com',
      outputPath: 'out.json',
      preset: 'desktop'
    });

    expect(result.ok).toBe(false);
    expect(result.error).toHaveLength(500);
  });

  it('when lighthouse fails with no output, should fall back to the exit status', () => {
    // given: spawnSync reports status 2 with null streams
    // when: defaultLighthouseRunner runs
    // then: the error names the exit status instead of an empty string
    mockSpawn({ status: 2, stdout: null, stderr: null });

    const result = defaultLighthouseRunner({
      url: 'https://example.com',
      outputPath: 'out.json',
      preset: 'desktop'
    });

    expect(result).toEqual({ ok: false, error: 'lighthouse exited with 2' });
  });
});

describe('Scenario: safeUrl validates URL shape and host policy', () => {
  it('when the URL is malformed, should throw the unsafe-url input error', () => {
    // given: a raw string that is not a URL
    // when: safeUrl parses it
    // then: it throws QUALITY_WEB_PERF_URL_UNSAFE
    const error = captureError(() => safeUrl('not a url', config));

    expect(error.code).toBe('QUALITY_WEB_PERF_URL_UNSAFE');
    expect(error.message).toBe('--url is not a valid URL');
  });

  it('when the URL is plain http, should refuse it as non-https', () => {
    // given: an http URL for an approved host
    // when: safeUrl checks the protocol
    // then: it throws with the https requirement
    const error = captureError(() => safeUrl('http://example.com/page', config));

    expect(error.code).toBe('QUALITY_WEB_PERF_URL_UNSAFE');
    expect(error.message).toBe('--url must use https');
  });

  it('when the URL carries a username, should refuse credentials', () => {
    // given: an https URL with a username
    // when: safeUrl checks credentials
    // then: it throws the credential refusal
    const error = captureError(() => safeUrl('https://user:pass@example.com/', config));

    expect(error.code).toBe('QUALITY_WEB_PERF_URL_UNSAFE');
    expect(error.message).toContain('must not carry credentials');
  });

  it('when the URL carries only a password, should also refuse credentials', () => {
    // given: an https URL with an empty username and a password
    // when: safeUrl checks credentials
    // then: it throws the credential refusal
    const error = captureError(() => safeUrl('https://:secret@example.com/', config));

    expect(error.code).toBe('QUALITY_WEB_PERF_URL_UNSAFE');
    expect(error.message).toContain('must not carry credentials');
  });

  it('when the host is not approved, should refuse it with the host code', () => {
    // given: an https URL for an unapproved host
    // when: safeUrl checks approvedHosts
    // then: it throws QUALITY_WEB_PERF_HOST_UNAPPROVED naming the host
    const error = captureError(() => safeUrl('https://evil.example/', config));

    expect(error.code).toBe('QUALITY_WEB_PERF_HOST_UNAPPROVED');
    expect(error.message).toBe('host evil.example is not in config.webPerf.approvedHosts');
  });

  it('when the URL is approved, should return origin plus pathname without query or hash', () => {
    // given: an approved https URL with a query and fragment
    // when: safeUrl accepts it
    // then: display and url both drop the query and hash
    const result = safeUrl('https://example.com/a/b?x=1#frag', config);

    expect(result).toEqual({
      display: 'https://example.com/a/b',
      url: 'https://example.com/a/b'
    });
  });
});

describe('Scenario: metric specs and math follow the budgets', () => {
  it('when specsFor is called, should emit the four metrics with weights', () => {
    // given: a complete web-perf budget object
    // when: specsFor builds the metric list
    // then: each metric maps to its lighthouse audit, budget and weight
    expect(specsFor(budgets)).toEqual([
      { metric: 'lcp', audit: 'largest-contentful-paint', budget: 2500, weight: 0.3 },
      { metric: 'cls', audit: 'cumulative-layout-shift', budget: 0.1, weight: 0.2 },
      { metric: 'tbt', audit: 'total-blocking-time', budget: 200, weight: 0.3 },
      { metric: 'total_bytes', audit: 'total-byte-weight', budget: 100_000, weight: 0.2 }
    ]);
  });

  it('when median sees an odd and unsorted list, should return the middle value', () => {
    // given: an unsorted odd-length list
    // when: median sorts and picks the middle
    // then: it returns 3
    expect(median([5, 1, 3])).toBe(3);
  });

  it('when median sees an even list, should average the two middle values', () => {
    // given: an unsorted even-length list
    // when: median averages the middle pair
    // then: it returns 5
    expect(median([10, 2, 4, 6])).toBe(5);
  });

  it('when median sees an empty list, should return zero', () => {
    // given: an empty list
    // when: median handles missing middle values
    // then: it returns 0
    expect(median([])).toBe(0);
  });

  it('when budgetScore compares within budget, over budget and far over, should score 100, partial and 0', () => {
    // given: three measurements against a budget of 100
    // when: budgetScore computes each score
    // then: at/below budget is 100, over is decremented, extreme over floors at 0
    expect(budgetScore(100, 100)).toBe(100);
    expect(budgetScore(80, 100)).toBe(100);
    expect(budgetScore(120, 100)).toBe(80);
    expect(budgetScore(1000, 100)).toBe(0);
  });

  it('when metricsFor sees present and missing values, should default missing values to zero and round deltas', () => {
    // given: values covering only two of the four specs plus one rounded delta
    // when: metricsFor maps specs to metrics
    // then: missing metrics become value 0 with -budget delta and deltas round to 2 decimals
    const partialSpecs: MetricSpec[] = specs.slice(0, 3);
    const metrics = metricsFor({ lcp: 2500, cls: 0.1, tbt: 210 }, partialSpecs);

    expect(metrics).toEqual([
      { metric: 'lcp', value: 2500, budget: 2500, delta: 0 },
      { metric: 'cls', value: 0.1, budget: 0.1, delta: 0 },
      { metric: 'tbt', value: 210, budget: 200, delta: 10 }
    ]);
    expect(metricsFor({}, [specs[0] as MetricSpec])).toEqual([
      { metric: 'lcp', value: 0, budget: 2500, delta: -2500 }
    ]);
    expect(metricsFor({ lcp: 99.9 }, [specs[0] as MetricSpec])[0]?.delta).toBe(-2400.1);
  });
});

describe('Scenario: readLighthouse parses reports and rejects invalid inputs', () => {
  it('when the report is valid, should return version, chrome version and numeric values', () => {
    // given: a valid lighthouse JSON report
    // when: readLighthouse reads it with the standard specs
    // then: versions and all four metric values are returned
    const file = writeReport('valid.json', validReport());

    const result = readLighthouse(file, specs);

    expect(result).toEqual({
      lighthouseVersion: '12.0.0',
      chromeVersion: '120.0.6099.109',
      values: { lcp: 1200, cls: 0.01, tbt: 50, total_bytes: 50_000 }
    });
  });

  it('when the report lacks a string version and a Chrome agent, should fall back to defaults', () => {
    // given: a report whose lighthouseVersion is a number and hostUserAgent is not a string
    // when: readLighthouse reads it
    // then: it uses the module default version and reports chromeVersion unknown
    const file = writeReport(
      'fallback.json',
      validReport({ lighthouseVersion: 123, environment: { hostUserAgent: 42 } })
    );

    const result = readLighthouse(file, specs);

    expect(result.lighthouseVersion).toBe(LIGHTHOUSE_VERSION);
    expect(result.chromeVersion).toBe('unknown');
  });

  it('when the host user agent names a browser other than Chrome, should report unknown chrome', () => {
    // given: a valid report whose hostUserAgent is a Firefox string
    // when: readLighthouse extracts the Chrome version
    // then: it reports unknown
    const file = writeReport(
      'firefox.json',
      validReport({ environment: { hostUserAgent: 'Firefox/120.0' } })
    );

    expect(readLighthouse(file, specs).chromeVersion).toBe('unknown');
  });

  it('when the report file is not valid JSON, should throw the invalid-report error', () => {
    // given: a file containing malformed JSON
    // when: readLighthouse parses it
    // then: it throws QUALITY_WEB_PERF_REPORT_INVALID with the parse message
    const file = writeReport('bad.json', '{not json');

    const error = captureError(() => readLighthouse(file, specs));

    expect(error.code).toBe('QUALITY_WEB_PERF_REPORT_INVALID');
    expect(error.message).toContain('Lighthouse report is not valid JSON:');
  });

  it('when the report is JSON null, should treat it as empty and report missing metrics', () => {
    // given: a file containing the JSON literal null
    // when: readLighthouse reads it
    // then: it throws METRICS_MISSING for the first audit
    const file = writeReport('null.json', 'null');

    const error = captureError(() => readLighthouse(file, specs));

    expect(error.code).toBe('QUALITY_WEB_PERF_METRICS_MISSING');
    expect(error.message).toBe('Lighthouse report has no numeric largest-contentful-paint');
  });

  it('when an audit value is not a number, should throw the metrics-missing error naming the audit', () => {
    // given: a report whose cumulative-layout-shift numericValue is a string
    // when: readLighthouse reads the audits
    // then: it throws naming cumulative-layout-shift
    const file = writeReport(
      'string-value.json',
      JSON.stringify({
        environment: {},
        audits: {
          'largest-contentful-paint': { numericValue: 1200 },
          'cumulative-layout-shift': { numericValue: '0.1' },
          'total-blocking-time': { numericValue: 50 },
          'total-byte-weight': { numericValue: 50_000 }
        }
      })
    );

    const error = captureError(() => readLighthouse(file, specs));

    expect(error.code).toBe('QUALITY_WEB_PERF_METRICS_MISSING');
    expect(error.message).toContain('cumulative-layout-shift');
  });

  it('when an audit numeric value parses as Infinity, should treat it as non-finite and reject it', () => {
    // given: raw JSON whose audit numericValue is 1e400 (parsed as Infinity)
    // when: readLighthouse validates the numeric value
    // then: it throws the metrics-missing error
    const raw = validReport().replace('"numericValue":1200', '"numericValue":1e400');
    const file = writeReport('infinite.json', raw);

    const error = captureError(() => readLighthouse(file, specs));

    expect(error.code).toBe('QUALITY_WEB_PERF_METRICS_MISSING');
    expect(error.message).toContain('largest-contentful-paint');
  });

  it('when one audit object is null, should treat it as missing and reject it', () => {
    // given: a report whose largest-contentful-paint audit is null
    // when: readLighthouse reads the audits
    // then: it throws the metrics-missing error
    const file = writeReport(
      'null-audit.json',
      JSON.stringify({
        environment: {},
        audits: {
          'largest-contentful-paint': null,
          'cumulative-layout-shift': { numericValue: 0.01 },
          'total-blocking-time': { numericValue: 50 },
          'total-byte-weight': { numericValue: 50_000 }
        }
      })
    );

    const error = captureError(() => readLighthouse(file, specs));

    expect(error.code).toBe('QUALITY_WEB_PERF_METRICS_MISSING');
    expect(error.message).toContain('largest-contentful-paint');
  });
});
