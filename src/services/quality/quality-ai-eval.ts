/**
 * The AI capability evaluation check: sample a target several times, score
 * every sample against the rubric, and report the distribution and reasons.
 * A live run needs both consents; replay re-scores the stored samples with no
 * new request. A pass rate below the threshold fails; a not-run can never pass.
 */

import { AI_EVAL_CONTROL_LOOP } from './quality-measurement-plain-language.js';
import {
  baseMeasurementReport,
  environmentHash,
  finishMeasurementReport,
  ledgerContext
} from './quality-measurement-report.js';
import {
  AI_EVAL_TOOL_VERSION,
  collectLive,
  collectReplay,
  preflight,
  summaryOf,
  type AiEvalCheckOptions,
  type AiEvalCollected,
  type AiEvalFailure
} from './quality-ai-eval-collect.js';
import { dimensionsOf, scorecardOf } from './quality-ai-eval-judge.js';
import type { QualityCheckReport } from './quality-types.js';

export type { AiEvalCheckOptions } from './quality-ai-eval-collect.js';

type ReportInput = {
  readonly options: AiEvalCheckOptions;
  readonly context: ReturnType<typeof ledgerContext>;
  readonly base: QualityCheckReport;
  readonly collected: AiEvalCollected;
  readonly envHash: string;
};

function withMeasurements(input: ReportInput): QualityCheckReport {
  return { ...input.base, measurements: summaryOf(input.collected, input.envHash) };
}

function notRun(input: ReportInput, failure: AiEvalFailure): QualityCheckReport {
  return finishMeasurementReport({
    options: input.options,
    context: input.context,
    report: {
      ...withMeasurements(input),
      reasonCode: failure.code,
      warnings: [failure.message, ...input.collected.warnings]
    }
  });
}

function verdict(input: ReportInput): QualityCheckReport {
  const status = input.collected.findings.length === 0 ? 'pass' : 'fail';
  return finishMeasurementReport({
    options: input.options,
    context: input.context,
    report: {
      ...withMeasurements(input),
      status,
      findings: input.collected.findings,
      warnings: input.collected.warnings,
      scorecard: scorecardOf(dimensionsOf(input.collected.targets))
    }
  });
}

export async function runAiEvalCheck(options: AiEvalCheckOptions): Promise<QualityCheckReport> {
  const startedAt = (options.now ?? new Date()).toISOString();
  const context = ledgerContext(options.projectRoot, options.config);
  const envHash = environmentHash(AI_EVAL_TOOL_VERSION);
  const base = baseMeasurementReport({
    options,
    kind: 'ai-eval',
    controlLoop: AI_EVAL_CONTROL_LOOP,
    startedAt
  });
  const collected: AiEvalCollected = {
    targets: [],
    findings: [],
    warnings: [],
    allowLive: options.config.aiEval.allowLive && options.allowLive === true,
    replay: options.replay === true,
    recordPath: null
  };
  const failure =
    preflight(options) ??
    (options.replay === true
      ? await collectReplay({ options, collected })
      : await collectLive({ options, collected }));
  return failure === null
    ? verdict({ options, context, base, collected, envHash })
    : notRun({ options, context, base, collected, envHash }, failure);
}
