// tests/unit/services/loop/evaluator-dispatcher-monotonic.test.ts
//
// Coverage for the intra-process monotonic-improvement dispatcher: session id
// and threshold validation, option forwarding to the runner, pass/skip/block
// envelopes, regression hint formatting, and both Error and non-Error throws.
//
// Dimensions covered:
//   - behavior:    input validation before the runner is called
//   - integration: calls across the mocked monotonic runner boundary
//   - render:      the evaluator verdict envelope shape and gate actions
//   - a11y:        hints and summaries a person or agent must act on

import { beforeEach, describe, expect, it, vi } from 'vitest';

const runMock = vi.hoisted(() => vi.fn());

vi.mock('../../../../src/services/loop/monotonic-runner.js', () => ({
  runMonotonicCheck: runMock
}));

import { declareDimensions } from '../../_setup/4dim-template.js';
import { dispatchMonotonicImprovement } from '../../../../src/services/loop/evaluator-dispatcher-monotonic.js';
import type {
  DispatchOptions,
  EvaluatorVerdictEnvelope
} from '../../../../src/services/loop/evaluator-dispatcher-types.js';
import type { MonotonicReport } from '../../../../src/services/loop/monotonic-guard-types.js';
import type { RunMonotonicResult } from '../../../../src/services/loop/monotonic-runner-types.js';

declareDimensions('tests/unit/services/loop/evaluator-dispatcher-monotonic.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

function makeOpts(overrides: { sessionId?: string; threshold?: string } = {}): DispatchOptions {
  return {
    projectRoot: '/tmp/proj',
    rid: 'rid-1',
    ...(overrides.sessionId !== undefined ? { sessionId: overrides.sessionId } : {}),
    ...(overrides.threshold !== undefined ? { threshold: overrides.threshold } : {})
  };
}

function resultWith(report: Partial<MonotonicReport> = {}): RunMonotonicResult {
  const base: MonotonicReport = {
    status: 'pass',
    ok: true,
    reason: 'all 2 evaluators held or improved (threshold 0.05)',
    threshold: 0.05,
    previousCycle: 1,
    currentCycle: 2,
    regressions: [],
    monotonicityViolation: false,
    code: 'MONOTONIC_OK'
  };
  return {
    projectRoot: '/tmp/proj',
    sid: 'sid-1',
    rid: 'rid-1',
    currentCycle: 2,
    previousCycle: 1,
    persistedAt: 'jsonl:sid-1#cycle=2',
    rows: [],
    report: { ...base, ...report }
  };
}

function expectDegradedWarn(envelope: EvaluatorVerdictEnvelope): void {
  expect(envelope.kind).toBe('monotonic-improvement');
  expect(envelope.passed).toBe(false);
  expect(envelope.gateAction).toBe('warn');
  expect(envelope.degraded).toBe(true);
  expect(envelope.violations).toHaveLength(1);
  expect(envelope.violations[0]?.severity).toBe('MED');
  expect(envelope.violations[0]?.file).toBe('<loop>');
  expect(envelope.violations[0]?.line).toBe(0);
}

beforeEach(() => {
  runMock.mockReset();
});

describe('Scenario: behavior — session and threshold validation', () => {
  it('when sessionId is missing or empty, should warn without calling the runner', () => {
    // given: options with sessionId undefined and options with an empty sessionId
    // when: dispatchMonotonicImprovement runs for each
    // then: both return the missing-session degraded envelope and never call the runner
    const envelopes = [
      dispatchMonotonicImprovement(makeOpts(), Date.now()),
      dispatchMonotonicImprovement(makeOpts({ sessionId: '' }), Date.now())
    ];

    expect(runMock).not.toHaveBeenCalled();
    for (const envelope of envelopes) {
      expectDegradedWarn(envelope);
      expect(envelope.summary).toBe('monotonic-improvement: missing sessionId');
      expect(envelope.violations[0]?.hint).toContain('requires sessionId');
      expect(envelope.wallSeconds).toBe(0);
    }
  });

  it('when threshold is non-finite, should warn without calling the runner', () => {
    // given: thresholds that Number() turns into NaN or Infinity
    // when: dispatchMonotonicImprovement runs on each
    // then: every invalid threshold returns the degraded envelope naming the value
    for (const threshold of ['abc', 'Infinity', '-Infinity', 'NaN']) {
      const envelope = dispatchMonotonicImprovement(
        makeOpts({ sessionId: 'sid-1', threshold }),
        Date.now()
      );
      expect(runMock).not.toHaveBeenCalled();
      expectDegradedWarn(envelope);
      expect(envelope.summary).toBe('monotonic-improvement: invalid threshold');
      expect(envelope.violations[0]?.hint).toContain(`invalid threshold "${threshold}"`);
      expect(envelope.wallSeconds).toBe(0);
    }
  });
});

describe('Scenario: integration — forwarding options across the runner boundary', () => {
  it('when threshold is omitted, should call the runner without a threshold key and return pass', () => {
    // given: a runner result reporting a pass and a started time one second in the past
    // when: dispatchMonotonicImprovement runs with only projectRoot, rid and sessionId
    // then: the runner receives exactly those fields and the envelope is non-degraded pass
    runMock.mockReturnValue(
      resultWith({ reason: 'all 2 evaluators held or improved (threshold 0.05)' })
    );
    const envelope = dispatchMonotonicImprovement(
      makeOpts({ sessionId: 'sid-1' }),
      Date.now() - 1000
    );

    expect(runMock).toHaveBeenCalledWith({
      projectRoot: '/tmp/proj',
      sid: 'sid-1',
      rid: 'rid-1'
    });
    expect(envelope).toMatchObject({
      kind: 'monotonic-improvement',
      passed: true,
      gateAction: 'pass',
      violations: [],
      summary: 'all 2 evaluators held or improved (threshold 0.05)',
      degraded: false
    });
    expect(envelope.wallSeconds).toBeGreaterThanOrEqual(1);
  });

  it('when threshold is a finite zero, should forward the numeric zero rather than dropping it', () => {
    // given: an explicit threshold of "0" and a runner result with status skip
    // when: dispatchMonotonicImprovement runs
    // then: threshold 0 is forwarded and the skip status maps to a warn gate action
    runMock.mockReturnValue(
      resultWith({
        status: 'skip',
        code: 'MONOTONIC_NO_PREVIOUS',
        reason: 'no previous cycle recorded'
      })
    );
    const envelope = dispatchMonotonicImprovement(
      makeOpts({ sessionId: 'sid-1', threshold: '0' }),
      Date.now()
    );

    expect(runMock).toHaveBeenCalledWith({
      projectRoot: '/tmp/proj',
      sid: 'sid-1',
      rid: 'rid-1',
      threshold: 0
    });
    expect(envelope).toMatchObject({
      kind: 'monotonic-improvement',
      passed: true,
      gateAction: 'warn',
      violations: [],
      summary: 'no previous cycle recorded',
      degraded: false
    });
  });
});

describe('Scenario: render — verdict envelope shapes for skip and regression', () => {
  it('when the report carries regressions, should block and format each regression hint', () => {
    // given: a report with two regressions and a monotonicity violation
    // when: dispatchMonotonicImprovement runs
    // then: the envelope blocks with HIGH violations formatted to four decimals
    runMock.mockReturnValue(
      resultWith({
        status: 'block',
        ok: false,
        code: 'MONOTONIC_VIOLATION',
        monotonicityViolation: true,
        reason: 'MONOTONICITY_VIOLATION: 2 evaluator(s) regressed',
        regressions: [
          { evaluator: 'karpathy', previousScore: 0.9, currentScore: 0.1, delta: 0.8 },
          { evaluator: 'code-review', previousScore: 1, currentScore: 0.5, delta: 0.5 }
        ]
      })
    );
    const envelope = dispatchMonotonicImprovement(makeOpts({ sessionId: 'sid-1' }), Date.now());

    expect(envelope).toEqual({
      kind: 'monotonic-improvement',
      passed: false,
      gateAction: 'block',
      violations: [
        {
          severity: 'HIGH',
          file: '<loop>',
          line: 0,
          hint: 'karpathy regressed 0.9000→0.1000 (Δ=0.8000)'
        },
        {
          severity: 'HIGH',
          file: '<loop>',
          line: 0,
          hint: 'code-review regressed 1.0000→0.5000 (Δ=0.5000)'
        }
      ],
      summary: 'MONOTONICITY_VIOLATION: 2 evaluator(s) regressed',
      wallSeconds: envelope.wallSeconds,
      degraded: false
    });
    expect(envelope.wallSeconds).toBeGreaterThanOrEqual(0);
  });
});

describe('Scenario: a11y — error summaries name the failure', () => {
  it('when the runner throws an Error, should return a degraded warn envelope naming its message', () => {
    // given: a runner that throws an Error with a message
    // when: dispatchMonotonicImprovement runs
    // then: the warning hint carries the thrown message and the summary names a dispatcher error
    runMock.mockImplementation(() => {
      throw new Error('boom');
    });
    const envelope = dispatchMonotonicImprovement(makeOpts({ sessionId: 'sid-1' }), Date.now());

    expectDegradedWarn(envelope);
    expect(envelope.violations[0]?.hint).toBe('runMonotonicCheck threw: boom');
    expect(envelope.summary).toBe('monotonic-improvement: dispatcher error');
    expect(envelope.wallSeconds).toBeGreaterThanOrEqual(0);
  });

  it('when the runner throws a non-Error value, should stringify it in the hint', () => {
    // given: a runner that throws a string instead of an Error instance
    // when: dispatchMonotonicImprovement runs
    // then: the warning hint contains the stringified thrown value
    runMock.mockImplementation(() => {
      throw 'plain failure';
    });
    const envelope = dispatchMonotonicImprovement(makeOpts({ sessionId: 'sid-1' }), Date.now());

    expectDegradedWarn(envelope);
    expect(envelope.violations[0]?.hint).toBe('runMonotonicCheck threw: plain failure');
    expect(envelope.summary).toBe('monotonic-improvement: dispatcher error');
  });
});
