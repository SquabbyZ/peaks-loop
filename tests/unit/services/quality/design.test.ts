// tests/unit/services/quality/design.test.ts
//
// Slice F: design-fidelity pixel comparison. Known-diff PNG fixtures are
// generated with pngjs; the measured diff comes from the real design diff core.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadQualityConfig } from '../../../../src/services/quality/quality-config.js';
import { runDesignCheck } from '../../../../src/services/quality/quality-design.js';
import type { QualityCheckReport } from '../../../../src/services/quality/quality-types.js';

const NOW = new Date('2026-12-12T01:00:00.000Z');
let server: Server;

beforeAll(async () => {
  server = createServer((request, response) => {
    response.statusCode = request.url === '/login' ? 401 : 200;
    response.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error === undefined ? resolve() : reject(error)))
  );
});

function baseUrl(): string {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

type Rgba = [number, number, number, number];

function makePng(width: number, height: number, color: (x: number, y: number) => Rgba): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [red, green, blue, alpha] = color(x, y);
      const at = (y * width + x) * 4;
      png.data[at] = red;
      png.data[at + 1] = green;
      png.data[at + 2] = blue;
      png.data[at + 3] = alpha;
    }
  }
  return PNG.sync.write(png);
}

function writeFile(root: string, rel: string, bytes: Buffer | string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}

function writeJson(root: string, rel: string, value: unknown): void {
  writeFile(root, rel, `${JSON.stringify(value, null, 2)}\n`);
}

const WHITE = (): Rgba => [255, 255, 255, 255];
const HALF: (x: number) => Rgba = (x) => (x < 10 ? [255, 255, 255, 255] : [0, 0, 0, 255]);

function prepare(root: string, design: Record<string, unknown> = {}): void {
  writeFile(root, 'design.png', makePng(20, 10, WHITE));
  writeFile(root, 'actual.png', makePng(20, 10, HALF));
  writeJson(root, '.peaks/quality/config.json', {
    design: {
      maxDiffPct: 2,
      grid: { columns: 4, rows: 2 },
      noiseTolerancePct: 1,
      ...design
    }
  });
}

async function run(root: string): Promise<QualityCheckReport> {
  return runDesignCheck({
    projectRoot: root,
    config: loadQualityConfig(root),
    releaseId: 'rel-1',
    stage: 'build',
    expected: 'design.png',
    actual: 'actual.png',
    now: NOW
  });
}

describe('design check — AC-F-1..F-5', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-design-');

  it('when the images match, should pass with a 0% diff and the scorecard', async () => {
    // given: the same PNG for the design and the screenshot
    // when: the measured diff runs
    // then: pass, 0%, five scorecard fields and no findings
    const root = ws().path;
    writeFile(root, 'design.png', makePng(20, 10, WHITE));
    writeFile(root, 'actual.png', makePng(20, 10, WHITE));
    writeJson(root, '.peaks/quality/config.json', {
      design: { maxDiffPct: 2, grid: { columns: 4, rows: 2 } }
    });
    const report = await run(root);
    expect(report.status).toBe('pass');
    expect(report.design?.mismatchPct).toBe(0);
    expect(report.findings).toEqual([]);
    expect(report.scorecard?.dimensions.map((dimension) => dimension.dimension)).toEqual([
      'pixel_diff',
      'hotspot_coverage',
      'fidelity'
    ]);
    expect(report.design?.nextSteps.developer).toContain('peaks-code');
    expect(report.design?.nextSteps.nonDeveloper).toContain('style issue');
  });

  it('when the diff is over the threshold, should fail with the delta and hotspots', async () => {
    // given: half of the image differs, with a 2% threshold
    // when: the measured diff runs
    // then: fail, with the percentage, threshold, hotspots and image paths
    const root = ws().path;
    prepare(root);
    const report = await run(root);
    expect(report.status).toBe('fail');
    expect(report.design?.mismatchPct).toBeGreaterThan(2);
    expect(report.design?.thresholdPct).toBe(2);
    expect(report.design?.topRegions.length).toBeGreaterThan(0);
    expect(report.design?.expectedPath).toBe('design.png');
    expect(report.design?.actualPath).toBe('actual.png');
    expect(report.design?.diffImagePath).toContain('design-diff-');
    expect(report.findings?.[0]?.ruleId).toBe('QUALITY_DESIGN_DIFF_OVER_THRESHOLD');
    expect(report.findings?.[0]?.message).toContain('超出阈值');
    const evidence = readFileSync(join(root, report.evidencePath ?? ''), 'utf8');
    expect(evidence).toContain('design.png');
    expect(evidence).toContain('design-diff-');
    expect(evidence).not.toContain('data:image');
  });

  it('when the design, screenshot or threshold is missing, should not run', async () => {
    // given: missing files and an unconfigured threshold
    // when: each check runs
    // then: each is not-run with a named reason, never a pass
    const missingActual = ws().path;
    prepare(missingActual);
    writeJson(missingActual, '.peaks/quality/config.json', { design: { maxDiffPct: 2 } });
    const missingActualReport = await runDesignCheck({
      projectRoot: missingActual,
      config: loadQualityConfig(missingActual),
      releaseId: 'rel-1',
      stage: 'build',
      expected: 'design.png',
      actual: 'missing.png',
      now: NOW
    });
    expect(missingActualReport.status).toBe('not-run');
    expect(missingActualReport.reasonCode).toBe('QUALITY_DESIGN_INPUT_MISSING');

    const noThreshold = ws().path;
    prepare(noThreshold);
    writeJson(noThreshold, '.peaks/quality/config.json', { design: {} });
    const noThresholdReport = await run(noThreshold);
    expect(noThresholdReport.status).toBe('not-run');
    expect(noThresholdReport.reasonCode).toBe('QUALITY_DESIGN_THRESHOLD_MISSING');

    const badFormat = ws().path;
    prepare(badFormat);
    writeFile(badFormat, 'actual.txt', 'not a png');
    const badFormatReport = await runDesignCheck({
      projectRoot: badFormat,
      config: loadQualityConfig(badFormat),
      releaseId: 'rel-1',
      stage: 'build',
      expected: 'design.png',
      actual: 'actual.txt',
      now: NOW
    });
    expect(badFormatReport.status).toBe('not-run');
    expect(badFormatReport.reasonCode).toBe('QUALITY_DESIGN_COMPARE_REFUSED');
  });

  it('when the page requires login or is unreachable, should not run with URL/status/attempts', async () => {
    // given: a 401 page and a closed port
    // when: each check runs
    // then: not-run with the recorded URL, status and attempts
    const root = ws().path;
    prepare(root);
    const login = await runDesignCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      expected: 'design.png',
      actual: 'actual.png',
      url: `${baseUrl()}/login`,
      now: NOW
    });
    expect(login.status).toBe('not-run');
    expect(login.reasonCode).toBe('QUALITY_DESIGN_PAGE_LOGIN_REQUIRED');
    expect(login.warnings[0]).toContain('HTTP 401');
    expect(login.warnings[0]).toContain('attempt 1');
    expect(login.warnings[0]).toContain(baseUrl());

    const unreachable = await runDesignCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      expected: 'design.png',
      actual: 'actual.png',
      url: 'http://127.0.0.1:9/page',
      now: NOW
    });
    expect(unreachable.status).toBe('not-run');
    expect(unreachable.reasonCode).toBe('QUALITY_DESIGN_PAGE_UNREACHABLE');
    expect(unreachable.warnings[0]).toContain('2 attempt');
  });

  it('when the URL carries credentials, should not run and not echo them', async () => {
    // given: a URL with a username and password
    // when: the check runs
    // then: not-run and the evidence does not contain the credential
    const root = ws().path;
    prepare(root);
    const report = await runDesignCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      expected: 'design.png',
      actual: 'actual.png',
      url: `http://user:password@127.0.0.1:${(server.address() as AddressInfo).port}/ok`,
      now: NOW
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_DESIGN_URL_UNSAFE');
    const evidence = readFileSync(join(root, report.evidencePath ?? ''), 'utf8');
    expect(evidence).not.toContain('password');
  });

  it('when the diff is diffuse and within the noise band, should not run', async () => {
    // given: 10% of pixels differ evenly across a 10x10 grid, threshold 5%
    // when: the check runs
    // then: it is not-run as font/antialias noise, not a pass
    const root = ws().path;
    writeFile(root, 'design.png', makePng(100, 100, WHITE));
    writeFile(
      root,
      'actual.png',
      makePng(100, 100, (x, y) =>
        (y * 100 + x) % 10 === 0 ? [0, 0, 0, 255] : [255, 255, 255, 255]
      )
    );
    writeJson(root, '.peaks/quality/config.json', {
      design: {
        maxDiffPct: 5,
        grid: { columns: 10, rows: 10 },
        noiseTolerancePct: 10,
        noiseDecision: 'not-run'
      }
    });
    const report = await run(root);
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_DESIGN_NOISE_UNCERTAIN');
    expect(report.warnings[0]).toContain('字体/抗锯齿噪声');
  });

  it('when the same images run twice, should produce the same result hash', async () => {
    // given: a known-diff pair
    // when: the check runs twice
    // then: findings, scorecard and result hash match; only the diff path differs
    const root = ws().path;
    prepare(root);
    const first = await run(root);
    const second = await run(root);
    expect(second.findings).toEqual(first.findings);
    expect(second.scorecard).toEqual(first.scorecard);
    expect(second.resultHash).toBe(first.resultHash);
    expect(second.design?.diffImagePath).not.toBe(first.design?.diffImagePath);
  });
});
