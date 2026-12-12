/**
 * Frontend performance check through Lighthouse.
 *
 * The URL must be https, carry no credentials and use an approved host. Budgets
 * are strict: a value over its budget fails, with no rounding or tolerance.
 * Lighthouse or Chrome unavailable is not-run, never a pass. Multiple runs are
 * reduced by a per-metric median.
 */

/* eslint-disable no-magic-numbers -- performance weights are protocol constants */

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { qualityDir, toProjectRelative } from './quality-evidence.js';
import type { MeasurementSummary, WebPerfMetric } from './quality-measurement-types.js';
import { WEB_PERF_CONTROL_LOOP, measurementFinding } from './quality-measurement-plain-language.js';
import {
  baseMeasurementReport,
  environmentHash,
  finishMeasurementReport,
  ledgerContext,
  type LedgerContext,
  type MeasurementCheckOptions
} from './quality-measurement-report.js';
import {
  LIGHTHOUSE_VERSION,
  budgetScore,
  defaultLighthouseRunner,
  median,
  metricsFor,
  readLighthouse,
  safeUrl,
  specsFor,
  type LighthouseResult,
  type LighthouseRunner,
  type MetricSpec
} from './quality-web-perf-lighthouse.js';
import {
  QualityInputError,
  type QualityCheckReport,
  type QualityFinding,
  type ScoreDimension
} from './quality-types.js';

export type WebPerfCheckOptions = MeasurementCheckOptions & {
  readonly url: string;
  readonly runner?: LighthouseRunner;
};

type CollectResult =
  | {
      readonly ok: true;
      readonly results: LighthouseResult[];
      readonly reportPaths: string[];
    }
  | { readonly ok: false; readonly code: string; readonly message: string };

function refusal(input: {
  readonly options: WebPerfCheckOptions;
  readonly context: LedgerContext;
  readonly base: QualityCheckReport;
  readonly code: string;
  readonly message: string;
}): QualityCheckReport {
  return finishMeasurementReport({
    options: input.options,
    context: input.context,
    report: { ...input.base, reasonCode: input.code, warnings: [input.message] }
  });
}

function collectRuns(options: WebPerfCheckOptions, specs: readonly MetricSpec[]): CollectResult {
  const runner = options.runner ?? defaultLighthouseRunner;
  const dir = qualityDir(options.projectRoot);
  mkdirSync(dir, { recursive: true });
  const runId = randomUUID().replace(/-/g, '').slice(0, 8);
  const reportPaths: string[] = [];
  const results: LighthouseResult[] = [];
  for (let index = 0; index < options.config.webPerf.runs; index += 1) {
    const outputPath = join(dir, `lighthouse-${runId}-${index}.json`);
    const outcome = runner({
      url: safeUrl(options.url, options.config.webPerf).url,
      outputPath,
      preset: options.config.webPerf.preset
    });
    if (!outcome.ok) {
      return {
        ok: false,
        code: 'QUALITY_WEB_PERF_LIGHTHOUSE_UNAVAILABLE',
        message: `Lighthouse or Chrome unavailable: ${outcome.error ?? 'unknown error'}`
      };
    }
    if (!existsSync(outputPath)) {
      return {
        ok: false,
        code: 'QUALITY_WEB_PERF_REPORT_MISSING',
        message: 'Lighthouse exited 0 but wrote no report file'
      };
    }
    reportPaths.push(toProjectRelative(options.projectRoot, outputPath));
    try {
      results.push(readLighthouse(outputPath, specs));
    } catch (error) {
      if (!(error instanceof QualityInputError)) throw error;
      return { ok: false, code: error.code, message: error.message };
    }
  }
  return { ok: true, results, reportPaths };
}

function findingsFor(metrics: readonly WebPerfMetric[]): QualityFinding[] {
  const findings: QualityFinding[] = [];
  for (const metric of metrics) {
    if (metric.value <= metric.budget) continue;
    findings.push(
      measurementFinding({
        checkId: 'web-perf',
        ruleId: 'QUALITY_WEB_PERF_OVER_BUDGET',
        message: `${metric.metric} ${metric.value} exceeds budget ${metric.budget} by ${metric.delta}`
      })
    );
  }
  return findings;
}

function dimensionsFor(
  values: Readonly<Record<string, number>>,
  specs: readonly MetricSpec[],
  runs: number
): ScoreDimension[] {
  return specs.map((spec) => ({
    dimension: spec.metric,
    score: budgetScore(values[spec.metric] ?? 0, spec.budget),
    weight: spec.weight,
    evidence: `median over ${runs} run(s); budget ${spec.budget}`
  }));
}

function valuesFor(
  results: readonly LighthouseResult[],
  specs: readonly MetricSpec[]
): Record<string, number> {
  const values: Record<string, number> = {};
  for (const spec of specs) {
    values[spec.metric] = median(results.map((result) => result.values[spec.metric] ?? 0));
  }
  return values;
}

function finalReport(input: {
  readonly options: WebPerfCheckOptions;
  readonly context: LedgerContext;
  readonly base: QualityCheckReport;
  readonly collected: Extract<CollectResult, { ok: true }>;
  readonly specs: readonly MetricSpec[];
  readonly envHash: string;
}): QualityCheckReport {
  const { options, context, base, collected, specs, envHash } = input;
  const values = valuesFor(collected.results, specs);
  const metrics = metricsFor(values, specs);
  const findings = findingsFor(metrics);
  const dimensions = dimensionsFor(values, specs, collected.results.length);
  const first = collected.results[0];
  const summary: MeasurementSummary = {
    kind: 'web-perf',
    toolVersion: `lighthouse@${first?.lighthouseVersion ?? LIGHTHOUSE_VERSION}`,
    environmentHash: envHash,
    endpoints: [],
    retry: null,
    lighthouse: {
      version: first?.lighthouseVersion ?? LIGHTHOUSE_VERSION,
      chromeVersion: first?.chromeVersion ?? 'unknown',
      runs: collected.results.length,
      reportPaths: collected.reportPaths,
      metrics
    },
    contract: null
  };
  return finishMeasurementReport({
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
      measurements: summary
    }
  });
}

/** Run the web-performance check. A refusal is a not-run report, never a pass. */
export function runWebPerfCheck(options: WebPerfCheckOptions): QualityCheckReport {
  const startedAt = (options.now ?? new Date()).toISOString();
  const context = ledgerContext(options.projectRoot, options.config);
  const envHash = environmentHash('lighthouse');
  const base = baseMeasurementReport({
    options,
    kind: 'web-perf',
    controlLoop: WEB_PERF_CONTROL_LOOP,
    startedAt
  });
  const budgets = options.config.webPerf.budgets;
  if (budgets === null) {
    return refusal({
      options,
      context,
      base,
      code: 'QUALITY_WEB_PERF_BUDGETS_MISSING',
      message: 'config.webPerf.budgets is not configured; the check cannot judge a pass'
    });
  }
  try {
    safeUrl(options.url, options.config.webPerf);
  } catch (error) {
    if (!(error instanceof QualityInputError)) throw error;
    return refusal({ options, context, base, code: error.code, message: error.message });
  }
  const specs = specsFor(budgets);
  const collected = collectRuns(options, specs);
  if (!collected.ok) {
    return refusal({ options, context, base, code: collected.code, message: collected.message });
  }
  return finalReport({ options, context, base, collected, specs, envHash });
}
