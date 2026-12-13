/**
 * Collection for the E2E check. Preflight refuses an empty suite list, a
 * configured-but-unset base-URL env var, a path escape (lexical AND realpath), a
 * live suite without both consents, or a missing runner before any spawn. Each
 * suite then runs through the injected seam; only a parsed report is judged.
 *
 * Replay must be model-free: a replay suite whose report shows ANY model call or
 * live/healed step is not-run, never a silent pass. A run that did not finish as
 * `passed`, an unreadable report and an all-skipped suite are each not-run.
 */

import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

import { isInsidePath, stablePath } from '../../shared/path-utils.js';
import { E2E_VERSION, redactSnippet } from './quality-e2e-run.js';
import { parseE2eReport, type ParsedE2eReport } from './quality-e2e-report.js';
import { failureFindings, supplementalWarning } from './quality-e2e-judge.js';
import type {
  E2eSuiteMeasurement,
  E2eSuiteRunner,
  E2eToolState,
  QualityE2eConfig,
  QualityE2eSuite
} from './quality-e2e-types.js';
import type { MeasurementSummary } from './quality-measurement-types.js';
import type { MeasurementCheckOptions } from './quality-measurement-report.js';
import type { QualityFinding } from './quality-types.js';

export type E2eCheckOptions = MeasurementCheckOptions & {
  readonly allowLiveAi?: boolean;
  readonly runner?: E2eSuiteRunner;
  readonly tool?: () => E2eToolState;
};

export type E2eFailure = { readonly code: string; readonly message: string };

export type E2eCollected = {
  suites: E2eSuiteMeasurement[];
  findings: QualityFinding[];
  warnings: string[];
  allowLiveAi: boolean;
};

export const E2E_TOOL_VERSION = `e2e@${E2E_VERSION}`;

type CollectInput = {
  readonly options: E2eCheckOptions;
  readonly tool: E2eToolState;
  readonly runner: E2eSuiteRunner;
  readonly collected: E2eCollected;
};

/** Resolve a symlink target; a missing path stays itself so the lexical check still runs. */
function realPathOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function containment(projectRoot: string, suite: QualityE2eSuite): E2eFailure | null {
  const root = resolve(projectRoot);
  const absolute = resolve(root, suite.file);
  const insideLexically = isInsidePath(absolute, root);
  // `stablePath` realpaths an existing file (so a symlink escape is still caught)
  // and, for a file that does not exist, realpaths its deepest existing ancestor
  // and appends the rest. Comparing a lexical path with a realpath root instead
  // would let an aliased root manufacture an escape — macOS `/var` is a symlink
  // to `/private/var`, so a suite file the injected runner never created on disk
  // would look outside its own project.
  const insideReally = isInsidePath(stablePath(absolute), stablePath(root));
  if (insideLexically && insideReally) return null;
  return {
    code: 'QUALITY_E2E_PATH_UNSAFE',
    message: `${suite.name}: ${suite.file} must stay inside the project`
  };
}

/** The base-URL env var the config names must actually be set before a suite runs. */
function baseUrlFailure(e2e: QualityE2eConfig): E2eFailure | null {
  const name = e2e.baseUrlEnv;
  if (name === null) return null;
  const value = process.env[name];
  if (value !== undefined && value.trim().length > 0) return null;
  return {
    code: 'QUALITY_E2E_BASE_URL_MISSING',
    message: `${name} is configured as e2e.baseUrlEnv but is not set; set it, or remove baseUrlEnv`
  };
}

export function preflight(options: E2eCheckOptions, tool: E2eToolState): E2eFailure | null {
  const e2e = options.config.e2e;
  if (e2e.suites.length === 0) {
    return { code: 'QUALITY_E2E_NO_SUITES', message: 'config.e2e has no suite to run' };
  }
  const baseUrl = baseUrlFailure(e2e);
  if (baseUrl !== null) return baseUrl;
  for (const suite of e2e.suites) {
    const unsafe = containment(options.projectRoot, suite);
    if (unsafe !== null) return unsafe;
  }
  const wantsLive = e2e.suites.some((suite) => suite.mode === 'live');
  if (wantsLive && !(e2e.allowLiveAi && options.allowLiveAi === true)) {
    return {
      code: 'QUALITY_E2E_LIVE_NOT_ALLOWED',
      message:
        'a live suite needs allowLiveAi in the config and the live opt-in on the check; it is not run silently as replay'
    };
  }
  if (!tool.ok) {
    return {
      code: 'QUALITY_E2E_TOOL_MISSING',
      message: `the e2e runner is unavailable: ${tool.reason}`
    };
  }
  return null;
}

function measurementOf(suite: QualityE2eSuite, parsed: ParsedE2eReport): E2eSuiteMeasurement {
  const selectedResults = parsed.results.filter((result) => result.selected);
  const healedSteps = selectedResults.flatMap((result) => result.healedSteps);
  const modelCalls = selectedResults.reduce((sum, result) => sum + result.modelCalls, 0);
  return {
    name: suite.name,
    file: suite.file,
    mode: suite.mode,
    selected: parsed.summary.selected > 0 ? parsed.summary.selected : selectedResults.length,
    passed: parsed.summary.passed,
    failed: parsed.summary.failed,
    skipped: parsed.summary.skipped,
    deterministicPassed: selectedResults.filter((result) => result.deterministic).length,
    healedSteps,
    modelCalls,
    supplemental: suite.mode === 'live' || healedSteps.length > 0 || modelCalls > 0,
    runStatus: parsed.runStatus
  };
}

function spawnFailure(suite: QualityE2eSuite, error: unknown): E2eFailure {
  const detail = error instanceof Error ? error.message : String(error);
  return { code: 'QUALITY_E2E_RUN_FAILED', message: `${suite.name}: ${redactSnippet(detail)}` };
}

function noReportFailure(
  suite: QualityE2eSuite,
  run: Awaited<ReturnType<E2eSuiteRunner>>
): E2eFailure | null {
  if (run.reportFound) return null;
  const detail = run.error === null ? 'no detail' : redactSnippet(run.error);
  return {
    code: 'QUALITY_E2E_RUN_FAILED',
    message: `${suite.name}: the runner wrote no report (${detail})`
  };
}

function unparseableFailure(suite: QualityE2eSuite): E2eFailure {
  return {
    code: 'QUALITY_E2E_RESULT_UNPARSEABLE',
    message: `${suite.name}: the runner report could not be read`
  };
}

function replayModelFailure(
  suite: QualityE2eSuite,
  measurement: E2eSuiteMeasurement,
  usageModelTokens: number
): E2eFailure {
  const detail =
    measurement.healedSteps.length > 0
      ? `${measurement.healedSteps.length} live/healed step(s)`
      : measurement.modelCalls > 0
        ? `${measurement.modelCalls} model call(s)`
        : `${usageModelTokens} usage token(s)`;
  return {
    code: 'QUALITY_E2E_REPLAY_MODEL_CALL',
    message: `${suite.name}: replay must be model-free, but the report shows ${detail}; refusing a silent live run`
  };
}

function skippedFailure(suite: QualityE2eSuite): E2eFailure {
  return {
    code: 'QUALITY_E2E_SUITE_SKIPPED',
    message: `${suite.name}: every selected test was skipped; a configured suite must execute`
  };
}

function endedFailure(
  suite: QualityE2eSuite,
  parsed: ParsedE2eReport,
  findings: readonly QualityFinding[]
): E2eFailure | null {
  if (findings.length > 0) return null;
  if (parsed.summary.failed !== 0) return null;
  if (parsed.runStatus === 'passed') return null;
  return {
    code: 'QUALITY_E2E_RUN_FAILED',
    message: `${suite.name}: the run ended ${parsed.runStatus} without a test failure`
  };
}

/** The failure a suite earns after its measurement is accepted, or null. */
function acceptedFailure(input: {
  readonly suite: QualityE2eSuite;
  readonly parsed: ParsedE2eReport;
  readonly measurement: E2eSuiteMeasurement;
  readonly findings: readonly QualityFinding[];
}): E2eFailure | null {
  const { suite, parsed, measurement, findings } = input;
  if (findings.length > 0) return null;
  if (suite.mode === 'replay' && (measurement.supplemental || parsed.usageModelTokens > 0)) {
    return replayModelFailure(suite, measurement, parsed.usageModelTokens);
  }
  if (
    parsed.runStatus === 'passed' &&
    parsed.summary.executed === 0 &&
    parsed.summary.skipped > 0
  ) {
    return skippedFailure(suite);
  }
  return endedFailure(suite, parsed, findings);
}

async function runSuite(
  input: CollectInput & { suite: QualityE2eSuite }
): Promise<E2eFailure | null> {
  const { options, tool, runner, collected, suite } = input;
  const file = realPathOrSelf(resolve(options.projectRoot, suite.file));
  let run: Awaited<ReturnType<E2eSuiteRunner>>;
  try {
    run = await runner({
      projectRoot: options.projectRoot,
      binPath: tool.ok ? tool.path : '',
      file,
      mode: suite.mode,
      timeoutMs: suite.timeoutMs
    });
  } catch (error) {
    return spawnFailure(suite, error);
  }
  const noReport = noReportFailure(suite, run);
  if (noReport !== null) return noReport;
  const parsed = parseE2eReport(run.report);
  if (parsed === null) return unparseableFailure(suite);
  const measurement = measurementOf(suite, parsed);
  collected.suites.push(measurement);
  const suiteFindings = failureFindings(measurement, parsed);
  collected.findings.push(...suiteFindings);
  if (measurement.supplemental) collected.warnings.push(supplementalWarning(measurement));
  return acceptedFailure({ suite, parsed, measurement, findings: suiteFindings });
}

export async function collectSuites(input: CollectInput): Promise<E2eFailure | null> {
  for (const suite of input.options.config.e2e.suites) {
    const failure = await runSuite({ ...input, suite });
    if (failure !== null) return failure;
  }
  return null;
}

export function summaryOf(collected: E2eCollected, envHash: string): MeasurementSummary {
  return {
    kind: 'e2e',
    toolVersion: E2E_TOOL_VERSION,
    environmentHash: envHash,
    endpoints: [],
    retry: null,
    lighthouse: null,
    contract: null,
    e2e: { suites: collected.suites, allowLiveAi: collected.allowLiveAi }
  };
}
