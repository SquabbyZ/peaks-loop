/**
 * The DB / message side-effect check: run every declared read-only probe and
 * report pass, fail or not-run with the observed and expected values. A write
 * verb or a shell binary is refused before any spawn. Any fail fails the check;
 * any not-run makes it not-run, so a probe the check could not measure can never
 * pass the gate.
 */

import { SIDE_EFFECTS_CONTROL_LOOP } from './quality-measurement-plain-language.js';
import {
  baseMeasurementReport,
  environmentHash,
  finishMeasurementReport,
  ledgerContext
} from './quality-measurement-report.js';
import {
  SIDE_EFFECTS_TOOL_VERSION,
  collectProbes,
  preflight,
  summaryOf,
  type SideEffectsCheckOptions,
  type SideEffectsCollected,
  type SideEffectsFailure
} from './quality-side-effects-collect.js';
import { dimensionsOf, scorecardOf, statusOf } from './quality-side-effects-score.js';
import type { QualityCheckReport } from './quality-types.js';

type ReportInput = {
  readonly options: SideEffectsCheckOptions;
  readonly context: ReturnType<typeof ledgerContext>;
  readonly base: QualityCheckReport;
  readonly collected: SideEffectsCollected;
  readonly envHash: string;
};

function verdict(input: ReportInput, failure: SideEffectsFailure | null): QualityCheckReport {
  const measurements = summaryOf(input.collected, input.envHash);
  const measured = { ...input.base, measurements };
  if (failure !== null) {
    return finishMeasurementReport({
      options: input.options,
      context: input.context,
      report: {
        ...measured,
        reasonCode: failure.code,
        warnings: [failure.message, ...input.collected.warnings]
      }
    });
  }
  const status = statusOf(input.collected.probes);
  const notRunProbe = input.collected.probes.find((probe) => probe.status === 'not-run');
  return finishMeasurementReport({
    options: input.options,
    context: input.context,
    report: {
      ...measured,
      status,
      findings: status === 'fail' ? input.collected.findings : [],
      warnings: input.collected.warnings,
      ...(status === 'not-run'
        ? { reasonCode: notRunProbe?.reasonCode ?? 'QUALITY_SIDE_EFFECT_NOT_RUN' }
        : {}),
      scorecard: scorecardOf(dimensionsOf(input.collected.probes))
    }
  });
}

export async function runSideEffectsCheck(
  options: SideEffectsCheckOptions
): Promise<QualityCheckReport> {
  const startedAt = (options.now ?? new Date()).toISOString();
  const context = ledgerContext(options.projectRoot, options.config);
  const envHash = environmentHash(SIDE_EFFECTS_TOOL_VERSION);
  const base = baseMeasurementReport({
    options,
    kind: 'side-effects',
    controlLoop: SIDE_EFFECTS_CONTROL_LOOP,
    startedAt
  });
  const failure = preflight(options);
  const collected =
    failure === null ? await collectProbes(options) : { probes: [], findings: [], warnings: [] };
  return verdict({ options, context, base, collected, envHash }, failure);
}
