/**
 * Design-fidelity check: reuse the measured `peaks design diff` comparison and
 * judge its percentage against the project threshold.
 *
 * The screenshot is captured outside this command (Playwright MCP or a person)
 * and passed as a file; Playwright is never an npm dependency here. A missing
 * design/screenshot, an unreadable image, an unreachable page, a missing
 * threshold or unjudgeable font/antialias noise is not-run, never a pass.
 */

/* eslint-disable no-magic-numbers -- threshold and score constants are protocol values */

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

import { normalizePath } from '../../shared/path-utils.js';
import { compareImages } from '../design/image-diff.js';
import type { ImageDiffResult } from '../design/image-diff-model.js';
import type { DesignSummary, QualityDesignConfig } from './quality-design-types.js';
import { qualityDir, safeFileStem, toProjectRelative } from './quality-evidence.js';
import { DESIGN_NEXT_STEPS, designFinding } from './quality-plain-language.js';
import { environmentHash, ledgerContext } from './quality-measurement-report.js';
import { probeUrl } from './quality-design-probe.js';
import { dimensionsFor } from './quality-design-score.js';
import {
  baseDesignReport,
  finishReport,
  notRun,
  type DesignCheckOptions
} from './quality-design-report.js';
import {
  QualityInputError,
  type QualityCheckReport,
  type QualityFinding
} from './quality-types.js';

const HOTSPOT_DIFFUSE_SHARE = 10;

export type { DesignCheckOptions };

type Probed = {
  readonly display: string | null;
  readonly status: number | null;
  readonly attempts: number;
};

type Prepared =
  | {
      readonly ok: true;
      readonly expected: string;
      readonly actual: string;
      readonly probed: Probed;
    }
  | { readonly ok: false; readonly code: string; readonly message: string };

function projectFile(projectRoot: string, path: string, label: string): string {
  const absolute = resolve(projectRoot, path);
  const rel = normalizePath(relative(projectRoot, absolute));
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new QualityInputError(
      'QUALITY_DESIGN_INPUT_OUTSIDE',
      `${label} must stay under the project root`
    );
  }
  if (!existsSync(absolute)) {
    throw new QualityInputError('QUALITY_DESIGN_INPUT_MISSING', `${label} not found: ${rel}`);
  }
  return rel;
}

async function prepareInputs(options: DesignCheckOptions): Promise<Prepared> {
  let probed: Probed = { display: null, status: null, attempts: 0 };
  if (options.url !== undefined && options.url.length > 0) {
    const probe = await probeUrl(options.url);
    if (!probe.ok) return { ok: false, code: probe.code, message: probe.message };
    probed = { display: probe.display, status: probe.status, attempts: probe.attempts };
  }
  try {
    return {
      ok: true,
      expected: projectFile(options.projectRoot, options.expected, '--expected'),
      actual: projectFile(options.projectRoot, options.actual, '--actual'),
      probed
    };
  } catch (error) {
    if (!(error instanceof QualityInputError)) throw error;
    return { ok: false, code: error.code, message: error.message };
  }
}

function noiseUncertain(result: ImageDiffResult, config: QualityDesignConfig): boolean {
  if (result.mismatchPct <= (config.maxDiffPct ?? 0)) return false;
  const topShare = result.topRegions[0]?.share ?? 0;
  const band = result.mismatchPct - (config.maxDiffPct ?? 0) <= config.noiseTolerancePct;
  return result.topRegions.length === 0 || (band && topShare < HOTSPOT_DIFFUSE_SHARE);
}

function summaryFor(input: {
  readonly result: ImageDiffResult;
  readonly config: QualityDesignConfig;
  readonly expected: string;
  readonly actual: string;
  readonly diffImagePath: string;
  readonly probed: Probed;
  readonly envHash: string;
}): DesignSummary {
  const { result, config, expected, actual, diffImagePath, probed, envHash } = input;
  return {
    mismatchPct: result.mismatchPct,
    thresholdPct: config.maxDiffPct ?? 0,
    pixelThreshold: config.pixelThreshold,
    diffPixels: result.diffPixels,
    totalPixels: result.totalPixels,
    grid: config.grid,
    regions: result.regions,
    topRegions: result.topRegions,
    expectedPath: expected,
    actualPath: actual,
    diffImagePath,
    url: probed.display,
    httpStatus: probed.status,
    attempts: probed.attempts,
    viewport: config.viewport,
    dpr: config.dpr,
    device: config.device,
    environmentHash: envHash,
    verdict: result.mismatchPct > (config.maxDiffPct ?? 0) ? 'over' : 'within',
    nextSteps: DESIGN_NEXT_STEPS
  };
}

function findingsFor(result: ImageDiffResult, config: QualityDesignConfig): QualityFinding[] {
  const threshold = config.maxDiffPct ?? 0;
  if (result.mismatchPct <= threshold) return [];
  const topShare = result.topRegions[0]?.share ?? 0;
  return [
    designFinding({
      ruleId: 'QUALITY_DESIGN_DIFF_OVER_THRESHOLD',
      message: `差异 ${result.mismatchPct}% 超出阈值 ${threshold}% 共 ${Math.round((result.mismatchPct - threshold) * 100) / 100} 个百分点（顶层热点占比 ${topShare}%，grid ${config.grid.columns}x${config.grid.rows}）`
    })
  ];
}

function writeDiffImage(options: DesignCheckOptions, bytes: Buffer): string {
  const runId = randomUUID().replace(/-/g, '').slice(0, 8);
  const directory = qualityDir(options.projectRoot);
  mkdirSync(directory, { recursive: true });
  const absolute = join(directory, `design-diff-${safeFileStem(options.releaseId)}-${runId}.png`);
  writeFileSync(absolute, bytes);
  return toProjectRelative(options.projectRoot, absolute);
}

function noiseReport(input: {
  readonly options: DesignCheckOptions;
  readonly context: ReturnType<typeof ledgerContext>;
  readonly base: QualityCheckReport;
  readonly result: ImageDiffResult;
  readonly config: QualityDesignConfig;
}): QualityCheckReport {
  const topShare = input.result.topRegions[0]?.share ?? 0;
  return finishReport({
    options: input.options,
    context: input.context,
    report: {
      ...input.base,
      reasonCode: 'QUALITY_DESIGN_NOISE_UNCERTAIN',
      warnings: [
        `差异无法判定来源（可能是字体/抗锯齿噪声）：${input.result.mismatchPct}% > ${input.config.maxDiffPct}%，且热点分散（最高 ${topShare}%）`
      ]
    }
  });
}

function judgeAndFinish(input: {
  readonly options: DesignCheckOptions;
  readonly context: ReturnType<typeof ledgerContext>;
  readonly base: QualityCheckReport;
  readonly result: ImageDiffResult;
  readonly prepared: Extract<Prepared, { ok: true }>;
  readonly config: QualityDesignConfig;
  readonly envHash: string;
  readonly diffImagePath: string;
}): QualityCheckReport {
  const { options, context, base, result, prepared, config, envHash, diffImagePath } = input;
  if (noiseUncertain(result, config) && config.noiseDecision === 'not-run') {
    return noiseReport({ options, context, base, result, config });
  }
  const findings = findingsFor(result, config);
  const dimensions = dimensionsFor(result.mismatchPct, config.maxDiffPct ?? 0, result.topRegions);
  const summary = summaryFor({
    result,
    config,
    expected: prepared.expected,
    actual: prepared.actual,
    diffImagePath,
    probed: prepared.probed,
    envHash
  });
  return finishReport({
    options,
    context,
    report: {
      ...base,
      status: findings.length === 0 ? 'pass' : 'fail',
      findings,
      scorecard: {
        total: Math.round(
          dimensions.reduce((sum, dimension) => sum + dimension.score * dimension.weight, 0)
        ),
        dimensions
      },
      design: summary
    }
  });
}

/** Run the design-fidelity check. A refusal is a not-run report, never a pass. */
export async function runDesignCheck(options: DesignCheckOptions): Promise<QualityCheckReport> {
  const startedAt = (options.now ?? new Date()).toISOString();
  const context = ledgerContext(options.projectRoot, options.config);
  const envHash = environmentHash('design');
  const base = baseDesignReport(options, startedAt);
  const config = options.config.design;
  if (config.maxDiffPct === null) {
    return notRun({
      options,
      context,
      base,
      code: 'QUALITY_DESIGN_THRESHOLD_MISSING',
      message: 'config.design.maxDiffPct is not configured; the comparison is not-run'
    });
  }
  const prepared = await prepareInputs(options);
  if (!prepared.ok) {
    return notRun({ options, context, base, code: prepared.code, message: prepared.message });
  }
  const compared = compareImages({
    projectRoot: options.projectRoot,
    expected: prepared.expected,
    actual: prepared.actual,
    threshold: config.pixelThreshold,
    grid: config.grid,
    fit: config.fit
  });
  if (!compared.ok) {
    return notRun({
      options,
      context,
      base,
      code: 'QUALITY_DESIGN_COMPARE_REFUSED',
      message: `${compared.code}: ${compared.message}`
    });
  }
  const result = compared.result;
  const diffImagePath = writeDiffImage(options, compared.diff.bytes);
  return judgeAndFinish({
    options,
    context,
    base,
    result,
    prepared,
    config,
    envHash,
    diffImagePath
  });
}
