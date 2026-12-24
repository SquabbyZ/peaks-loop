// src/services/exec/exec-runner-node.ts
//
// Node fallback for `peaks exec`. It implements the same plan/report contract
// as the Go runner: bounded concurrency, serialGroup exclusion, per-task
// timeout/cancellation, direct log files, and process-tree teardown.

import { mkdirSync } from 'node:fs';

import { runNodeSchedule, summarize } from './exec-runner-schedule.js';
import {
  EXEC_MAX_JOBS,
  EXEC_SCHEMA_VERSION,
  type ExecPlan,
  type ExecReport
} from './exec-types.js';

export { buildTaskEnv, runTaskNode } from './exec-runner-task.js';

function clampJobs(jobs: number): number {
  return Math.max(1, Math.min(EXEC_MAX_JOBS, jobs));
}

export async function executePlanWithNode(
  plan: ExecPlan,
  planPath: string,
  options?: { readonly signal?: AbortSignal; readonly platform?: NodeJS.Platform }
): Promise<ExecReport> {
  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  const platform = options?.platform ?? process.platform;
  const signal = options?.signal ?? new AbortController().signal;
  const jobs = clampJobs(plan.jobs);
  mkdirSync(plan.outDir, { recursive: true });
  const tasks = await runNodeSchedule(plan, signal, platform, jobs);
  const summary = summarize(tasks);
  const finished = Date.now();
  return {
    schemaVersion: EXEC_SCHEMA_VERSION,
    runId: plan.runId,
    runner: 'node',
    jobs,
    status: summary.passed === summary.total ? 'pass' : 'fail',
    startedAt,
    finishedAt: new Date(finished).toISOString(),
    durationMs: finished - started,
    outDir: plan.outDir,
    planPath,
    summary,
    tasks
  };
}
