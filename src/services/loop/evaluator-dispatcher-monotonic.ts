// src/services/loop/evaluator-dispatcher-monotonic.ts
//
// The monotonic-improvement sender: the one evaluator that runs intra-process
// instead of shelling out. Split out of `evaluator-dispatcher-kinds.ts` so that
// module stays under the raw-line cap; the warnings, threshold parsing and
// success shape are unchanged.
import { runMonotonicCheck } from './monotonic-runner.js';
import type { DispatchOptions, EvaluatorVerdictEnvelope } from './evaluator-dispatcher-types.js';

/** Decimal places used when formatting the scores in a regression hint. */
const SCORE_DECIMALS = 4;

/** A warn/degraded monotonic envelope with one MED violation. */
function monotonicWarnEnvelope(
  hint: string,
  summary: string,
  wallSeconds: number
): EvaluatorVerdictEnvelope {
  return {
    kind: 'monotonic-improvement',
    passed: false,
    gateAction: 'warn',
    violations: [{ severity: 'MED', file: '<loop>', line: 0, hint }],
    summary,
    wallSeconds,
    degraded: true
  };
}

export function dispatchMonotonicImprovement(
  opts: DispatchOptions,
  started: number
): EvaluatorVerdictEnvelope {
  // The monotonic guard is intra-process logic — we do not need to
  // shell out to the peaks CLI for the score walk itself. The CLI
  // shapes (`peaks loop check-monotonic`, `peaks loop eval
  // --evaluator monotonic-improvement`) both converge here.
  const sid = opts.sessionId;
  if (sid === undefined || sid.length === 0) {
    return monotonicWarnEnvelope(
      'monotonic-improvement dispatcher requires sessionId; pass --session <sid> or call peaks loop check-monotonic directly',
      'monotonic-improvement: missing sessionId',
      0
    );
  }
  const thresholdNum = opts.threshold !== undefined ? Number(opts.threshold) : undefined;
  if (thresholdNum !== undefined && !Number.isFinite(thresholdNum)) {
    return monotonicWarnEnvelope(
      `invalid threshold "${opts.threshold}" — must be a finite number in [0,1]`,
      'monotonic-improvement: invalid threshold',
      0
    );
  }
  return runMonotonicEnvelope(opts, sid, thresholdNum, started);
}

function runMonotonicEnvelope(
  opts: DispatchOptions,
  sid: string,
  thresholdNum: number | undefined,
  started: number
): EvaluatorVerdictEnvelope {
  try {
    const result = runMonotonicCheck({
      projectRoot: opts.projectRoot,
      sid,
      rid: opts.rid,
      ...(thresholdNum !== undefined ? { threshold: thresholdNum } : {})
    });
    const wall = (Date.now() - started) / 1000;
    const violations = result.report.regressions.map((r) => ({
      severity: 'HIGH' as const,
      file: '<loop>',
      line: 0,
      hint: `${r.evaluator} regressed ${r.previousScore.toFixed(SCORE_DECIMALS)}→${r.currentScore.toFixed(SCORE_DECIMALS)} (Δ=${r.delta.toFixed(SCORE_DECIMALS)})`
    }));
    return {
      kind: 'monotonic-improvement',
      passed: !result.report.monotonicityViolation,
      gateAction: result.report.monotonicityViolation
        ? 'block'
        : result.report.status === 'skip'
          ? 'warn'
          : 'pass',
      violations,
      summary: result.report.reason,
      wallSeconds: wall,
      degraded: false
    };
  } catch (error) {
    const wall = (Date.now() - started) / 1000;
    return monotonicWarnEnvelope(
      `runMonotonicCheck threw: ${error instanceof Error ? error.message : String(error)}`,
      'monotonic-improvement: dispatcher error',
      wall
    );
  }
}
