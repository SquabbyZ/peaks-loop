// tests/unit/services/code/compact-event-settle-attribution.test.ts
//
// The harness-reported trigger and session id, and attribution of the event to
// the session it names. Split out of compact-event-settle.test.ts (5.0.8);
// every case is moved verbatim.
//
// Dimensions covered: behavior (read or refuse), integration (a payload naming
// another session). Omitted: render (no rendered output), a11y (no
// human-visible text in this path).

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  readSessionIdFromHookPayload,
  readTriggerFromHookPayload,
  settleCompactFromHarnessEvent,
  type PostCompactMeasurement
} from '~/src/services/code/compact-event-settle';
import { readCompactLifecycle } from '~/src/services/compact-statusline/compact-lifecycle-store';
import {
  cleanupProjects,
  makeProject,
  openRun,
  readHistory
} from './_compact-event-settle-helpers.js';

declareDimensions(
  'tests/unit/services/code/compact-event-settle-attribution.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the settle path has no rendered output' },
    { dim: 'a11y', reason: 'no human-visible text in this path' }
  ]
);

afterEach(cleanupProjects);

describe('the harness-reported trigger', () => {
  it('when the payload carries a documented value, should read it', () => {
    // given: a payload carrying each documented trigger value
    // when:  the reader is asked for the trigger
    // then:  the documented value is returned
    expect(readTriggerFromHookPayload({ trigger: 'manual' })).toBe('manual');
    expect(readTriggerFromHookPayload({ trigger: 'auto' })).toBe('auto');
  });

  it('when the payload does not carry one, should say so rather than guess', () => {
    // given: payloads with no documented trigger value
    // when:  the reader is asked for the trigger
    // then:  nothing is returned rather than a default
    //        `PostCompact`'s schema is truncated in the retrievable docs, so every one
    //        of these is an EXPECTED input. The one thing none of them may do is
    //        resolve to a value: "has this machine ever auto-compacted?" is the
    //        question the column exists for, and a default answers it falsely.
    expect(readTriggerFromHookPayload({})).toBeUndefined();
    expect(readTriggerFromHookPayload({ trigger: 'AUTO' })).toBeUndefined();
    expect(readTriggerFromHookPayload({ trigger: null })).toBeUndefined();
    expect(readTriggerFromHookPayload({ trigger: 1 })).toBeUndefined();
    expect(readTriggerFromHookPayload({ trigger: ['auto'] })).toBeUndefined();
    expect(readTriggerFromHookPayload(null)).toBeUndefined();
    expect(readTriggerFromHookPayload('auto')).toBeUndefined();
    expect(readTriggerFromHookPayload(undefined)).toBeUndefined();
  });
});

describe('B — attribution to the session the payload names', () => {
  /** The harness session id this project's own binding resolves to. */
  const OWN_ENV: NodeJS.ProcessEnv = { PEAKS_OUTER_SESSION_ID: 'harness-session-ours' };
  const drop = (): PostCompactMeasurement => ({
    ratio: 0.04,
    ide: 'claude-code',
    windowTokens: null,
    windowSource: null
  });

  it('when the payload names a different harness session, should leave this run alone', () => {
    // given: an open run and a payload naming someone else
    // when:  the event arrives
    // then:  it is refused as an attribution problem, not reported as an absence
    //        A `PostCompact` for another session is not evidence about this project's
    //        run; settling it would close a run the event says nothing about, and file
    //        the row as `main` — the attribution the schema has a `'sub-agent'` value
    //        for precisely because the distinction is real.
    const root = makeProject();
    const sid = '2026-09-13-session-settle-b1';
    openRun(root, sid, 0.92);
    const result = settleCompactFromHarnessEvent({
      projectRoot: root,
      sessionId: sid,
      trigger: 'auto',
      env: OWN_ENV,
      hookSessionId: 'harness-session-theirs',
      measure: drop
    });
    expect(result).toEqual({ settled: false, reason: 'different-session' });
    expect(readHistory(root, sid)).toEqual([]);
    const read = readCompactLifecycle({
      projectRoot: root,
      sessionId: sid,
      nowMs: Date.now(),
      staleAfterMs: 60_000
    });
    if (read.kind !== 'valid') throw new Error(`expected a valid record, got ${read.kind}`);
    expect(read.record.stage).toBe('compacting');
  });

  it('when the payload names this session, should settle it — the control', () => {
    // given: an open run and a payload naming this project's session
    // when:  the event arrives
    // then:  it settles and the row is written, as it is with no field at all
    //        The falsification of the case above: the SAME setup with the payload
    //        naming our own session must settle, so "nothing happened" there is the
    //        guard talking rather than a path that never settles anything.
    const root = makeProject();
    const sid = '2026-09-13-session-settle-b2';
    openRun(root, sid, 0.92);
    const result = settleCompactFromHarnessEvent({
      projectRoot: root,
      sessionId: sid,
      trigger: 'auto',
      env: OWN_ENV,
      hookSessionId: 'harness-session-ours',
      measure: drop
    });
    expect(result.settled).toBe(true);
    expect(readHistory(root, sid)).toHaveLength(1);
  });

  it('when this project has no harness session id to compare against, should not refuse', () => {
    // given: an open run, a payload that names a session, and nothing on our
    //        side to check the name against
    // when:  the event arrives
    // then:  it settles — an uncheckable name is not evidence of a mismatch
    //        The asymmetry that keeps the guard from becoming the very thing this
    //        slice exists to delete — a hook that silently never settles anything. An
    //        id we cannot resolve on our own side is not a mismatch.
    const root = makeProject();
    const sid = '2026-09-13-session-settle-b3';
    openRun(root, sid, 0.92);
    const result = settleCompactFromHarnessEvent({
      projectRoot: root,
      sessionId: sid,
      trigger: 'auto',
      env: {},
      hookSessionId: 'harness-session-theirs',
      measure: drop
    });
    expect(result.settled).toBe(true);
    expect(readHistory(root, sid)).toHaveLength(1);
  });
});

describe('the harness-reported session id', () => {
  it('when the payload carries one, should read it; otherwise say nothing', () => {
    // given: payloads carrying and not carrying a session id
    // when:  the reader is asked for the session id
    // then:  only a documented string is returned
    //        Same contract as the trigger reader: a payload without the field is an
    //        EXPECTED input (the schema is truncated in the retrievable docs), and
    //        every non-string shape resolves to "not reported" rather than to a value.
    expect(readSessionIdFromHookPayload({ session_id: 'abc' })).toBe('abc');
    expect(readSessionIdFromHookPayload({})).toBeUndefined();
    expect(readSessionIdFromHookPayload({ session_id: '' })).toBeUndefined();
    expect(readSessionIdFromHookPayload({ session_id: 7 })).toBeUndefined();
    expect(readSessionIdFromHookPayload({ session_id: null })).toBeUndefined();
    expect(readSessionIdFromHookPayload({ session_id: ['abc'] })).toBeUndefined();
    expect(readSessionIdFromHookPayload(['abc'])).toBeUndefined();
    expect(readSessionIdFromHookPayload(null)).toBeUndefined();
    expect(readSessionIdFromHookPayload('abc')).toBeUndefined();
  });
});
