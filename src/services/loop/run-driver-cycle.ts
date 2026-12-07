import { existsSync } from 'node:fs';
import {
  resolveLoopSpec,
  lintLoopSpec,
  specPath,
  type LoopSpec,
  type SpecTerminationStrategy
} from './spec-service.js';
import {
  toScoreRow,
  type MonotonicCycle,
  type MonotonicReport,
  type MonotonicScoreRow
} from './monotonic-guard.js';
import { loadCycleAt, persistCycleRecord } from './run-driver-state.js';
import { ALLOWED_EVALUATOR_KINDS, buildCycleRecord } from './run-driver-support.js';
import { emitCycleOutcome, emitMonotonicReport } from './loop-observability.js';
import type {
  CycleRecord,
  RunDriverCode,
  RunDriverOptions,
  RunDriverResult
} from './run-driver-types.js';
import type { EvaluatorVerdictEnvelope } from './evaluator-dispatcher.js';

export type DispatchFn = (
  kind: string,
  ctx: { projectRoot: string; rid: string; sid: string }
) => EvaluatorVerdictEnvelope;

type SpecResolution = { ok: true; spec: LoopSpec } | { ok: false; result: RunDriverResult };

/** Resolve + lint the spec. Returns the `unavailable` result on any failure. */
export function resolveSpecForRun(options: RunDriverOptions): SpecResolution {
  const specPathStr = specPath(options.projectRoot, options.sid, options.rid);
  if (!existsSync(specPathStr)) {
    return {
      ok: false,
      result: emptyResult('SPEC_NOT_FOUND', `no spec.yaml at ${specPathStr}`)
    };
  }
  const resolved = resolveLoopSpec(options.projectRoot, options.sid, options.rid);
  if (resolved.spec === null) {
    return {
      ok: false,
      result: emptyResult('SPEC_INVALID', `spec at ${specPathStr} is not parseable`)
    };
  }
  const lint = lintLoopSpec(resolved.spec);
  if (!lint.ok) {
    return {
      ok: false,
      result: {
        ...emptyResult(
          'SPEC_INVALID',
          `spec at ${specPathStr} failed lint: ${lint.errors.join('; ')}`
        ),
        cycles: []
      }
    };
  }
  return { ok: true, spec: resolved.spec };
}

function emptyResult(code: RunDriverCode, message: string): RunDriverResult {
  return {
    code,
    ok: false,
    message,
    strategy: 'unknown',
    maxCycles: 0,
    cycles: [],
    finalReport: null,
    summary: { reachedMaxCycles: false, regressionCount: 0, totalCycles: 0 }
  };
}

/** A degraded (warn) row — used for an unknown kind or a thrown evaluator. */
function degradedRow(kind: string): MonotonicScoreRow {
  return {
    evaluator: kind,
    score: 0.25,
    gateAction: 'warn',
    degraded: true,
    observedAt: new Date().toISOString()
  };
}

/** Dispatch every evaluator kind, degrading per-kind failures to a warn row. */
export function collectEvaluatorRows(
  evaluators: readonly string[],
  options: RunDriverOptions,
  dispatchFn: DispatchFn
): MonotonicScoreRow[] {
  const rows: MonotonicScoreRow[] = [];
  for (const kind of evaluators) {
    if (!ALLOWED_EVALUATOR_KINDS.has(kind)) {
      // Skip unknown evaluator kinds — surface as a warn row so
      // the cycle is still recorded.
      rows.push(degradedRow(kind));
      continue;
    }
    try {
      const env = dispatchFn(kind, {
        projectRoot: options.projectRoot,
        rid: options.rid,
        sid: options.sid
      });
      rows.push(toScoreRow(env.kind, env.gateAction, env.degraded, new Date().toISOString()));
    } catch {
      // Per-evaluator failures must not crash the driver — degrade
      // to warn, degraded=true.
      rows.push(degradedRow(kind));
    }
  }
  return rows;
}

/**
 * The prior cycle: in-memory state first, then disk (so two successive
 * `peaks loop run` calls see each other's persisted cycle).
 */
export function previousCycleFor(
  cycles: readonly CycleRecord[],
  options: RunDriverOptions,
  cycleNo: number
): MonotonicCycle | null {
  const last = cycles[cycles.length - 1];
  if (last !== undefined) {
    return { cycle: last.cycle, scores: last.rows };
  }
  return loadCycleAt(options.projectRoot, options.sid, options.rid, cycleNo - 1);
}

interface CycleInput {
  options: RunDriverOptions;
  cycles: CycleRecord[];
  cycleNo: number;
  rows: MonotonicScoreRow[];
  previousCycle: MonotonicCycle | null;
  threshold: number;
  persist: boolean;
  strategy: SpecTerminationStrategy;
}

interface CycleOutcome {
  record: CycleRecord;
  aborted: boolean;
  abortCode: RunDriverCode;
  abortMessage: string;
}

/** Persist, record and emit one cycle; decide whether it aborts the run. */
export function runOneCycle(input: CycleInput): CycleOutcome {
  const { options, cycles, cycleNo, rows, previousCycle, threshold, persist, strategy } = input;
  const persistedAt = persist ? persistCycleRecord(options, cycleNo, rows) : null;
  const record = buildCycleRecord({
    cycle: cycleNo,
    rows,
    previous: previousCycle,
    threshold,
    persistedAt
  });
  // The guard is pure and holds no binding, so the caller emits for it; one
  // `cycle` event per cycle, after the push, or the per-event count doubles.
  emitMonotonicReport(options.projectRoot, options.sid, record.monotonicReport);
  cycles.push(record);
  emitCycleOutcome(options.projectRoot, options.sid, cycleNo, record.monotonicReport);

  if (!record.monotonicReport.monotonicityViolation) {
    return { record, aborted: false, abortCode: 'RUN_OK', abortMessage: '' };
  }
  // `monotonic-violation` strategy aborts on the first violation;
  // `max-cycles` does too (the SLA is the loop). `manual` exits
  // 0 with the violation recorded for the operator.
  if (strategy === 'manual') {
    return {
      record,
      aborted: true,
      abortCode: 'RUN_OK_REGRESSION',
      abortMessage: `cycle ${cycleNo}: ${record.monotonicReport.reason}`
    };
  }
  return {
    record,
    aborted: true,
    abortCode: 'MONOTONICITY_VIOLATION',
    abortMessage: `cycle ${cycleNo}: ${record.monotonicReport.reason}`
  };
}

export interface CycleLoopInput {
  options: RunDriverOptions;
  evaluators: readonly string[];
  startCycle: number;
  cycleLimit: number;
  threshold: number;
  persist: boolean;
  strategy: SpecTerminationStrategy;
  dispatchFn: DispatchFn;
}

export interface CycleLoopOutcome {
  cycles: CycleRecord[];
  finalReport: MonotonicReport | null;
  aborted: boolean;
  abortCode: RunDriverCode;
  abortMessage: string;
  regressionCount: number;
  reachedMaxCycles: boolean;
}

/** Run the cycle loop, stopping on the first abort. */
export function runCycleLoop(input: CycleLoopInput): CycleLoopOutcome {
  const { options, evaluators, startCycle, cycleLimit, threshold, persist, strategy, dispatchFn } =
    input;
  const cycles: CycleRecord[] = [];
  let finalReport: MonotonicReport | null = null;
  let aborted = false;
  let abortCode: RunDriverCode = 'RUN_OK';
  let abortMessage = '';
  let regressionCount = 0;

  for (let i = 0; i < cycleLimit; i++) {
    const cycleNo = startCycle + i;
    const rows = collectEvaluatorRows(evaluators, options, dispatchFn);
    const previousCycle = previousCycleFor(cycles, options, cycleNo);
    const outcome = runOneCycle({
      options,
      cycles,
      cycleNo,
      rows,
      previousCycle,
      threshold,
      persist,
      strategy
    });
    const record = outcome.record;
    finalReport = record.monotonicReport;
    if (record.monotonicReport.monotonicityViolation) {
      regressionCount += record.monotonicReport.regressions.length;
    }
    if (outcome.aborted) {
      abortCode = outcome.abortCode;
      abortMessage = outcome.abortMessage;
      aborted = true;
      break;
    }
  }

  return {
    cycles,
    finalReport,
    aborted,
    abortCode,
    abortMessage,
    regressionCount,
    reachedMaxCycles: !aborted
  };
}
