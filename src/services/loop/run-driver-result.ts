import type { MonotonicReport } from './monotonic-guard.js';
import type { RunDriverCode, RunDriverResult } from './run-driver-types.js';
import type { SpecTerminationStrategy } from './spec-service.js';

export interface RunResultInput {
  strategy: SpecTerminationStrategy;
  maxCycles: number;
  cycleLimit: number;
  cycles: RunDriverResult['cycles'];
  finalReport: MonotonicReport | null;
  aborted: boolean;
  abortCode: RunDriverCode;
  abortMessage: string;
  regressionCount: number;
  reachedMaxCycles: boolean;
}

/** Assemble the final `RunDriverResult` from the accumulated loop state. */
export function buildRunResult(input: RunResultInput): RunDriverResult {
  const {
    strategy,
    maxCycles,
    cycleLimit,
    cycles,
    finalReport,
    aborted,
    abortCode,
    abortMessage,
    regressionCount,
    reachedMaxCycles
  } = input;
  const ok = abortCode === 'RUN_OK' || abortCode === 'RUN_OK_REGRESSION';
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
    summary: {
      reachedMaxCycles,
      regressionCount,
      totalCycles: cycles.length
    }
  };
}
