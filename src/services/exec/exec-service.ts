// src/services/exec/exec-service.ts
//
// `peaks exec` orchestration: read and normalize the manifest, write the plan
// and runtime directory, choose the Go runner or its Node fallback, and persist
// the summary report.

import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, freemem, totalmem } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

import {
  HARD_CAP,
  assessMemory,
  systemSnapshot,
  type SystemSnapshot
} from '../dispatch/dispatch-waves.js';
import { OBSERVABILITY_SCHEMA_VERSION } from '../observability/observability-schema.js';
import { emitObservabilityEvent } from '../observability/observability-service.js';
import { getSessionDir } from '../session/getSessionDir.js';
import { getSessionIdCanonical } from '../session/session-manager.js';
import { executePlanWithGo, resolveGoRunner } from './exec-go-runner.js';
import { parseExecManifest } from './exec-manifest.js';
import { executePlanWithNode } from './exec-runner-node.js';
import {
  EXEC_MAX_JOBS,
  EXEC_SCHEMA_VERSION,
  ExecInputError,
  ExecRunnerError,
  type ExecPlan,
  type ExecReport,
  type ExecRunnerPreference,
  type ExecRunnerUsed,
  EXEC_UNBOUND_SESSION_ID
} from './exec-types.js';

const MAX_MANIFEST_BYTES = 1_048_576;
const BYTES_PER_MEGABYTE = 1000 * 1000;
const RUNTIME_FALLBACK_SESSION = EXEC_UNBOUND_SESSION_ID;
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RUN_ID_TIMESTAMP_LENGTH = 14;
const RUN_ID_RANDOM_BYTES = 3;

export type ExecServiceOptions = {
  readonly projectRoot: string;
  readonly manifestPath: string;
  readonly jobs?: number;
  readonly runner?: ExecRunnerPreference;
  readonly dryRun?: boolean;
  readonly runId?: string;
  readonly sessionId?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly goCommand?: string;
  readonly signal?: AbortSignal;
  readonly systemSnapshot?: SystemSnapshot;
};

export type ExecRunResult = {
  readonly runnerPreference: ExecRunnerPreference;
  readonly runner: ExecRunnerUsed | null;
  readonly fallbackReason: string | null;
  readonly dryRun: boolean;
  readonly outDir: string;
  readonly planPath: string;
  readonly summaryPath: string | null;
  readonly plan: ExecPlan;
  readonly report: ExecReport | null;
};

type PreparedPlan = {
  readonly plan: ExecPlan;
  readonly sessionId: string;
  readonly sessionDir: string;
  readonly outDir: string;
  readonly planPath: string;
};

type SelectedRun = { readonly report: ExecReport; readonly fallbackReason: string | null };

/**
 * Pick the default job count from a host snapshot through the shared
 * memory-aware policy (`assessMemory`). Healthy hosts get the CPU-aware cap
 * clamped to `HARD_CAP`; memory pressure lowers it, down to 1.
 */
export function chooseDefaultJobs(snapshot: SystemSnapshot): number {
  const suggested = assessMemory(snapshot).suggestedMaxConcurrent;
  return Math.max(1, Math.min(HARD_CAP, suggested));
}

function hostSnapshot(): SystemSnapshot {
  return systemSnapshot(
    freemem() / BYTES_PER_MEGABYTE,
    totalmem() / BYTES_PER_MEGABYTE,
    availableParallelism()
  );
}

function defaultJobs(snapshot?: SystemSnapshot): number {
  return chooseDefaultJobs(snapshot ?? hostSnapshot());
}

function makeRunId(now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/\D/g, '').slice(0, RUN_ID_TIMESTAMP_LENGTH);
  return `exec-${stamp}-${randomBytes(RUN_ID_RANDOM_BYTES).toString('hex')}`;
}

function resolveRunId(runId: string | undefined): string {
  if (runId === undefined) return makeRunId();
  if (!RUN_ID_PATTERN.test(runId)) {
    throw new ExecInputError(
      'EXEC_RUN_ID_INVALID',
      'runId must match [A-Za-z0-9][A-Za-z0-9._-]{0,63}'
    );
  }
  return runId;
}

function resolveManifestPath(projectRoot: string, manifestPath: string): string {
  if (isAbsolute(manifestPath)) return manifestPath;
  const fromRoot = resolve(projectRoot, manifestPath);
  if (existsSync(fromRoot)) return fromRoot;
  const fromCwd = resolve(manifestPath);
  return existsSync(fromCwd) ? fromCwd : fromRoot;
}

function readManifest(projectRoot: string, manifestPath: string): string {
  const absolute = resolveManifestPath(projectRoot, manifestPath);
  if (!existsSync(absolute)) {
    throw new ExecInputError('EXEC_MANIFEST_NOT_FOUND', `manifest not found: ${absolute}`);
  }
  const info = statSync(absolute);
  if (!info.isFile()) {
    throw new ExecInputError('EXEC_MANIFEST_INVALID', `manifest is not a file: ${absolute}`);
  }
  if (info.size > MAX_MANIFEST_BYTES) {
    throw new ExecInputError(
      'EXEC_MANIFEST_TOO_LARGE',
      `manifest is larger than ${String(MAX_MANIFEST_BYTES)} bytes`
    );
  }
  return readFileSync(absolute, 'utf8');
}

function normalizeJobs(
  optionJobs: number | undefined,
  manifestJobs: number | undefined,
  snapshot: SystemSnapshot | undefined
): number {
  const jobs = optionJobs ?? manifestJobs ?? defaultJobs(snapshot);
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > EXEC_MAX_JOBS) {
    throw new ExecInputError(
      'EXEC_MANIFEST_INVALID',
      `jobs must be an integer from 1 to ${String(EXEC_MAX_JOBS)}`
    );
  }
  return jobs;
}

function resolveSessionId(projectRoot: string, override: string | undefined): string {
  return override ?? getSessionIdCanonical(projectRoot) ?? RUNTIME_FALLBACK_SESSION;
}
/** Effective job count for a manifest; the exec daemon uses it for its admission cap. */
export function resolveExecJobs(options: {
  readonly projectRoot: string;
  readonly manifestPath: string;
  readonly jobs?: number;
  readonly systemSnapshot?: SystemSnapshot;
}): number {
  const projectRoot = resolve(options.projectRoot);
  const parsed = parseExecManifest(readManifest(projectRoot, options.manifestPath), projectRoot);
  return normalizeJobs(options.jobs, parsed.jobs, options.systemSnapshot);
}

function preparePlan(options: ExecServiceOptions, projectRoot: string): PreparedPlan {
  const text = readManifest(projectRoot, options.manifestPath);
  const parsed = parseExecManifest(text, projectRoot);
  const jobs = normalizeJobs(options.jobs, parsed.jobs, options.systemSnapshot);
  const runId = resolveRunId(options.runId);
  const sessionId = resolveSessionId(projectRoot, options.sessionId);
  const sessionDir = getSessionDir(projectRoot, sessionId);
  const outDir = join(sessionDir, 'exec', runId);
  mkdirSync(outDir, { recursive: true });
  const plan: ExecPlan = {
    schemaVersion: EXEC_SCHEMA_VERSION,
    runId,
    jobs,
    outDir,
    tasks: parsed.tasks
  };
  const planPath = join(outDir, 'plan.json');
  writeFileSync(planPath, `${JSON.stringify(plan, null, 2)}\n`, 'utf8');
  return { plan, sessionId, sessionDir, outDir, planPath };
}

async function runSelected(
  prepared: PreparedPlan,
  preference: ExecRunnerPreference,
  options: ExecServiceOptions
): Promise<SelectedRun> {
  const env = options.env ?? process.env;
  const signal = options.signal;
  const runNode = (): Promise<ExecReport> =>
    executePlanWithNode(prepared.plan, prepared.planPath, {
      ...(signal === undefined ? {} : { signal })
    });
  if (preference === 'node') {
    return { report: await runNode(), fallbackReason: null };
  }
  const resolution = await resolveGoRunner({
    sessionDir: prepared.sessionDir,
    env,
    ...(options.goCommand === undefined ? {} : { goCommand: options.goCommand })
  });
  if (resolution.ok) {
    const report = await executePlanWithGo({
      binaryPath: resolution.binaryPath,
      plan: prepared.plan,
      planPath: prepared.planPath,
      ...(signal === undefined ? {} : { signal })
    });
    return { report, fallbackReason: null };
  }
  if (preference === 'go') {
    throw new ExecRunnerError('EXEC_GO_UNAVAILABLE', resolution.reason);
  }
  return { report: await runNode(), fallbackReason: resolution.reason };
}

function emitExecRunEvent(
  projectRoot: string,
  prepared: PreparedPlan,
  preference: ExecRunnerPreference,
  selected: SelectedRun
): void {
  const { report, fallbackReason } = selected;
  const { summary } = report;
  try {
    emitObservabilityEvent(
      {
        schemaVersion: OBSERVABILITY_SCHEMA_VERSION,
        ts: new Date().toISOString(),
        sessionId: prepared.sessionId,
        category: 'exec-run',
        detail: {
          runId: report.runId,
          runner: report.runner,
          runnerPreference: preference,
          fallbackReason,
          jobs: report.jobs,
          total: summary.total,
          passed: summary.passed,
          failed: summary.failed,
          timedOut: summary.timedOut,
          errored: summary.errored,
          cancelled: summary.cancelled,
          durationMs: report.durationMs
        }
      },
      { projectRoot }
    );
  } catch (error) {
    // Fire-and-forget: an observability write never changes the exec result.
    void error;
  }
}

export async function executeExecRun(options: ExecServiceOptions): Promise<ExecRunResult> {
  const projectRoot = resolve(options.projectRoot);
  const preference = options.runner ?? 'auto';
  const prepared = preparePlan(options, projectRoot);
  if (options.dryRun === true) {
    return {
      runnerPreference: preference,
      runner: null,
      fallbackReason: null,
      dryRun: true,
      outDir: prepared.outDir,
      planPath: prepared.planPath,
      summaryPath: null,
      plan: prepared.plan,
      report: null
    };
  }
  const selected = await runSelected(prepared, preference, options);
  const summaryPath = join(prepared.outDir, 'summary.json');
  writeFileSync(summaryPath, `${JSON.stringify(selected.report, null, 2)}\n`, 'utf8');
  emitExecRunEvent(projectRoot, prepared, preference, selected);
  return {
    runnerPreference: preference,
    runner: selected.report.runner,
    fallbackReason: selected.fallbackReason,
    dryRun: false,
    outDir: prepared.outDir,
    planPath: prepared.planPath,
    summaryPath,
    plan: prepared.plan,
    report: selected.report
  };
}
