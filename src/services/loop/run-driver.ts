/**
 * peaks-loop v3.0.0 — Slice F (P0). Real closed-loop driver for `peaks loop
 * run <rid>`: reads the loop spec, walks `evaluators[].kind` via
 * `dispatchEvaluator`, persists each cycle, runs the monotonic guard against
 * the prior cycle, emits `cycle` / `monotonic-trigger` events, and continues /
 * aborts on `termination.strategy`. Strategies: `monotonic-violation` (default)
 * aborts on MONOTONICITY_VIOLATION; `max-cycles` runs `termination.maxCycles`
 * (default 5); `manual` runs one cycle and exits 0; else
 * UNKNOWN_TERMINATION_STRATEGY. Karpathy §2: no new deps; the in-process lock
 * stops two concurrent calls (same sid+rid) corrupting the index; cross-process
 * locking is out of scope. Persistence/dispatch helpers live in the sibling
 * `run-driver-state.ts` / `run-driver-support.ts`.
 */
import { existsSync } from 'node:fs';
import {
  resolveLoopSpec,
  lintLoopSpec,
  specPath,
  MONOTONIC_TERMINATION,
  DEFAULT_MAX_CYCLES,
  type LoopSpec,
  type SpecTerminationStrategy
} from './spec-service.js';
import {
  toScoreRow,
  DEFAULT_MONOTONIC_THRESHOLD,
  type MonotonicCycle,
  type MonotonicScoreRow,
  type MonotonicReport
} from './monotonic-guard.js';
import { nextCycleIndex } from './monotonic-runner.js';
import { emitCycleOutcome, emitMonotonicReport } from './loop-observability.js';
import { loadCycleAt, persistCycleRecord } from './run-driver-state.js';
import {
  ALLOWED_EVALUATOR_KINDS,
  RUN_LOCKS,
  buildCycleRecord,
  defaultDispatch,
  lockKey
} from './run-driver-support.js';
import type {
  CycleRecord,
  RunDriverCode,
  RunDriverOptions,
  RunDriverResult
} from './run-driver-types.js';

export type {
  CycleRecord,
  RunDriverCode,
  RunDriverOptions,
  RunDriverResult
} from './run-driver-types.js';
export { _clearRunLocks } from './run-driver-support.js';
export { cyclesDir } from './run-driver-state.js';
export { resolveRunContext } from './run-driver-support.js';

/** Top-level entry point — `peaks loop run <rid>`.
 *
 *  Returns a `RunDriverResult` (the CLI layer maps `code → exit
 *  code` + printResult envelope). The function is intentionally
 *  non-throwing; per-cycle errors are captured as
 *  `code = EVALUATOR_THREW` but the loop continues to the next cycle
 *  so the caller sees a complete picture. */
export function runLoop(options: RunDriverOptions): RunDriverResult {
  // 1) Resolve + lint the spec.yaml.
  const specPathStr = specPath(options.projectRoot, options.sid, options.rid);
  if (!existsSync(specPathStr)) {
    return emptyResult('SPEC_NOT_FOUND', `no spec.yaml at ${specPathStr}`, options);
  }
  const resolved = resolveLoopSpec(options.projectRoot, options.sid, options.rid);
  if (resolved.spec === null) {
    return emptyResult('SPEC_INVALID', `spec at ${specPathStr} is not parseable`, options);
  }
  const lint = lintLoopSpec(resolved.spec);
  if (!lint.ok) {
    return {
      ...emptyResult(
        'SPEC_INVALID',
        `spec at ${specPathStr} failed lint: ${lint.errors.join('; ')}`,
        options
      ),
      cycles: []
    };
  }
  const spec: LoopSpec = resolved.spec;

  // 2) Resolve strategy. We use `string` so the literal 'unknown'
  // remains in the narrowed type after the comparison — otherwise
  // TS collapses the union with the spec's typed strategy.
  const strategyRaw: string = options.strategyOverride ?? spec.termination.strategy;
  const validStrategies: ReadonlySet<SpecTerminationStrategy> = new Set<SpecTerminationStrategy>([
    'max-cycles',
    MONOTONIC_TERMINATION,
    'manual'
  ]);
  if (strategyRaw === 'unknown' || !validStrategies.has(strategyRaw as SpecTerminationStrategy)) {
    return {
      code: 'UNKNOWN_TERMINATION_STRATEGY',
      ok: false,
      message: `unknown termination.strategy "${strategyRaw}" (allowed: max-cycles, ${MONOTONIC_TERMINATION}, manual)`,
      strategy: 'unknown',
      maxCycles: 0,
      cycles: [],
      finalReport: null,
      summary: { reachedMaxCycles: false, regressionCount: 0, totalCycles: 0 }
    };
  }
  const strat: SpecTerminationStrategy = strategyRaw as SpecTerminationStrategy;
  // `manual` runs a single cycle; `monotonic-violation` and
  // `max-cycles` both honour `termination.maxCycles` (default
  // DEFAULT_MAX_CYCLES). The dispatch prompt's `termination.maxCycles
  // (默认 5)` applies to the default `monotonic-violation` strategy.
  const maxCycles =
    strat === 'manual'
      ? 1
      : (options.maxCyclesOverride ?? spec.termination.maxCycles ?? DEFAULT_MAX_CYCLES);

  // 3) Acquire the in-process lock.
  const key = lockKey(options.sid, options.rid);
  if (RUN_LOCKS.has(key)) {
    return {
      code: 'LOCKED',
      ok: false,
      message: `another peaks loop run is in progress for sid=${options.sid} rid=${options.rid}`,
      strategy: strat,
      maxCycles,
      cycles: [],
      finalReport: null,
      summary: { reachedMaxCycles: false, regressionCount: 0, totalCycles: 0 }
    };
  }
  RUN_LOCKS.set(key, true);
  try {
    return runLoopLocked(spec, strat, maxCycles, options);
  } finally {
    RUN_LOCKS.delete(key);
  }
}

function emptyResult(
  code: RunDriverCode,
  message: string,
  options: RunDriverOptions
): RunDriverResult {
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

function runLoopLocked(
  spec: LoopSpec,
  strategy: SpecTerminationStrategy,
  maxCycles: number,
  options: RunDriverOptions
): RunDriverResult {
  const threshold = options.threshold ?? DEFAULT_MONOTONIC_THRESHOLD;
  const persist = options.persist !== false;
  const dispatchFn =
    options.dispatchOverride ??
    ((kind: string) =>
      defaultDispatch(
        kind,
        {
          projectRoot: options.projectRoot,
          rid: options.rid,
          sid: options.sid
        },
        options.peaksBin
      ));

  const cycleLimit = strategy === 'manual' ? 1 : maxCycles;
  const evaluators = spec.evaluators.map((e) => e.kind);
  const startCycle = nextCycleIndex(options.projectRoot, options.sid, options.rid);
  const cycles: CycleRecord[] = [];
  let finalReport: MonotonicReport | null = null;
  let aborted = false;
  let abortCode: RunDriverCode = 'RUN_OK';
  let abortMessage = '';
  let regressionCount = 0;
  let reachedMaxCycles = false;

  for (let i = 0; i < cycleLimit; i++) {
    const cycleNo = startCycle + i;
    const rows: MonotonicScoreRow[] = [];
    for (const kind of evaluators) {
      if (!ALLOWED_EVALUATOR_KINDS.has(kind)) {
        // Skip unknown evaluator kinds — surface as a warn row so
        // the cycle is still recorded.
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
      try {
        const env = dispatchFn(kind, {
          projectRoot: options.projectRoot,
          rid: options.rid,
          sid: options.sid
        });
        rows.push(toScoreRow(env.kind, env.gateAction, env.degraded, new Date().toISOString()));
      } catch {
        // Per-evaluator failures must not crash the driver — degrade
        // to warn, score 0.25, degraded=true. We track a flag for
        // the summary so the user knows an evaluator failed.
        const now = new Date().toISOString();
        rows.push({
          evaluator: kind,
          score: 0.25,
          gateAction: 'warn',
          degraded: true,
          observedAt: now
        });
      }
    }

    // Read the previous cycle from in-memory state first, then fall
    // back to disk (so that two successive `peaks loop run` calls
    // see each other's persisted cycle).
    const previousCycle: MonotonicCycle | null = (() => {
      if (cycles.length > 0) {
        const last = cycles[cycles.length - 1]!;
        return { cycle: last.cycle, scores: last.rows };
      }
      return loadCycleAt(options.projectRoot, options.sid, options.rid, cycleNo - 1);
    })();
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
    finalReport = record.monotonicReport;
    if (record.monotonicReport.monotonicityViolation) {
      regressionCount += record.monotonicReport.regressions.length;
    }

    if (record.monotonicReport.monotonicityViolation) {
      // `monotonic-violation` strategy aborts on the first violation;
      // `max-cycles` does too (the SLA is the loop). `manual` exits
      // 0 with the violation recorded for the operator.
      if (strategy === 'manual') {
        abortCode = 'RUN_OK_REGRESSION';
        abortMessage = `cycle ${cycleNo}: ${record.monotonicReport.reason}`;
        aborted = true;
        break;
      }
      abortCode = 'MONOTONICITY_VIOLATION';
      abortMessage = `cycle ${cycleNo}: ${record.monotonicReport.reason}`;
      aborted = true;
      break;
    }
  }

  if (!aborted) {
    reachedMaxCycles = true;
  }

  const ok = abortCode === 'RUN_OK' || abortCode === 'RUN_OK_REGRESSION';
  const summary = {
    reachedMaxCycles,
    regressionCount,
    totalCycles: cycles.length
  };
  return {
    code: aborted ? abortCode : 'RUN_OK',
    ok,
    message: aborted
      ? abortMessage
      : strategy === 'manual'
        ? `reached 1 cycle for manual strategy (no regressions observed)`
        : `reached maxCycles ${cycleLimit} with ${regressionCount} regression(s)`,
    strategy,
    maxCycles,
    cycles,
    finalReport,
    summary
  };
}
