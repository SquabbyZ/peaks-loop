// tests/unit/cli/commands/evolution-propose-preparation.test.ts
//
// The validation half of `peaks evolution propose`: target and delta
// validation, legacy vs measured scoring preconditions, and the measured
// loader's integrity failure.
//
// Dimensions covered: behavior, integration. Render/a11y projections live in
// the sibling `evolution-propose-preparation-payload.test.ts` file.

import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import type { MeasuredProposalEvidence } from '../../../../src/services/evolution/evolution-measured-proposal.js';

declareDimensions(
  'tests/unit/cli/commands/evolution-propose-preparation.test.ts',
  ['behavior', 'integration'],
  [
    {
      dim: 'render',
      reason:
        'input and envelope rendering are covered by evolution-propose-preparation-payload.test.ts'
    },
    {
      dim: 'a11y',
      reason:
        'failure guidance rendering is covered by evolution-propose-preparation-payload.test.ts'
    }
  ]
);

const control = vi.hoisted(() => ({
  calls: [] as Array<{ projectRoot: string; request: Record<string, unknown> }>,
  result: null as unknown,
  error: null as unknown,
  useResult: false
}));

vi.mock(
  '../../../../src/services/evolution/evolution-measured-proposal.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/evolution/evolution-measured-proposal.js')
      >();
    return {
      ...actual,
      loadMeasuredProposalEvidence: (
        projectRoot: string,
        request: Parameters<typeof actual.loadMeasuredProposalEvidence>[1]
      ): ReturnType<typeof actual.loadMeasuredProposalEvidence> => {
        control.calls.push({ projectRoot, request: { ...request } });
        if (control.error !== null) throw control.error;
        if (control.useResult) {
          return control.result as ReturnType<typeof actual.loadMeasuredProposalEvidence>;
        }
        return actual.loadMeasuredProposalEvidence(projectRoot, request);
      }
    };
  }
);

import {
  preparePropose,
  type ProposeOptions,
  type ProposePreparation
} from '../../../../src/cli/commands/evolution-propose-preparation.js';

let ws: TmpWorkspace;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-evolution-prep-');
  control.calls.length = 0;
  control.result = null;
  control.error = null;
  control.useResult = false;
});

afterEach(() => {
  control.calls.length = 0;
  control.result = null;
  control.error = null;
  control.useResult = false;
  cleanupTmpWorkspace();
});

function baseOptions(): ProposeOptions {
  return {
    target: 'loop:loop-a',
    dimension: 'clarity',
    deltaMin: '1.0',
    author: 'author-1'
  };
}

function evidence(): MeasuredProposalEvidence {
  return {
    benchmarkId: 'bench-1',
    beforeScore: 4,
    afterScore: 7,
    beforeHash: 'a'.repeat(64),
    afterHash: 'b'.repeat(64),
    beforePath: '/abs/before.json',
    afterPath: '/abs/after.json',
    pointer: 'benchmark=bench-1;before=aaa;after=bbb',
    beforeSnapshot: { measurement: { marker: 'before' } },
    afterSnapshot: { after_score: 7, measurement: { marker: 'after' } }
  };
}

function failureOf(prep: ProposePreparation): Record<string, unknown> {
  if (prep.ok) throw new Error('expected the preparation to fail');
  return prep.failure as unknown as Record<string, unknown>;
}

function successOf(prep: ProposePreparation): Extract<ProposePreparation, { ok: true }> {
  if (!prep.ok) throw new Error('expected the preparation to succeed');
  return prep;
}

describe('(behavior) target, delta and legacy validation', () => {
  it('when the target flag is malformed or names an unknown kind, should fail before any mode check', () => {
    // given: three malformed target spellings
    // when: preparePropose runs for each
    // then: every call returns EVOLUTION_INVALID_TARGET and the raw target
    for (const target of ['loop', 'no-colon', 'unknown:x', 'loop:']) {
      const failure = failureOf(preparePropose({ ...baseOptions(), target }, ws.path));
      expect(failure['code']).toBe('EVOLUTION_INVALID_TARGET');
      expect((failure['data'] as Record<string, unknown>)['target']).toBe(target);
      expect((failure['nextActions'] as string[]).length).toBe(1);
    }
  });

  it('when delta-min is non-finite or negative, should fail with EVOLUTION_INVALID_DELTA_MIN', () => {
    // given: three invalid delta thresholds
    // when: preparePropose runs for each
    // then: each failure carries the raw delta value
    for (const deltaMin of ['abc', '-1', 'Infinity']) {
      const failure = failureOf(preparePropose({ ...baseOptions(), deltaMin }, ws.path));
      expect(failure['code']).toBe('EVOLUTION_INVALID_DELTA_MIN');
      expect((failure['data'] as Record<string, unknown>)['deltaMin']).toBe(deltaMin);
    }
  });

  it('when legacy scores are valid, should return the parsed values with the zero threshold allowed', () => {
    // given: loop target, zero delta-min and in-range before/after scores
    // when: preparePropose runs in legacy mode
    // then: the preparation succeeds without calling the measured loader
    control.useResult = true;
    control.result = evidence();
    const options: ProposeOptions = {
      ...baseOptions(),
      target: 'bee:42',
      beforeScore: '2',
      afterScore: '5.5',
      deltaMin: '0'
    };
    const prep = successOf(preparePropose(options, ws.path));
    expect(prep.target).toEqual({ kind: 'bee', id: '42' });
    expect(prep.before).toBe(2);
    expect(prep.after).toBe(5.5);
    expect(prep.deltaMin).toBe(0);
    expect('measurement' in prep).toBe(false);
    expect(control.calls).toEqual([]);
  });

  it('when legacy before-score is missing or out of range, should name the raw value', () => {
    // given: an omitted before score and an over-range value
    // when: preparePropose runs twice in legacy mode
    // then: both failures are EVOLUTION_INVALID_BEFORE_SCORE with the raw input
    const missing: ProposeOptions = { ...baseOptions(), afterScore: '5' };
    const missingFailure = failureOf(preparePropose(missing, ws.path));
    expect(missingFailure['code']).toBe('EVOLUTION_INVALID_BEFORE_SCORE');
    expect((missingFailure['data'] as Record<string, unknown>)['beforeScore']).toBe('missing');
    const outOfRange: ProposeOptions = {
      ...baseOptions(),
      beforeScore: '-1',
      afterScore: '5'
    };
    const rangeFailure = failureOf(preparePropose(outOfRange, ws.path));
    expect(rangeFailure['code']).toBe('EVOLUTION_INVALID_BEFORE_SCORE');
    expect((rangeFailure['data'] as Record<string, unknown>)['beforeScore']).toBe('-1');
  });

  it('when legacy after-score is missing or out of range, should name the raw value', () => {
    // given: an omitted after score and an over-range value with a valid before score
    // when: preparePropose runs twice in legacy mode
    // then: both failures are EVOLUTION_INVALID_AFTER_SCORE with the raw input
    const missing: ProposeOptions = { ...baseOptions(), beforeScore: '3' };
    const missingFailure = failureOf(preparePropose(missing, ws.path));
    expect(missingFailure['code']).toBe('EVOLUTION_INVALID_AFTER_SCORE');
    expect((missingFailure['data'] as Record<string, unknown>)['afterScore']).toBe('missing');
    const outOfRange: ProposeOptions = {
      ...baseOptions(),
      beforeScore: '3',
      afterScore: '11'
    };
    const rangeFailure = failureOf(preparePropose(outOfRange, ws.path));
    expect(rangeFailure['code']).toBe('EVOLUTION_INVALID_AFTER_SCORE');
    expect((rangeFailure['data'] as Record<string, unknown>)['afterScore']).toBe('11');
  });

  it('when measurement flags are passed without --benchmark, should fail with the measurement hint', () => {
    // given: legacy options carrying after-measurement and before-measurement
    // when: preparePropose runs for each
    // then: both reject with EVOLUTION_MEASUREMENT_INVALID naming --benchmark
    for (const flag of ['afterMeasurement', 'beforeMeasurement'] as const) {
      const options: ProposeOptions = { ...baseOptions(), [flag]: 'measure.json' };
      const failure = failureOf(preparePropose(options, ws.path));
      expect(failure['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
      expect(String(failure['message'])).toContain('require --benchmark <id>');
    }
  });

  it('when the target kind is policy in legacy mode, should require measured scores', () => {
    // given: a policy target with no benchmark
    // when: preparePropose runs in legacy mode
    // then: the failure is EVOLUTION_POLICY_REQUIRES_MEASUREMENT with the target named
    const options: ProposeOptions = {
      ...baseOptions(),
      target: 'policy:rd-dispatch',
      beforeScore: '2',
      afterScore: '5'
    };
    const failure = failureOf(preparePropose(options, ws.path));
    expect(failure['code']).toBe('EVOLUTION_POLICY_REQUIRES_MEASUREMENT');
    expect((failure['data'] as Record<string, unknown>)['target']).toBe('policy:rd-dispatch');
  });
});

describe('(integration) measured-mode preconditions and loader boundary', () => {
  it('when manual scores are combined with a benchmark, should refuse before loading evidence', () => {
    // given: benchmark mode with a before score and with an after score
    // when: preparePropose runs for each
    // then: both are refused as EVOLUTION_MANUAL_SCORE_REFUSED and the loader is untouched
    const withBefore: ProposeOptions = {
      ...baseOptions(),
      benchmark: 'bench-1',
      afterMeasurement: 'after.json',
      beforeScore: '2'
    };
    const withAfter: ProposeOptions = {
      ...baseOptions(),
      benchmark: 'bench-1',
      afterMeasurement: 'after.json',
      afterScore: '5'
    };
    const beforeFailure = failureOf(preparePropose(withBefore, ws.path));
    expect(beforeFailure['code']).toBe('EVOLUTION_MANUAL_SCORE_REFUSED');
    expect((beforeFailure['data'] as Record<string, unknown>)['benchmark']).toBe('bench-1');
    const afterFailure = failureOf(preparePropose(withAfter, ws.path));
    expect(afterFailure['code']).toBe('EVOLUTION_MANUAL_SCORE_REFUSED');
    expect(control.calls).toEqual([]);
  });

  it('when a brief pointer accompanies a benchmark, should reject the option combination', () => {
    // given: measured mode with both --benchmark and --brief-pointer
    // when: preparePropose runs
    // then: the failure is EVOLUTION_MEASUREMENT_INVALID naming --brief-pointer
    const options: ProposeOptions = {
      ...baseOptions(),
      benchmark: 'bench-1',
      afterMeasurement: 'after.json',
      briefPointer: 'brief.md'
    };
    const failure = failureOf(preparePropose(options, ws.path));
    expect(failure['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
    expect(String(failure['message'])).toContain('--brief-pointer cannot be combined');
    expect(control.calls).toEqual([]);
  });

  it('when a benchmark lacks an after-measurement path, should reject with the required-flag hint', () => {
    // given: measured mode without --after-measurement
    // when: preparePropose runs
    // then: the failure names --after-measurement and no loader call is made
    const options: ProposeOptions = { ...baseOptions(), benchmark: 'bench-1' };
    const failure = failureOf(preparePropose(options, ws.path));
    expect(failure['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
    expect(String(failure['message'])).toContain('--benchmark requires --after-measurement');
    expect(control.calls).toEqual([]);
  });

  it('when the measured evidence loads, should return its scores and pass the optional before path', () => {
    // given: the loader returning measured evidence and both measurement paths
    // when: preparePropose runs in measured mode
    // then: the request carries both paths and the preparation returns the evidence scores
    const fixture = evidence();
    control.useResult = true;
    control.result = fixture;
    const options: ProposeOptions = {
      ...baseOptions(),
      benchmark: 'bench-1',
      afterMeasurement: '/abs/after.json',
      beforeMeasurement: '/abs/before.json',
      deltaMin: '2.5'
    };
    const prep = successOf(preparePropose(options, ws.path));
    expect(prep.before).toBe(4);
    expect(prep.after).toBe(7);
    expect(prep.deltaMin).toBe(2.5);
    expect(prep.measurement).toEqual(fixture);
    expect(control.calls).toEqual([
      {
        projectRoot: ws.path,
        request: {
          benchmarkId: 'bench-1',
          afterMeasurementPath: '/abs/after.json',
          beforeMeasurementPath: '/abs/before.json'
        }
      }
    ]);
  });

  it('when before-measurement is omitted, should send only the after path to the loader', () => {
    // given: measured mode without --before-measurement
    // when: preparePropose runs
    // then: the loader request omits beforeMeasurementPath and still succeeds
    control.useResult = true;
    control.result = evidence();
    const options: ProposeOptions = {
      ...baseOptions(),
      benchmark: 'bench-1',
      afterMeasurement: '/abs/after.json'
    };
    successOf(preparePropose(options, ws.path));
    expect(control.calls).toHaveLength(1);
    expect(control.calls[0]?.request).toEqual({
      benchmarkId: 'bench-1',
      afterMeasurementPath: '/abs/after.json'
    });
    expect('beforeMeasurementPath' in (control.calls[0]?.request ?? {})).toBe(false);
  });

  it('when the real loader finds no benchmark, should surface its integrity failure findings', () => {
    // given: no frozen benchmark artifact exists in the workspace
    // when: preparePropose runs in measured mode through the real loader
    // then: the EvolutionIntegrityError becomes an EVOLUTION_BENCHMARK_NOT_FOUND failure
    const options: ProposeOptions = {
      ...baseOptions(),
      benchmark: 'missing-benchmark',
      afterMeasurement: join(ws.path, 'after.json')
    };
    const failure = failureOf(preparePropose(options, ws.path));
    expect(failure['ok']).toBe(false);
    expect(failure['code']).toBe('EVOLUTION_BENCHMARK_NOT_FOUND');
    expect(String(failure['message'])).toContain('no benchmark artifact');
    expect((failure['data'] as { findings: unknown[] }).findings).toHaveLength(1);
    expect((failure['nextActions'] as string[]).length).toBe(1);
  });

  it('when the loader throws a non-integrity error, should rethrow it', () => {
    // given: the loader throwing a plain Error
    // when: preparePropose runs in measured mode
    // then: the error escapes unchanged rather than becoming a failure envelope
    control.error = new Error('unexpected loader boom');
    const options: ProposeOptions = {
      ...baseOptions(),
      benchmark: 'bench-1',
      afterMeasurement: 'after.json'
    };
    expect(() => preparePropose(options, ws.path)).toThrow('unexpected loader boom');
  });
});
