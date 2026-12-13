/**
 * Collection for the side-effect check. Preflight refuses an empty probe list.
 * Every probe is checked for a write verb or a shell binary BEFORE its runner is
 * called; a refused probe is a visible failure, not a silent skip. A probe that
 * cannot be measured is not-run and contributes a warning.
 */

import { expectedOf, judgeCommand, judgeHttp } from './quality-side-effects-judge.js';
import { refusalOf, runCommandProbe, runHttpProbe } from './quality-side-effects-probe.js';
import { boundOutput } from './quality-side-effects-redact.js';
import { measurementFinding } from './quality-measurement-plain-language.js';
import type { MeasurementCheckOptions } from './quality-measurement-report.js';
import type { MeasurementSummary } from './quality-measurement-types.js';
import type { ToolProcessRunner } from './quality-tool-types.js';
import type {
  SideEffectFetcher,
  SideEffectProbe,
  SideEffectProbeMeasurement,
  SideEffectsMeasurements
} from './quality-side-effects-types.js';
import type { QualityFinding } from './quality-types.js';

export type SideEffectsCheckOptions = MeasurementCheckOptions & {
  readonly runner?: ToolProcessRunner;
  readonly fetcher?: SideEffectFetcher;
};

export type SideEffectsFailure = { readonly code: string; readonly message: string };

export type SideEffectsCollected = {
  probes: SideEffectProbeMeasurement[];
  findings: QualityFinding[];
  warnings: string[];
};

export const SIDE_EFFECTS_TOOL_VERSION = 'side-effects@1';

export function preflight(options: SideEffectsCheckOptions): SideEffectsFailure | null {
  if (options.config.sideEffects.probes.length === 0) {
    return {
      code: 'QUALITY_SIDE_EFFECT_NO_PROBES',
      message: 'config.sideEffects has no probe to run'
    };
  }
  return null;
}

/** A refused probe: read-only violated, so the check fails and nothing spawns. */
function refused(
  probe: SideEffectProbe,
  refusal: string
): { measurement: SideEffectProbeMeasurement; finding: QualityFinding } {
  return {
    measurement: {
      name: probe.name,
      kind: probe.kind,
      status: 'fail',
      reasonCode: 'QUALITY_SIDE_EFFECT_WRITE_REFUSED',
      message: refusal,
      expected: boundOutput(expectedOf(probe)),
      observed: null
    },
    finding: measurementFinding({
      checkId: 'side-effects',
      ruleId: 'QUALITY_SIDE_EFFECT_WRITE_REFUSED',
      message: refusal
    })
  };
}

type Collected = {
  measurement: SideEffectProbeMeasurement;
  finding: QualityFinding | null;
};

async function collectProbe(
  input: SideEffectsCheckOptions,
  probe: SideEffectProbe
): Promise<Collected> {
  const refusal = refusalOf(probe);
  if (refusal !== null) {
    const rejected = refused(probe, refusal);
    return { measurement: rejected.measurement, finding: rejected.finding };
  }
  if (probe.kind === 'http') {
    const observation = await runHttpProbe({
      probe,
      ...(input.fetcher === undefined ? {} : { fetcher: input.fetcher })
    });
    return judgeHttp(probe, observation);
  }
  const observation = await runCommandProbe({
    probe,
    projectRoot: input.projectRoot,
    ...(input.runner === undefined ? {} : { runner: input.runner })
  });
  return judgeCommand(probe, observation);
}

/** Run every probe in order; each result is kept, a failure never aborts the rest. */
export async function collectProbes(input: SideEffectsCheckOptions): Promise<SideEffectsCollected> {
  const collected: SideEffectsCollected = { probes: [], findings: [], warnings: [] };
  for (const probe of input.config.sideEffects.probes) {
    const result = await collectProbe(input, probe);
    collected.probes.push(result.measurement);
    if (result.finding !== null) collected.findings.push(result.finding);
    if (result.measurement.status === 'not-run') {
      collected.warnings.push(result.measurement.message);
    }
  }
  return collected;
}

export function summaryOf(collected: SideEffectsCollected, envHash: string): MeasurementSummary {
  const sideEffects: SideEffectsMeasurements = { probes: collected.probes };
  return {
    kind: 'side-effects',
    toolVersion: SIDE_EFFECTS_TOOL_VERSION,
    environmentHash: envHash,
    endpoints: [],
    retry: null,
    lighthouse: null,
    contract: null,
    sideEffects
  };
}
