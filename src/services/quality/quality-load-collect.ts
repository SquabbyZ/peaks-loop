/**
 * Collection for the load check: run each autocannon endpoint stage and each
 * artillery scenario, enforce path containment and the dry run, and record the
 * one retry. The judgment lives in quality-load-judge.ts.
 */

import { resolve } from 'node:path';

import { AUTOCANNON_VERSION, type LatencyRunner } from './quality-api-latency-measure.js';
import { runLoadEndpoint } from './quality-load-autocannon.js';
import {
  ARTILLERY_VERSION,
  ArtilleryUnavailableError,
  type ScenarioDryRunner,
  type ScenarioRun,
  type ScenarioRunner
} from './quality-load-artillery.js';
import { endpointFindings, scenarioFindings } from './quality-load-judge.js';
import type {
  LoadEndpointMeasurement,
  LoadScenario,
  LoadScenarioMeasurement,
  QualityLoadConfig
} from './quality-load-types.js';
import type { MeasurementSummary } from './quality-measurement-types.js';
import type { MeasurementCheckOptions } from './quality-measurement-report.js';
import { QualityInputError, type QualityFinding } from './quality-types.js';
import { isInsidePath } from '../../shared/path-utils.js';

export type LoadCheckOptions = MeasurementCheckOptions & {
  readonly runner?: LatencyRunner;
  readonly scenarioRunner?: ScenarioRunner;
  readonly dryRunner?: ScenarioDryRunner;
};

export type LoadFailure = { readonly code: string; readonly message: string };

export type LoadCollected = {
  endpoints: LoadEndpointMeasurement[];
  scenarios: LoadScenarioMeasurement[];
  findings: QualityFinding[];
  retry: MeasurementSummary['retry'];
};

export const TOOL_VERSION = `autocannon@${AUTOCANNON_VERSION} artillery@${ARTILLERY_VERSION}`;

function scenarioUrl(file: string, projectRoot: string): string {
  const absolute = resolve(projectRoot, file);
  if (!isInsidePath(absolute, resolve(projectRoot))) {
    throw new QualityInputError(
      'QUALITY_LOAD_SCENARIO_PATH_UNSAFE',
      `${file} must stay inside the project`
    );
  }
  return absolute;
}

function runToMeasurement(
  scenario: LoadScenario,
  run: ScenarioRun,
  attempt: number
): LoadScenarioMeasurement {
  return {
    scenarioId: scenario.id,
    target: scenario.target,
    samples: run.samples,
    p50: run.p50,
    p95: run.p95,
    p99: run.p99,
    rps: run.rps,
    errorRate: run.errorRate,
    p95BudgetMs: scenario.p95BudgetMs,
    p99BudgetMs: scenario.p99BudgetMs,
    minRps: scenario.minRps,
    maxErrorRate: scenario.maxErrorRate,
    attempt
  };
}

async function measureScenario(input: {
  readonly scenario: LoadScenario;
  readonly projectRoot: string;
  readonly runner: ScenarioRunner;
}): Promise<{ readonly run: ScenarioRun; readonly retry: LoadCollected['retry'] }> {
  const file = scenarioUrl(input.scenario.file, input.projectRoot);
  const first = await input.runner({ file, baseUrlEnv: input.scenario.baseUrlEnv });
  if (first.errorRate <= input.scenario.maxErrorRate) return { run: first, retry: null };
  const second = await input.runner({ file, baseUrlEnv: input.scenario.baseUrlEnv });
  return {
    run: second,
    retry: { firstErrorRate: first.errorRate, secondErrorRate: second.errorRate }
  };
}

export async function collectEndpoints(
  config: QualityLoadConfig,
  runner: LatencyRunner,
  collected: LoadCollected
): Promise<LoadFailure | null> {
  for (const endpoint of config.endpoints) {
    const run = await runLoadEndpoint({ endpoint, runner });
    if (run.measurement !== null) collected.endpoints.push(run.measurement);
    if (run.retry !== null) collected.retry = run.retry;
    if (!run.ok) return { code: run.code, message: run.message };
    collected.findings.push(...endpointFindings(run.measurement));
  }
  return null;
}

async function measureOneScenario(input: {
  readonly scenario: LoadScenario;
  readonly options: LoadCheckOptions;
  readonly dryRunner: ScenarioDryRunner;
  readonly runner: ScenarioRunner;
  readonly collected: LoadCollected;
}): Promise<LoadFailure | null> {
  let file: string;
  try {
    file = scenarioUrl(input.scenario.file, input.options.projectRoot);
  } catch (error) {
    if (!(error instanceof QualityInputError)) throw error;
    return { code: error.code, message: error.message };
  }
  if (!input.dryRunner(file)) {
    return {
      code: 'QUALITY_LOAD_SCENARIO_INVALID',
      message: `${input.scenario.id}: the artillery scenario failed its dry run`
    };
  }
  let measured: Awaited<ReturnType<typeof measureScenario>>;
  try {
    measured = await measureScenario({
      scenario: input.scenario,
      projectRoot: input.options.projectRoot,
      runner: input.runner
    });
  } catch (error) {
    if (error instanceof ArtilleryUnavailableError) {
      return {
        code: 'QUALITY_LOAD_ARTILLERY_MISSING',
        message: `${input.scenario.id}: ${error.message}`
      };
    }
    return {
      code: 'QUALITY_LOAD_SCENARIO_RUN_FAILED',
      message: `${input.scenario.id}: ${error instanceof Error ? error.message : String(error)}`
    };
  }
  return acceptScenarioMeasurement({
    scenario: input.scenario,
    measured,
    collected: input.collected
  });
}

function acceptScenarioMeasurement(input: {
  readonly scenario: LoadScenario;
  readonly measured: { readonly run: ScenarioRun; readonly retry: LoadCollected['retry'] };
  readonly collected: LoadCollected;
}): LoadFailure | null {
  const measurement = runToMeasurement(
    input.scenario,
    input.measured.run,
    input.measured.retry === null ? 1 : 2
  );
  input.collected.scenarios.push(measurement);
  if (input.measured.retry !== null) input.collected.retry = input.measured.retry;
  if (measurement.errorRate > input.scenario.maxErrorRate) {
    return {
      code: 'QUALITY_LOAD_UNSTABLE',
      message: `${input.scenario.id}: error rate unstable after one retry`
    };
  }
  if (measurement.samples < input.scenario.minSamples) {
    return {
      code: 'QUALITY_LOAD_SAMPLES',
      message: `${input.scenario.id}: ${measurement.samples} sample(s) measured; minimum is ${input.scenario.minSamples}`
    };
  }
  input.collected.findings.push(...scenarioFindings(measurement));
  return null;
}

export async function collectScenarios(input: {
  readonly options: LoadCheckOptions;
  readonly dryRunner: ScenarioDryRunner;
  readonly runner: ScenarioRunner;
  readonly collected: LoadCollected;
}): Promise<LoadFailure | null> {
  for (const scenario of input.options.config.load.scenarios) {
    const failure = await measureOneScenario({ ...input, scenario });
    if (failure !== null) return failure;
  }
  return null;
}

export function preflight(load: QualityLoadConfig): LoadFailure | null {
  if (load.endpoints.length === 0 && load.scenarios.length === 0) {
    return {
      code: 'QUALITY_LOAD_NO_TARGETS',
      message: 'config.load has no endpoint and no scenario to measure'
    };
  }
  if (load.distributed) {
    return {
      code: 'QUALITY_LOAD_DISTRIBUTED_UNAVAILABLE',
      message: 'distributed artillery is documented but is not executed locally'
    };
  }
  return null;
}

export function summaryOf(collected: LoadCollected, envHash: string): MeasurementSummary {
  return {
    kind: 'load',
    toolVersion: TOOL_VERSION,
    environmentHash: envHash,
    endpoints: [],
    retry: collected.retry,
    lighthouse: null,
    contract: null,
    load: {
      endpoints: collected.endpoints,
      scenarios: collected.scenarios,
      distributed: false
    }
  };
}
