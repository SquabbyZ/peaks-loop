/**
 * The intent-driven E2E check: named suites run through the pinned e2e runner.
 * Replay is the default and makes no model call; a live run needs both consents.
 * A deterministic failure fails the check; a live or healed step is a warning
 * and marks its suite supplemental. A not-run can never pass, and an AI-only
 * result is not-run rather than a clean gate.
 */

import { E2E_CONTROL_LOOP } from './quality-measurement-plain-language.js';
import {
  baseMeasurementReport,
  environmentHash,
  finishMeasurementReport,
  ledgerContext
} from './quality-measurement-report.js';
import {
  collectSuites,
  preflight,
  summaryOf,
  E2E_TOOL_VERSION,
  type E2eCheckOptions,
  type E2eCollected,
  type E2eFailure
} from './quality-e2e-collect.js';
import { defaultE2eSuiteRunner } from './quality-e2e-run.js';
import { dimensionsOf, scorecardOf } from './quality-e2e-judge.js';
import { resolveToolBin } from './quality-tool-run.js';
import type { E2eToolState } from './quality-e2e-types.js';
import type { QualityCheckReport } from './quality-types.js';

export type { E2eCheckOptions } from './quality-e2e-collect.js';

const NO_DETERMINISTIC =
  'no deterministic test passed; a live or healed result is supplemental and cannot be the sole gate';

function defaultToolState(): E2eToolState {
  return resolveToolBin('e2e');
}

type ReportInput = {
  readonly options: E2eCheckOptions;
  readonly context: ReturnType<typeof ledgerContext>;
  readonly base: QualityCheckReport;
  readonly collected: E2eCollected;
  readonly envHash: string;
};

function withMeasurements(input: ReportInput): QualityCheckReport {
  return { ...input.base, measurements: summaryOf(input.collected, input.envHash) };
}

function notRun(input: ReportInput, code: string, warnings: readonly string[]): QualityCheckReport {
  return finishMeasurementReport({
    options: input.options,
    context: input.context,
    report: { ...withMeasurements(input), reasonCode: code, warnings: [...warnings] }
  });
}

function passOrFail(input: ReportInput, status: 'pass' | 'fail'): QualityCheckReport {
  return finishMeasurementReport({
    options: input.options,
    context: input.context,
    report: {
      ...withMeasurements(input),
      status,
      findings: status === 'fail' ? input.collected.findings : [],
      warnings: input.collected.warnings,
      scorecard: scorecardOf(dimensionsOf(input.collected.suites))
    }
  });
}

function reportFor(input: ReportInput & { failure: E2eFailure | null }): QualityCheckReport {
  if (input.failure !== null) {
    return notRun(input, input.failure.code, [input.failure.message, ...input.collected.warnings]);
  }
  if (input.collected.findings.length > 0) return passOrFail(input, 'fail');
  if (input.collected.suites.some((suite) => suite.deterministicPassed > 0)) {
    return passOrFail(input, 'pass');
  }
  return notRun(input, 'QUALITY_E2E_NO_DETERMINISTIC_EVIDENCE', [
    ...input.collected.warnings,
    NO_DETERMINISTIC
  ]);
}

export async function runE2eCheck(options: E2eCheckOptions): Promise<QualityCheckReport> {
  const startedAt = (options.now ?? new Date()).toISOString();
  const context = ledgerContext(options.projectRoot, options.config);
  const envHash = environmentHash(E2E_TOOL_VERSION);
  const base = baseMeasurementReport({
    options,
    kind: 'e2e',
    controlLoop: E2E_CONTROL_LOOP,
    startedAt
  });
  const collected: E2eCollected = {
    suites: [],
    findings: [],
    warnings: [],
    allowLiveAi: options.config.e2e.allowLiveAi && options.allowLiveAi === true
  };
  const tool = (options.tool ?? defaultToolState)();
  const runner = options.runner ?? defaultE2eSuiteRunner;
  const failure =
    preflight(options, tool) ?? (await collectSuites({ options, tool, runner, collected }));
  return reportFor({ options, context, base, collected, failure, envHash });
}
