// tests/unit/services/control/escape-length.test.ts
//
// Unit tests for the escape-length projection: a pure function that measures how
// long a defect survived between the first dispatch of a rid and the first gate
// failure that caught it. The module has no fs, clock, env or network boundary
// and prints nothing, so only the behavior dimension applies.
//
// Dimensions covered:
//   - behavior: which evidence rows produce an escape row, and its four numbers
// Dimensions omitted:
//   - render: the returned rows ARE the behavior; there is no separate
//     serialized output surface to assert.
//   - integration: the module is pure — no boundary to mock.
//   - a11y: no human-visible text or exit code.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { computeEscapeLength, type EscapeLength } from '~/src/services/control/escape-length.js';
import type { GateFact, RidEvidence } from '~/src/services/control/evidence-model.js';

declareDimensions(
  'tests/unit/services/control/escape-length.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the returned rows are the behavior; no separate output surface' },
    { dim: 'integration', reason: 'pure module: no fs/clock/env/network boundary to mock' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

describe('Scenario: behavior — computeEscapeLength', () => {
  it('when a rid failed after two observations, should measure the escape length', () => {
    // given: a rid whose first dispatch precedes two passing gates and its first failure
    // when: computeEscapeLength is called with that evidence and those gate facts
    // then: it yields one row counting the two earlier observations and the wall-clock span
    const evidence: readonly RidEvidence[] = [
      {
        rid: 'rid-1',
        dispatchCount: 2,
        firstDispatchAt: '2026-11-29T00:00:00.000Z',
        lastDispatchAt: '2026-11-29T00:10:00.000Z',
        gatePass: 2,
        gateFail: 1,
        firstFailureAt: '2026-11-29T00:20:00.000Z',
        firstFailureGateId: 'g2',
        tokensBeforeFailure: 30
      }
    ];
    const gates: readonly GateFact[] = [
      { sliceRid: 'rid-1', at: '2026-11-29T00:05:00.000Z', outcome: 'pass', gateId: 'g1' },
      { sliceRid: 'rid-1', at: '2026-11-29T00:15:00.000Z', outcome: 'pass', gateId: 'g1b' },
      { sliceRid: 'rid-1', at: '2026-11-29T00:20:00.000Z', outcome: 'fail', gateId: 'g2' }
    ];

    const rows: readonly EscapeLength[] = computeEscapeLength(evidence, gates);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      rid: 'rid-1',
      introduction: 'rid-first-dispatch',
      observationsBeforeFailure: 2,
      wallClockMs: 1_200_000,
      tokensBeforeFailure: 30,
      firstFailureGateId: 'g2'
    });
  });

  it('when a rid never failed, should emit no row', () => {
    // given: a rid with a first dispatch but no first failure
    // when: computeEscapeLength is called with no gate facts
    // then: it yields no escape row, so the absence is not reported as a zero-length escape
    const evidence: readonly RidEvidence[] = [
      {
        rid: 'rid-2',
        dispatchCount: 1,
        firstDispatchAt: '2026-11-29T00:00:00.000Z',
        lastDispatchAt: '2026-11-29T00:00:00.000Z',
        gatePass: 3,
        gateFail: 0,
        firstFailureAt: null,
        firstFailureGateId: null,
        tokensBeforeFailure: null
      }
    ];

    expect(computeEscapeLength(evidence, [])).toEqual([]);
  });

  it('when the dispatch start is unknown, should not claim a measurement', () => {
    // given: a rid with a first failure but no recorded first dispatch
    // when: computeEscapeLength is called with that evidence and the failing gate
    // then: it yields no row, because a start-less span would be a false positive
    const evidence: readonly RidEvidence[] = [
      {
        rid: 'rid-3',
        dispatchCount: 0,
        firstDispatchAt: null,
        lastDispatchAt: null,
        gatePass: 0,
        gateFail: 1,
        firstFailureAt: '2026-11-29T00:20:00.000Z',
        firstFailureGateId: 'g9',
        tokensBeforeFailure: null
      }
    ];
    const gates: readonly GateFact[] = [
      { sliceRid: 'rid-3', at: '2026-11-29T00:20:00.000Z', outcome: 'fail', gateId: 'g9' }
    ];

    expect(computeEscapeLength(evidence, gates)).toEqual([]);
  });

  it('when another rid observed a gate earlier, should not count it', () => {
    // given: a rid whose window contains one of its own gates and a sibling rid's gate
    // when: computeEscapeLength counts the observations before its first failure
    // then: only its own earlier gate is counted, so a sibling's traffic is not attributed to it
    const evidence: readonly RidEvidence[] = [
      {
        rid: 'rid-4',
        dispatchCount: 1,
        firstDispatchAt: '2026-11-29T00:00:00.000Z',
        lastDispatchAt: '2026-11-29T00:00:00.000Z',
        gatePass: 2,
        gateFail: 1,
        firstFailureAt: '2026-11-29T00:20:00.000Z',
        firstFailureGateId: 'g7',
        tokensBeforeFailure: null
      }
    ];
    const gates: readonly GateFact[] = [
      { sliceRid: 'rid-4', at: '2026-11-29T00:05:00.000Z', outcome: 'pass', gateId: 'g4a' },
      { sliceRid: 'rid-9', at: '2026-11-29T00:07:00.000Z', outcome: 'pass', gateId: 'g9a' },
      { sliceRid: 'rid-4', at: '2026-11-29T00:20:00.000Z', outcome: 'fail', gateId: 'g7' }
    ];

    const rows: readonly EscapeLength[] = computeEscapeLength(evidence, gates);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.observationsBeforeFailure).toBe(1);
  });

  it('when no failure time was recorded, should emit no row even though a failing gate is named', () => {
    // given: a rid that dispatched and carries a failing gate id but no first-failure timestamp
    // when: computeEscapeLength is called with that evidence
    // then: it yields no row, because the end of the window is unknown
    const evidence: readonly RidEvidence[] = [
      {
        rid: 'rid-5',
        dispatchCount: 1,
        firstDispatchAt: '2026-11-29T00:00:00.000Z',
        lastDispatchAt: '2026-11-29T00:00:00.000Z',
        gatePass: 0,
        gateFail: 1,
        firstFailureAt: null,
        firstFailureGateId: 'g5',
        tokensBeforeFailure: null
      }
    ];

    expect(computeEscapeLength(evidence, [])).toEqual([]);
  });

  it('when the failing gate id is unknown, should emit no row even though both times are present', () => {
    // given: a rid with a first dispatch and a first failure but no gate id on the failure
    // when: computeEscapeLength is called with that evidence
    // then: it yields no row, because a failure with no named gate is not a measurement
    const evidence: readonly RidEvidence[] = [
      {
        rid: 'rid-6',
        dispatchCount: 1,
        firstDispatchAt: '2026-11-29T00:00:00.000Z',
        lastDispatchAt: '2026-11-29T00:00:00.000Z',
        gatePass: 0,
        gateFail: 1,
        firstFailureAt: '2026-11-29T00:20:00.000Z',
        firstFailureGateId: null,
        tokensBeforeFailure: null
      }
    ];

    expect(computeEscapeLength(evidence, [])).toEqual([]);
  });
});
