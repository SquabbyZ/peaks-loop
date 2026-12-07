/**
 * Evaluator walk + cycle-line persistence for `monotonic-runner.ts`. Both
 * helpers are imported by the runner; their signatures are internal.
 */

import { dispatchEvaluator, type EvaluatorVerdictEnvelope } from './evaluator-dispatcher.js';
import { toScoreRow, type MonotonicScoreRow } from './monotonic-guard.js';
import { appendMetricLine } from '../observability/jsonl-store.js';
import {
  MONOTONIC_CYCLE_KIND,
  WALKED_EVALUATORS,
  type MonotonicCycleLine,
  type RunMonotonicOptions
} from './monotonic-runner-types.js';

/** Walk the evaluators, degrading a per-evaluator throw to a warn row. */
export function collectRunnerRows(options: RunMonotonicOptions): MonotonicScoreRow[] {
  const rows: MonotonicScoreRow[] = [];
  for (const kind of WALKED_EVALUATORS) {
    let env: EvaluatorVerdictEnvelope;
    try {
      env = dispatchEvaluator(kind, {
        projectRoot: options.projectRoot,
        rid: options.rid,
        ...(options.peaksBin !== undefined ? { peaksBin: options.peaksBin } : {})
      });
    } catch {
      // Per-evaluator failures never abort the loop — degrade to warn,
      // score 0.25, degraded=true, observed-at=now.
      const now = new Date().toISOString();
      rows.push({
        evaluator: kind,
        score: 0.25,
        gateAction: 'warn',
        degraded: true,
        observedAt: now
      });
      continue;
    }
    rows.push(toScoreRow(env.kind, env.gateAction, env.degraded, new Date().toISOString()));
  }
  return rows;
}

/** Append the cycle's jsonl line; report the persistedAt marker or a warning. */
export function persistCycleLine(
  options: RunMonotonicOptions,
  cycle: number,
  rows: readonly MonotonicScoreRow[]
): { persistedAt: string | null; warning: string | null } {
  if (options.persist === false) {
    return { persistedAt: null, warning: null };
  }
  const line: MonotonicCycleLine = {
    kind: MONOTONIC_CYCLE_KIND,
    rid: options.rid,
    cycle,
    persistedAt: new Date().toISOString(),
    scores: rows
  };
  const ok = appendMetricLine(options.projectRoot, options.sid, JSON.stringify(line));
  if (ok) {
    return { persistedAt: `jsonl:${options.sid}#cycle=${cycle}`, warning: null };
  }
  return {
    persistedAt: null,
    warning: `append-failed: jsonl-store for sid=${options.sid} cycle=${cycle}`
  };
}
