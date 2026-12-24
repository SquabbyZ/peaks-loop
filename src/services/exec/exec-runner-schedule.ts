// src/services/exec/exec-runner-schedule.ts
//
// Bounded-concurrency scheduler for the Node fallback: starts ready tasks up
// to `jobs`, keeps tasks sharing a serialGroup from overlapping, stops
// launching after abort, and marks unstarted tasks cancelled.

import { cancelledResult, runTaskNode } from './exec-runner-task.js';
import type {
  ExecPlan,
  ExecSummary,
  ExecTaskPlan,
  ExecTaskResult,
  ExecTaskStatus
} from './exec-types.js';

type SettledTask = {
  readonly index: number;
  readonly group: string;
  readonly result: ExecTaskResult;
};

type ScheduleState = {
  readonly remaining: number[];
  readonly activeGroups: Set<string>;
  readonly running: Map<number, Promise<SettledTask>>;
  readonly results: ExecTaskResult[];
  readonly plan: ExecPlan;
};

function findStartable(
  remaining: readonly number[],
  tasks: readonly ExecTaskPlan[],
  activeGroups: ReadonlySet<string>
): number {
  for (let position = 0; position < remaining.length; position += 1) {
    const index = remaining[position];
    if (index === undefined) continue;
    const group = tasks[index]?.serialGroup;
    if (group === undefined || !activeGroups.has(group)) return position;
  }
  return -1;
}

export function summarize(results: readonly ExecTaskResult[]): ExecSummary {
  const counts: Record<ExecTaskStatus, number> = {
    pass: 0,
    fail: 0,
    timeout: 0,
    error: 0,
    cancelled: 0
  };
  for (const result of results) counts[result.status] += 1;
  return {
    total: results.length,
    passed: counts.pass,
    failed: counts.fail,
    timedOut: counts.timeout,
    errored: counts.error,
    cancelled: counts.cancelled
  };
}

function launchReadyTasks(
  state: ScheduleState,
  signal: AbortSignal,
  platform: NodeJS.Platform,
  jobs: number
): void {
  while (state.running.size < jobs) {
    const position = findStartable(state.remaining, state.plan.tasks, state.activeGroups);
    if (position < 0) break;
    const index = state.remaining[position];
    if (index === undefined) break;
    const task = state.plan.tasks[index];
    if (task === undefined) {
      state.remaining.splice(position, 1);
      continue;
    }
    state.remaining.splice(position, 1);
    const group = task.serialGroup ?? '';
    if (group.length > 0) state.activeGroups.add(group);
    const settled = runTaskNode(task, state.plan.outDir, signal, platform).then(
      (result): SettledTask => ({ index, group, result })
    );
    state.running.set(index, settled);
  }
}

async function drainTasks(
  state: ScheduleState,
  signal: AbortSignal,
  platform: NodeJS.Platform,
  jobs: number
): Promise<void> {
  while (state.remaining.length > 0 || state.running.size > 0) {
    if (!signal.aborted) launchReadyTasks(state, signal, platform, jobs);
    if (state.running.size === 0) break;
    const settled = await Promise.race([...state.running.values()]);
    state.running.delete(settled.index);
    if (settled.group.length > 0) state.activeGroups.delete(settled.group);
    state.results[settled.index] = settled.result;
  }
}

export async function runNodeSchedule(
  plan: ExecPlan,
  signal: AbortSignal,
  platform: NodeJS.Platform,
  jobs: number
): Promise<ExecTaskResult[]> {
  const state: ScheduleState = {
    remaining: plan.tasks.map((_, index) => index),
    activeGroups: new Set<string>(),
    running: new Map<number, Promise<SettledTask>>(),
    results: new Array<ExecTaskResult>(plan.tasks.length),
    plan
  };
  await drainTasks(state, signal, platform, jobs);
  for (const [index, task] of plan.tasks.entries()) {
    if (state.remaining.includes(index)) state.results[index] = cancelledResult(task, plan.outDir);
  }
  return state.results;
}
