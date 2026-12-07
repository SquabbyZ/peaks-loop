import { dispatchEvaluator, type EvaluatorVerdictEnvelope } from './evaluator-dispatcher.js';
import {
  checkMonotonicImprovement,
  type MonotonicCycle,
  type MonotonicScoreRow
} from './monotonic-guard.js';
import { findProjectRoot } from '../config/config-safety.js';
import type { CycleRecord } from './run-driver-types.js';

export const ALLOWED_EVALUATOR_KINDS: ReadonlySet<string> = new Set<string>([
  'karpathy',
  'code-review',
  'security-review',
  'perf-baseline',
  'verdict-aggregate',
  'monotonic-improvement',
  'impact-scan',
  'smoke-run',
  'canary-watch'
]);

/** In-process lock registry. Test seam: cleared by `_clearRunLocks()`. */
export const RUN_LOCKS: Map<string, true> =
  (globalThis as { __PEAKS_RUN_LOCKS__?: Map<string, true> }).__PEAKS_RUN_LOCKS__ ??
  new Map<string, true>();
(globalThis as { __PEAKS_RUN_LOCKS__?: Map<string, true> }).__PEAKS_RUN_LOCKS__ = RUN_LOCKS;

/** Test seam: clear in-process locks between test cases. */
export function _clearRunLocks(): void {
  RUN_LOCKS.clear();
}

export function lockKey(sid: string, rid: string): string {
  return `${sid}::${rid}`;
}

/** Default dispatcher — wraps the existing intra-process
 *  `dispatchEvaluator`. The driver deliberately shells out via the
 *  dispatcher's normal path so verdict shape stays byte-compatible
 *  with the rest of the loop primitive. */
export function defaultDispatch(
  kind: string,
  ctx: { projectRoot: string; rid: string; sid: string },
  peaksBin?: string
): EvaluatorVerdictEnvelope {
  return dispatchEvaluator(kind as Parameters<typeof dispatchEvaluator>[0], {
    projectRoot: ctx.projectRoot,
    rid: ctx.rid,
    sessionId: ctx.sid,
    ...(peaksBin !== undefined ? { peaksBin } : {})
  });
}

/** Internal: build a CycleRecord from a (current, previous) pair. */
export function buildCycleRecord(input: {
  cycle: number;
  rows: readonly MonotonicScoreRow[];
  previous: MonotonicCycle | null;
  threshold: number;
  persistedAt: string | null;
}): CycleRecord {
  const report = checkMonotonicImprovement(
    input.previous,
    { cycle: input.cycle, scores: input.rows },
    { threshold: input.threshold }
  );
  return {
    cycle: input.cycle,
    rows: input.rows,
    persistedAt: input.persistedAt,
    monotonicReport: report
  };
}

/** CLI helper: resolve the project root, sid, and rid from a
 *  `(project, session, rid)` triple. */
export function resolveRunContext(opts: { project?: string; session: string; rid: string }): {
  projectRoot: string;
  sid: string;
  rid: string;
} {
  const projectRoot = opts.project ?? findProjectRoot(process.cwd()) ?? process.cwd();
  return { projectRoot, sid: opts.session, rid: opts.rid };
}
