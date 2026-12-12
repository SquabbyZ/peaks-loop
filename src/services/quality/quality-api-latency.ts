/**
 * API latency check: autocannon after warmup, p50/p95/p99 against the budgets,
 * one retry when the error rate is over the limit, and not-run below the
 * minimum sample count.
 *
 * p95 is interpolated from autocannon's p90 and p97.5 because the tool does not
 * expose a p95 bucket or raw samples; p99 is the tool's own. Because the
 * interpolation can hide a true p95, the budget rule is conservative: it also
 * fails when p97.5 exceeds the p95 budget, and the evidence records p90, p97.5
 * and the method.
 */

/* eslint-disable no-magic-numbers -- latency weights are protocol constants */

import type { ApiLatencyMeasurement, MeasurementSummary } from './quality-measurement-types.js';
import {
  API_LATENCY_CONTROL_LOOP,
  measurementFinding
} from './quality-measurement-plain-language.js';
import {
  AUTOCANNON_VERSION,
  defaultRunner,
  runEndpoint,
  type LatencyRunner
} from './quality-api-latency-measure.js';
import {
  baseMeasurementReport,
  environmentHash,
  finishMeasurementReport,
  ledgerContext,
  type MeasurementCheckOptions
} from './quality-measurement-report.js';
import type { QualityCheckReport, QualityFinding, ScoreDimension } from './quality-types.js';

export type ApiLatencyCheckOptions = MeasurementCheckOptions & {
  readonly runner?: LatencyRunner;
};

function effectiveP95(measurement: ApiLatencyMeasurement): number {
  return Math.max(measurement.p95, measurement.p97_5);
}

function budgetScore(value: number, budget: number): number {
  if (value <= budget) return 100;
  return Math.max(0, 100 - Math.ceil(((value - budget) / budget) * 100));
}

function dimensionsFor(measurements: readonly ApiLatencyMeasurement[]): ScoreDimension[] {
  const average = (pick: (measurement: ApiLatencyMeasurement) => number): number =>
    Math.round(
      measurements.reduce((sum, measurement) => sum + pick(measurement), 0) / measurements.length
    );
  return [
    {
      dimension: 'p95_latency',
      score: average((measurement) =>
        budgetScore(effectiveP95(measurement), measurement.p95BudgetMs)
      ),
      weight: 0.4,
      evidence: `${measurements.length} endpoint(s); conservative p95 uses max(estimate, p97.5) against the configured budget`
    },
    {
      dimension: 'p99_latency',
      score: average((measurement) => budgetScore(measurement.p99, measurement.p99BudgetMs)),
      weight: 0.35,
      evidence: `${measurements.length} endpoint(s); p99 measured against the configured budgets`
    },
    {
      dimension: 'error_rate',
      score: average((measurement) =>
        measurement.errorRate <= measurement.maxErrorRate ? 100 : 0
      ),
      weight: 0.25,
      evidence: `${measurements.length} endpoint(s); error rate measured against the configured maximum`
    }
  ];
}

function breachesFor(measurement: ApiLatencyMeasurement): QualityFinding[] {
  const findings: QualityFinding[] = [];
  if (effectiveP95(measurement) > measurement.p95BudgetMs) {
    const over = Math.round((effectiveP95(measurement) - measurement.p95BudgetMs) * 10) / 10;
    findings.push(
      measurementFinding({
        checkId: 'api-latency',
        ruleId: 'QUALITY_API_P95_OVER_BUDGET',
        message: `${measurement.endpointId} ${measurement.method} ${measurement.path}: p95 estimate ${measurement.p95}ms (p90 ${measurement.p90}ms, p97.5 ${measurement.p97_5}ms) exceeds budget ${measurement.p95BudgetMs}ms by ${over}ms conservatively (samples ${measurement.samples})`
      })
    );
  }
  if (measurement.p99 > measurement.p99BudgetMs) {
    findings.push(
      measurementFinding({
        checkId: 'api-latency',
        ruleId: 'QUALITY_API_P99_OVER_BUDGET',
        message: `${measurement.endpointId} ${measurement.method} ${measurement.path}: p99 ${measurement.p99}ms exceeds budget ${measurement.p99BudgetMs}ms by ${Math.round((measurement.p99 - measurement.p99BudgetMs) * 10) / 10}ms (samples ${measurement.samples})`
      })
    );
  }
  return findings;
}

function summaryOf(
  measurements: readonly ApiLatencyMeasurement[],
  retry: MeasurementSummary['retry'],
  envHash: string
): MeasurementSummary {
  return {
    kind: 'api-latency',
    toolVersion: `autocannon@${AUTOCANNON_VERSION}`,
    environmentHash: envHash,
    endpoints: measurements,
    retry,
    lighthouse: null,
    contract: null
  };
}

type CollectResult =
  | {
      readonly ok: true;
      readonly measurements: ApiLatencyMeasurement[];
      readonly findings: QualityFinding[];
      readonly retry: MeasurementSummary['retry'];
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly measurements: ApiLatencyMeasurement[];
      readonly retry: MeasurementSummary['retry'];
    };

async function collect(
  options: ApiLatencyCheckOptions,
  runner: LatencyRunner,
  envHash: string
): Promise<CollectResult> {
  const measurements: ApiLatencyMeasurement[] = [];
  const findings: QualityFinding[] = [];
  let retry: MeasurementSummary['retry'] = null;
  for (const endpoint of options.config.apiLatency.endpoints) {
    const outcome = await runEndpoint({
      endpoint,
      requests: options.config.apiLatency.requests,
      connections: options.config.apiLatency.connections,
      runner,
      envHash
    });
    if (!outcome.ok) {
      if (outcome.measurement !== null) measurements.push(outcome.measurement);
      if (outcome.retry !== null) retry = outcome.retry;
      return { ok: false, code: outcome.code, message: outcome.message, measurements, retry };
    }
    measurements.push(outcome.measurement);
    findings.push(...breachesFor(outcome.measurement));
    if (outcome.retry !== null) retry = outcome.retry;
  }
  return { ok: true, measurements, findings, retry };
}

function notRun(input: {
  readonly options: ApiLatencyCheckOptions;
  readonly context: ReturnType<typeof ledgerContext>;
  readonly base: QualityCheckReport;
  readonly code: string;
  readonly message: string;
  readonly measurements: readonly ApiLatencyMeasurement[];
  readonly retry: MeasurementSummary['retry'];
  readonly envHash: string;
}): QualityCheckReport {
  return finishMeasurementReport({
    options: input.options,
    context: input.context,
    report: {
      ...input.base,
      reasonCode: input.code,
      warnings: [input.message],
      measurements: summaryOf(input.measurements, input.retry, input.envHash)
    }
  });
}

function scoredReport(input: {
  readonly options: ApiLatencyCheckOptions;
  readonly context: ReturnType<typeof ledgerContext>;
  readonly base: QualityCheckReport;
  readonly outcome: Extract<CollectResult, { ok: true }>;
  readonly envHash: string;
}): QualityCheckReport {
  const dimensions = dimensionsFor(input.outcome.measurements);
  return finishMeasurementReport({
    options: input.options,
    context: input.context,
    report: {
      ...input.base,
      status: input.outcome.findings.length === 0 ? 'pass' : 'fail',
      findings: input.outcome.findings,
      scorecard: {
        total: Math.round(
          dimensions.reduce((sum, dimension) => sum + dimension.score * dimension.weight, 0)
        ),
        dimensions
      },
      measurements: summaryOf(input.outcome.measurements, input.outcome.retry, input.envHash)
    }
  });
}

/** Run the API-latency check. A refusal is a not-run report, never a pass. */
export async function runApiLatencyCheck(
  options: ApiLatencyCheckOptions
): Promise<QualityCheckReport> {
  const startedAt = (options.now ?? new Date()).toISOString();
  const context = ledgerContext(options.projectRoot, options.config);
  const envHash = environmentHash('autocannon');
  const base = baseMeasurementReport({
    options,
    kind: 'api-latency',
    controlLoop: API_LATENCY_CONTROL_LOOP,
    startedAt
  });
  if (options.config.apiLatency.endpoints.length === 0) {
    return notRun({
      options,
      context,
      base,
      code: 'QUALITY_API_LATENCY_NO_ENDPOINTS',
      message: 'config.apiLatency.endpoints is empty; the check has no endpoint to measure',
      measurements: [],
      retry: null,
      envHash
    });
  }
  const outcome = await collect(options, options.runner ?? defaultRunner, envHash);
  if (!outcome.ok) {
    return notRun({
      options,
      context,
      base,
      code: outcome.code,
      message: outcome.message,
      measurements: outcome.measurements,
      retry: outcome.retry,
      envHash
    });
  }
  return scoredReport({ options, context, base, outcome, envHash });
}
