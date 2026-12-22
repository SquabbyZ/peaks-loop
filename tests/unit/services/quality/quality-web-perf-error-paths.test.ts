// tests/unit/services/quality/quality-web-perf-error-paths.test.ts
//
// Error-propagation and missing-value branches of the web-performance check.
// The Lighthouse module's two side-effect boundaries are replaced with mock
// functions so the non-QualityInputError rethrow paths and a sparse metric map
// can be exercised without spawning Chrome.
//
// Dimensions:
//   - behavior:    thrown error propagation and zero fallback for missing metrics
//   - render:      the passing report's metric values
//   - integration: real temp project with a mocked reader/safeUrl boundary
//   - a11y:        OMITTED — no human-facing message beyond the report fields asserted

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { loadQualityConfig } from '../../../../src/services/quality/quality-config.js';
import { runWebPerfCheck } from '../../../../src/services/quality/quality-web-perf.js';

const mocks = vi.hoisted(() => ({
  readLighthouse: vi.fn(),
  safeUrl: vi.fn()
}));

vi.mock(
  '../../../../src/services/quality/quality-web-perf-lighthouse.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/quality/quality-web-perf-lighthouse.js')
      >();
    return {
      ...actual,
      readLighthouse: mocks.readLighthouse,
      safeUrl: mocks.safeUrl
    };
  }
);

declareDimensions(
  'tests/unit/services/quality/quality-web-perf-error-paths.test.ts',
  ['behavior', 'render', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'no human-facing message beyond report fields asserted in behavior'
    }
  ]
);

const NOW = new Date('2026-12-12T01:00:00.000Z');
const URL = 'https://allowed.test/page';
const roots: string[] = [];

beforeEach(() => {
  mocks.readLighthouse.mockReset();
  mocks.safeUrl.mockReset();
  mocks.safeUrl.mockReturnValue({ display: URL, url: URL });
});

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-webperf-errors-'));
  roots.push(root);
  mkdirSync(join(root, '.peaks', 'quality'), { recursive: true });
  writeFileSync(
    join(root, '.peaks', 'quality', 'config.json'),
    JSON.stringify({
      webPerf: {
        budgets: { lcpMs: 2500, cls: 0.1, tbtMs: 200, totalBytes: 1000000 },
        runs: 1,
        preset: 'desktop',
        approvedHosts: ['allowed.test']
      }
    }),
    'utf8'
  );
  return root;
}

function optionsFor(root: string) {
  return {
    projectRoot: root,
    config: loadQualityConfig(root),
    releaseId: 'rel-1',
    stage: 'build' as const,
    url: URL,
    runner: (input: { outputPath: string }) => {
      mkdirSync(dirname(input.outputPath), { recursive: true });
      writeFileSync(input.outputPath, '{}', 'utf8');
      return { ok: true };
    },
    now: NOW
  };
}

describe('Scenario: behavior — non-input errors propagate', () => {
  it('when reading the Lighthouse report throws a plain error, should rethrow it', () => {
    // given: a report reader that throws a non-QualityInputError
    // when: the check collects its runs
    // then: the error escapes instead of becoming a refusal
    const root = makeRoot();
    mocks.readLighthouse.mockImplementation(() => {
      throw new Error('report reader exploded');
    });
    expect(() => runWebPerfCheck(optionsFor(root))).toThrow('report reader exploded');
  });

  it('when safeUrl throws a plain error, should rethrow it', () => {
    // given: a URL validator that throws a non-QualityInputError
    // when: the check validates the URL
    // then: the error escapes instead of becoming a refusal
    const root = makeRoot();
    mocks.safeUrl.mockImplementation(() => {
      throw new Error('validator exploded');
    });
    expect(() => runWebPerfCheck(optionsFor(root))).toThrow('validator exploded');
  });
});

describe('Scenario: render — sparse Lighthouse metric values default to zero', () => {
  it('when a run returns no metric values, should score them as zero', () => {
    // given: a reader that returns an empty value map
    // when: the check runs
    // then: every metric defaults to zero and the report passes its generous budgets
    const root = makeRoot();
    mocks.readLighthouse.mockReturnValue({
      lighthouseVersion: '13.8.0',
      chromeVersion: '131.0.0.0',
      values: {}
    });
    const report = runWebPerfCheck(optionsFor(root));
    expect(report.status).toBe('pass');
    expect(report.measurements?.lighthouse?.metrics.map((metric) => metric.value)).toEqual([
      0, 0, 0, 0
    ]);
    expect(report.measurements?.lighthouse?.chromeVersion).toBe('131.0.0.0');
  });

  it('when only one metric is present, should mix the measured value with zero defaults', () => {
    // given: a reader that returns only the LCP metric
    // when: the check runs
    // then: LCP keeps its value while the other metrics read zero
    const root = makeRoot();
    mocks.readLighthouse.mockReturnValue({
      lighthouseVersion: '13.8.0',
      chromeVersion: '131.0.0.0',
      values: { lcp: 1000 }
    });
    const report = runWebPerfCheck(optionsFor(root));
    expect(report.status).toBe('pass');
    expect(report.measurements?.lighthouse?.metrics.map((metric) => metric.value)).toEqual([
      1000, 0, 0, 0
    ]);
  });
});
