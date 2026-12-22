// tests/unit/services/quality/quality-design-branches.test.ts
//
// Branch coverage for the design-fidelity check: outside-root inputs, a
// successful URL probe, unexpected input errors, a missing `now`, and the
// noise/top-region/threshold fallbacks when the comparison has no regions.
//
// Dimensions covered: render, behavior, integration, a11y.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { rgbPng } from '../../design/_png-bytes.js';
import { loadQualityConfig } from '../../../../src/services/quality/quality-config.js';
import { runDesignCheck } from '../../../../src/services/quality/quality-design.js';
import type { DesignCheckOptions } from '../../../../src/services/quality/quality-design-report.js';
import type { ImageDiff } from '../../../../src/services/design/image-diff-model.js';

declareDimensions('tests/unit/services/quality/quality-design-branches.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const NOW = new Date('2026-12-20T09:00:00.000Z');
const roots: string[] = [];

const seam = vi.hoisted(() => ({
  custom: null as null | ((input: unknown) => unknown)
}));

vi.mock('../../../../src/services/design/image-diff.js', async () => {
  const actual = await vi.importActual<
    typeof import('../../../../src/services/design/image-diff.js')
  >('../../../../src/services/design/image-diff.js');
  return {
    ...actual,
    compareImages: (input: Parameters<typeof actual.compareImages>[0]) =>
      seam.custom === null
        ? actual.compareImages(input)
        : (seam.custom(input) as ReturnType<typeof actual.compareImages>)
  };
});

afterEach(() => {
  seam.custom = null;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

beforeEach(() => {
  seam.custom = null;
});

const PNG = rgbPng({ width: 8, height: 8, pixel: () => [255, 255, 255] });

function newProject(design: Record<string, unknown> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-quality-design-branches-'));
  roots.push(root);
  writeFileSync(join(root, 'design.png'), PNG);
  writeFileSync(join(root, 'actual.png'), PNG);
  const config = join(root, '.peaks', 'quality', 'config.json');
  mkdirSync(join(root, '.peaks', 'quality'), { recursive: true });
  writeFileSync(
    config,
    JSON.stringify({
      design: {
        maxDiffPct: 2,
        grid: { columns: 4, rows: 2 },
        ...design
      }
    }),
    'utf8'
  );
  return root;
}

function optionsFor(root: string, overrides: Partial<DesignCheckOptions> = {}): DesignCheckOptions {
  return {
    projectRoot: root,
    config: loadQualityConfig(root),
    releaseId: 'rel-branches',
    stage: 'build',
    expected: 'design.png',
    actual: 'actual.png',
    now: NOW,
    ...overrides
  };
}

function fakeDiff(mismatchPct: number, topRegions: []): ImageDiff {
  return {
    ok: true,
    result: {
      width: 8,
      height: 8,
      diffPixels: mismatchPct,
      totalPixels: 100,
      mismatchPct,
      threshold: 0.1,
      fit: 'none',
      regions: [],
      topRegions,
      verdict: 'divergent'
    },
    expected: { path: 'design.png', width: 8, height: 8, bytes: PNG },
    actual: { path: 'actual.png', width: 8, height: 8, bytes: PNG },
    diff: { width: 8, height: 8, bytes: PNG }
  };
}

function withOneShotThreshold(root: string): ReturnType<typeof loadQualityConfig> {
  const config = loadQualityConfig(root);
  let reads = 0;
  Object.defineProperty(config.design, 'maxDiffPct', {
    configurable: true,
    enumerable: true,
    get: () => {
      reads += 1;
      return reads === 1 ? 2 : null;
    }
  });
  return config;
}

describe('Scenario: behavior — input refusals and unexpected errors', () => {
  it('when expected or actual escapes the project root, should refuse outside the root', async () => {
    // given: a design check whose expected path points above the project root
    // when: runDesignCheck prepares its inputs
    // then: the report is not-run with the outside-root reason
    const root = newProject();
    const report = await runDesignCheck(
      optionsFor(root, { expected: '../outside.png', actual: 'actual.png' })
    );
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_DESIGN_INPUT_OUTSIDE');
    expect(report.warnings[0]).toContain('--expected');
  });

  it('when an unexpected non-QualityInputError is thrown, should rethrow it', async () => {
    // given: an expected path that is null instead of a string
    // when: runDesignCheck prepares its inputs
    // then: the TypeError from path resolution propagates instead of becoming a report
    const root = newProject();
    await expect(
      runDesignCheck(optionsFor(root, { expected: null as unknown as string }))
    ).rejects.toThrow(TypeError);
  });
});

describe('Scenario: integration — successful URL probe and omitted clock', () => {
  it('when the probed page answers 200, should record its URL, status and attempt count', async () => {
    // given: a local HTTP server that answers every request with 200
    // when: runDesignCheck probes its URL before comparing identical PNGs
    // then: the summary carries the probed URL, status 200 and one attempt
    const root = newProject();
    const server = createServer((_request, response) => {
      response.statusCode = 200;
      response.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const url = `http://127.0.0.1:${String(port)}/ok`;
      const report = await runDesignCheck(optionsFor(root, { url }));
      expect(report.status).toBe('pass');
      expect(report.design?.url).toBe(url);
      expect(report.design?.httpStatus).toBe(200);
      expect(report.design?.attempts).toBe(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('when no clock is supplied, should stamp the report with the current time', async () => {
    // given: design check options without a `now` clock
    // when: runDesignCheck runs
    // then: the report timestamps are valid ISO strings
    const root = newProject();
    const report = await runDesignCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-branches',
      stage: 'build',
      expected: 'design.png',
      actual: 'actual.png'
    });
    expect(report.status).toBe('pass');
    expect(Number.isNaN(Date.parse(report.startedAt))).toBe(false);
    expect(Number.isNaN(Date.parse(report.finishedAt))).toBe(false);
  });
});

describe('Scenario: render — noise and threshold fallbacks with empty top regions', () => {
  it('when a noise-band diff has no top regions and noiseDecision is not-run, should return noise uncertain', async () => {
    // given: an empty-top-region diff 20% over a threshold cleared to null after the guard
    // when: the check judges a 25-point noise band with noiseDecision not-run
    // then: it is not-run as QUALITY_DESIGN_NOISE_UNCERTAIN with zero top share
    const root = newProject({ noiseTolerancePct: 25, noiseDecision: 'not-run' });
    seam.custom = () => fakeDiff(20, []);
    const report = await runDesignCheck(optionsFor(root, { config: withOneShotThreshold(root) }));
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_DESIGN_NOISE_UNCERTAIN');
    expect(report.warnings[0]).toContain('最高 0%');
  });

  it('when noiseDecision is fail, should judge the diff against the zero fallback threshold', async () => {
    // given: an empty-top-region diff 20% over a threshold cleared to null after the guard
    // when: the check judges a 25-point noise band with noiseDecision fail
    // then: the check fails with an over-threshold finding at threshold 0 and verdict over
    const root = newProject({ noiseTolerancePct: 25, noiseDecision: 'fail' });
    seam.custom = () => fakeDiff(20, []);
    const report = await runDesignCheck(optionsFor(root, { config: withOneShotThreshold(root) }));
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.ruleId).toBe('QUALITY_DESIGN_DIFF_OVER_THRESHOLD');
    expect(report.findings?.[0]?.message).toContain('超出阈值 0%');
    expect(report.findings?.[0]?.message).toContain('顶层热点占比 0%');
    expect(report.design?.thresholdPct).toBe(0);
    expect(report.design?.verdict).toBe('over');
    expect(report.scorecard?.dimensions[0]?.dimension).toBe('pixel_diff');
  });
});
