// tests/unit/services/quality/quality-load-artillery-branches.test.ts
//
// Branch coverage for report parsing (malformed, legacy and modern shapes)
// and scenario dry-run validation.
//
// Dimensions covered: behavior.
// Omitted: render (the normalized output shape is checked in the runner
// test), integration (dry-run only reads local temp fixtures), a11y (no
// operator-facing output originates in these helpers).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  defaultScenarioDryRunner,
  parseArtilleryReport
} from '../../../../src/services/quality/quality-load-artillery.js';

declareDimensions(
  'tests/unit/services/quality/quality-load-artillery-branches.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'normalized output shape is checked in the runner test' },
    { dim: 'integration', reason: 'dry-run only reads local temp fixtures' },
    { dim: 'a11y', reason: 'no operator-facing output originates in these helpers' }
  ]
);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // Windows open-handle race; the temp dir is reapable either way.
    }
  }
});

function tmpRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-artillery-branch-'));
  roots.push(root);
  return root;
}

function writeFile(root: string, rel: string, content: string): string {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return abs;
}

describe('behavior — report parsing branches', () => {
  it('when the raw report is not an object, should return a zeroed run with a 1.0 error rate', () => {
    // given: a non-object raw report value
    // when: the report is parsed
    // then: every number defaults to 0 and the zero-request error rate is 1
    expect(parseArtilleryReport(null)).toEqual({
      samples: 0,
      p50: 0,
      p95: 0,
      p99: 0,
      rps: 0,
      errorRate: 1
    });
    expect(parseArtilleryReport('not-an-object').errorRate).toBe(1);
  });

  it('when request_rate is an object with a mean, should read the mean', () => {
    // given: a v2 aggregate whose request_rate is an object carrying mean
    // when: the report is parsed
    // then: rps is the rounded mean
    const parsed = parseArtilleryReport({
      aggregate: {
        counters: { 'http.requests': 2, 'http.codes.200': 2 },
        rates: { 'http.request_rate': { mean: 12.34 } }
      }
    });
    expect(parsed.rps).toBe(12.3);
  });

  it('when request_rate is neither a number nor an object, should report zero rps', () => {
    // given: a request_rate string that carries no mean
    // when: the report is parsed
    // then: rps falls back to 0
    const parsed = parseArtilleryReport({
      aggregate: {
        counters: { 'http.requests': 1, 'http.codes.200': 1 },
        rates: { 'http.request_rate': 'fast' }
      }
    });
    expect(parsed.rps).toBe(0);
  });

  it('when the histogram count is zero, should fall back to the response counter for samples', () => {
    // given: counters with five responses and a histogram whose count is 0
    // when: the report is parsed
    // then: samples come from responses and percentiles are rounded
    const parsed = parseArtilleryReport({
      aggregate: {
        counters: {
          'http.requests': 5,
          'http.responses': 5,
          'http.codes.200': 2,
          'http.codes.204': 1,
          'http.codes.302': 1,
          'http.codes.500': 1
        },
        histograms: {
          'http.response_time': { count: 0, p50: 1.24, p95: 2.26, p99: 3.04 }
        }
      }
    });
    expect(parsed.samples).toBe(5);
    expect(parsed.p50).toBe(1.2);
    expect(parsed.p95).toBe(2.3);
    expect(parsed.p99).toBe(3);
    expect(parsed.errorRate).toBe(0.4);
  });

  it('when top-level errors exist alongside endpoint errors, should count only the top-level errors', () => {
    // given: two failed codes, one top-level error and one endpoint error
    // when: the report is parsed
    // then: failed is codes + top-level errors (not the mirrored endpoint counter)
    const parsed = parseArtilleryReport({
      aggregate: {
        counters: {
          'http.requests': 4,
          'http.codes.200': 1,
          'http.codes.500': 1,
          'errors.ERR_A': 1,
          'plugins.metrics-by-endpoint./ok.errors.ERR_A': 1
        }
      }
    });
    expect(parsed.errorRate).toBe(0.5);
  });

  it('when top-level errors are zero, should fall back to endpoint errors', () => {
    // given: one endpoint-scoped error and no top-level error counter
    // when: the report is parsed
    // then: the endpoint error counts as a failure
    const parsed = parseArtilleryReport({
      aggregate: {
        counters: {
          'http.requests': 3,
          'http.codes.200': 2,
          'plugins.metrics-by-endpoint./ok.errors.ERR_B': 1
        }
      }
    });
    expect(parsed.errorRate).toBe(0.3333);
  });

  it('when request counters are non-finite, should treat them as zero', () => {
    // given: a request counter of Infinity and a code counter of NaN
    // when: the report is parsed
    // then: both coerce to zero and the empty sent count yields errorRate 1
    const parsed = parseArtilleryReport({
      aggregate: {
        counters: { 'http.requests': Infinity, 'http.codes.200': NaN }
      }
    });
    expect(parsed.samples).toBe(0);
    expect(parsed.errorRate).toBe(1);
  });

  it('when a histogram exists with a positive count but no sent requests, should still yield errorRate 1', () => {
    // given: a histogram of 4 samples and no http.requests counter
    // when: the report is parsed
    // then: samples come from the histogram and the zero-sent guard yields 1
    const parsed = parseArtilleryReport({
      aggregate: {
        histograms: { 'http.response_time': { count: 4, p50: 2 } }
      }
    });
    expect(parsed.samples).toBe(4);
    expect(parsed.errorRate).toBe(1);
  });

  it('when a legacy aggregate carries only latency, should still detect the legacy shape', () => {
    // given: an aggregate with latency and no requestsCompleted
    // when: the report is parsed
    // then: the legacy parser runs and the zero-sent guard yields errorRate 1
    const parsed = parseArtilleryReport({
      aggregate: {
        latency: { p50: 4, p95: 8, p99: 9 },
        rps: { mean: 10 },
        codes: { '200': 1 },
        errors: {}
      }
    });
    expect(parsed.samples).toBe(0);
    expect(parsed.p50).toBe(4);
    expect(parsed.rps).toBe(10);
    expect(parsed.errorRate).toBe(1);
  });

  it('when a legacy aggregate has non-numeric error entries, should sum only finite numbers', () => {
    // given: legacy errors mixing a number, a string and NaN
    // when: the report is parsed
    // then: only the numeric error counts toward failures
    const parsed = parseArtilleryReport({
      aggregate: {
        requestsCompleted: 8,
        latency: { p50: 1, p95: 2, p99: 3 },
        rps: { mean: 4 },
        codes: { '200': 7, '400': 1 },
        errors: { ERR_A: 2, ERR_B: 'two', ERR_C: NaN }
      }
    });
    expect(parsed.errorRate).toBe(0.3);
  });

  it('when a legacy aggregate has only requestsCompleted, should read it through the first legacy key', () => {
    // given: an aggregate with requestsCompleted and no latency
    // when: the report is parsed
    // then: the first legacy-key check alone selects legacy parsing
    const parsed = parseArtilleryReport({
      aggregate: { requestsCompleted: 3, codes: { '200': 3 } }
    });
    expect(parsed.samples).toBe(3);
    expect(parsed.errorRate).toBe(0);
  });
});

describe('behavior — scenario dry-run validation', () => {
  const validScenario = [
    'config:',
    '  target: "http://127.0.0.1:1"',
    'scenarios:',
    '  - flow: []'
  ].join('\n');

  it('when a scenario declares config, target and scenarios with no Playwright engine, should be accepted', () => {
    // given: a scenario file satisfying all four required markers
    // when: the dry runner validates it
    // then: the scenario is accepted
    const root = tmpRoot();
    const file = writeFile(root, 'ok.yml', `${validScenario}\n`);
    expect(defaultScenarioDryRunner(file)).toBe(true);
  });

  it('when a scenario declares a non-Playwright engine, should still be accepted', () => {
    // given: a valid scenario with an explicit http engine
    // when: the dry runner validates it
    // then: only playwright is refused
    const root = tmpRoot();
    const file = writeFile(root, 'http.yml', `${validScenario}\n  engine: http\n`);
    expect(defaultScenarioDryRunner(file)).toBe(true);
  });

  it('when a scenario selects the playwright engine, should be refused', () => {
    // given: a valid scenario whose engine line is playwright with padding
    // when: the dry runner validates it
    // then: the Playwright engine is rejected
    const root = tmpRoot();
    const file = writeFile(root, 'pw.yml', `${validScenario}\n  engine: playwright  \n`);
    expect(defaultScenarioDryRunner(file)).toBe(false);
  });

  it('when a scenario is missing config, target or scenarios, should be refused', () => {
    // given: three scenario files each dropping a required marker
    // when: the dry runner validates each
    // then: every missing marker is refused
    const root = tmpRoot();
    const noConfig = writeFile(
      root,
      'no-config.yml',
      'target: http://x\nscenarios:\n  - flow: []\n'
    );
    const noTarget = writeFile(root, 'no-target.yml', 'config:\nscenarios:\n  - flow: []\n');
    const noScenarios = writeFile(root, 'no-scenarios.yml', 'config:\ntarget: http://x\n');
    expect(defaultScenarioDryRunner(noConfig)).toBe(false);
    expect(defaultScenarioDryRunner(noTarget)).toBe(false);
    expect(defaultScenarioDryRunner(noScenarios)).toBe(false);
  });

  it('when a scenario file is blank, should be refused', () => {
    // given: a whitespace-only scenario file
    // when: the dry runner validates it
    // then: blank content is rejected before any marker checks
    const root = tmpRoot();
    const file = writeFile(root, 'blank.yml', '   \n\t\n');
    expect(defaultScenarioDryRunner(file)).toBe(false);
  });

  it('when the scenario path is unreadable, should return false rather than throw', () => {
    // given: a path that does not exist on disk
    // when: the dry runner reads it
    // then: the read failure is mapped to a refusal
    const root = tmpRoot();
    expect(defaultScenarioDryRunner(join(root, 'missing.yml'))).toBe(false);
  });
});
