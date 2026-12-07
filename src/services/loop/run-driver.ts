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
import {
  MONOTONIC_TERMINATION,
  DEFAULT_MAX_CYCLES,
  type LoopSpec,
  type SpecTerminationStrategy
} from './spec-service.js';
import { DEFAULT_MONOTONIC_THRESHOLD } from './monotonic-guard.js';
import { nextCycleIndex } from './monotonic-runner.js';
import { RUN_LOCKS, defaultDispatch, lockKey } from './run-driver-support.js';
import { resolveSpecForRun, runCycleLoop } from './run-driver-cycle.js';
import { buildRunResult } from './run-driver-result.js';
import type { RunDriverOptions, RunDriverResult } from './run-driver-types.js';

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
  const resolved = resolveSpecForRun(options);
  if (!resolved.ok) {
    return resolved.result;
  }
  const spec = resolved.spec;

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

function runLoopLocked(
  spec: LoopSpec,
  strategy: SpecTerminationStrategy,
  maxCycles: number,
  options: RunDriverOptions
): RunDriverResult {
  const cycleLimit = strategy === 'manual' ? 1 : maxCycles;
  const outcome = runCycleLoop({
    options,
    evaluators: spec.evaluators.map((e) => e.kind),
    startCycle: nextCycleIndex(options.projectRoot, options.sid, options.rid),
    cycleLimit,
    threshold: options.threshold ?? DEFAULT_MONOTONIC_THRESHOLD,
    persist: options.persist !== false,
    strategy,
    dispatchFn:
      options.dispatchOverride ?? ((kind, ctx) => defaultDispatch(kind, ctx, options.peaksBin))
  });

  return buildRunResult({ strategy, maxCycles, cycleLimit, ...outcome });
}
