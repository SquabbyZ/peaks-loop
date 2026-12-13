/**
 * Concurrency/load check: autocannon endpoint stages plus artillery scenarios,
 * judged against per-endpoint and per-scenario budgets. Over budget fails,
 * below the sample minimum is not-run, an unstable error rate is retried once
 * and then not-run, and a distributed run is documented but not executed
 * locally.
 */

import { LOAD_CONTROL_LOOP } from './quality-measurement-plain-language.js';
import {
  baseMeasurementReport,
  environmentHash,
  finishMeasurementReport,
  ledgerContext
} from './quality-measurement-report.js';
import { defaultRunner } from './quality-api-latency-measure.js';
import {
  collectEndpoints,
  collectScenarios,
  preflight,
  summaryOf,
  TOOL_VERSION,
  type LoadCheckOptions,
  type LoadCollected,
  type LoadFailure
} from './quality-load-collect.js';
import { dimensionsOf } from './quality-load-judge.js';
import { defaultScenarioDryRunner, defaultScenarioRunner } from './quality-load-artillery.js';
import type { QualityCheckReport } from './quality-types.js';

export type { LoadCheckOptions } from './quality-load-collect.js';

function reportFor(input: {
  readonly options: LoadCheckOptions;
  readonly context: ReturnType<typeof ledgerContext>;
  readonly base: QualityCheckReport;
  readonly collected: LoadCollected;
  readonly failure: LoadFailure | null;
  readonly envHash: string;
}): QualityCheckReport {
  const measurements = summaryOf(input.collected, input.envHash);
  if (input.failure !== null) {
    return finishMeasurementReport({
      options: input.options,
      context: input.context,
      report: {
        ...input.base,
        reasonCode: input.failure.code,
        warnings: [input.failure.message],
        measurements
      }
    });
  }
  const dimensions = dimensionsOf(input.collected);
  return finishMeasurementReport({
    options: input.options,
    context: input.context,
    report: {
      ...input.base,
      status: input.collected.findings.length === 0 ? 'pass' : 'fail',
      findings: input.collected.findings,
      scorecard: {
        total: Math.round(dimensions.reduce((sum, entry) => sum + entry.score * entry.weight, 0)),
        dimensions
      },
      measurements
    }
  });
}

export async function runLoadCheck(options: LoadCheckOptions): Promise<QualityCheckReport> {
  const startedAt = (options.now ?? new Date()).toISOString();
  const context = ledgerContext(options.projectRoot, options.config);
  const envHash = environmentHash(TOOL_VERSION);
  const base = baseMeasurementReport({
    options,
    kind: 'load',
    controlLoop: LOAD_CONTROL_LOOP,
    startedAt
  });
  const collected: LoadCollected = { endpoints: [], scenarios: [], findings: [], retry: null };
  const failure =
    preflight(options.config.load) ??
    (await collectEndpoints(options.config.load, options.runner ?? defaultRunner, collected)) ??
    (await collectScenarios({
      options,
      dryRunner: options.dryRunner ?? defaultScenarioDryRunner,
      runner: options.scenarioRunner ?? defaultScenarioRunner,
      collected
    }));
  return reportFor({ options, context, base, collected, failure, envHash });
}
