// tests/unit/services/observability/observability-service-contract.test.ts
//
// The emit/read contract of `observability-service.ts`, branch by branch: every
// category helper the module exports (`lease`, `cycle`, `token-usage`,
// `monotonic-trigger`, `dispatch`), the three failure reasons
// `emitObservabilityEvent` can return (`invalid-session-id`, `invalid-schema`,
// `write-failed`), the reader's forward-compat skips, and the schema guard. It
// also pins the event-detail readers `aggregation-helpers.ts` exposes.
//
// WHY THE EVENTS ARE READ BACK FROM DISK. The emit is fire-and-forget: its
// only honest witness is the line it appended to the session's metrics file.
// A mock would prove that the mock was called.
//
// Dimensions covered:
//   - behavior: the value each helper returns or records, and the failure reasons
//   - integration: the real JSONL store over a throwaway root — write, read back
// Dimensions omitted:
//   - render: the events are machine records; this file renders no surface.
//   - a11y: the module emits no human-visible text or exit code.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  artifactRole,
  dispatchRid,
  durationMsBetween,
  isSliceTransition,
  readAllSessionEvents,
  readSessionEvents,
  transitionTo
} from '~/src/services/observability/aggregation-helpers.js';
import { metricsDirPath, metricsFilePath } from '~/src/services/observability/jsonl-store.js';
import {
  emitCycleEvent,
  emitDispatchEvent,
  emitLeaseEvent,
  emitMonotonicTriggerEvent,
  emitObservabilityEvent,
  emitTokenUsageEvent,
  isCurrentSchemaVersion,
  readObservabilityEvents,
  type ObservabilityEvent
} from '~/src/services/observability/observability-service.js';

declareDimensions(
  'tests/unit/services/observability/observability-service-contract.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the events are machine records; this file renders no surface' },
    { dim: 'a11y', reason: 'the module emits no human-visible text or exit code' }
  ]
);

const SID = '2026-11-29-session-contract';
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

/** A throwaway project root; every emit and read below is scoped to it. */
function projectRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-obs-contract-'));
  roots.push(root);
  return root;
}

/** A schema-valid event; override one field to probe a branch. */
function validEvent(overrides: Partial<ObservabilityEvent> = {}): ObservabilityEvent {
  return {
    schemaVersion: 1,
    ts: '2026-11-29T00:00:00.000Z',
    sessionId: SID,
    category: 'dispatch',
    detail: {},
    ...overrides
  };
}

describe('Scenario: integration — the emitter records what it can and fails softly', () => {
  it('when a valid event is emitted, should append it and name the metrics path', () => {
    // given: a throwaway root and a schema-valid dispatch event
    // when: it is emitted
    // then: the result names the metrics path, and reading the session back returns the event
    const root = projectRoot();
    const event = validEvent();
    const result = emitObservabilityEvent(event, { projectRoot: root });
    expect(result.written).toBe(true);
    expect(result.path).toBe(metricsFilePath(root, SID));
    expect(result.reason).toBeUndefined();
    expect(readObservabilityEvents(root, SID)).toEqual([event]);
  });

  it('when the session id is not a single path segment, should refuse with no path', () => {
    // given: a session id that names a directory outside the session axis
    // when: an otherwise valid event is emitted for it
    // then: the refusal is a value, and there is no path to report
    const root = projectRoot();
    const result = emitObservabilityEvent(validEvent({ sessionId: '../../escape' }), {
      projectRoot: root
    });
    expect(result).toEqual({ written: false, path: '', reason: 'invalid-session-id' });
  });

  it('when the event fails the schema, should refuse and name the path it would use', () => {
    // given: an event whose category is outside the vocabulary
    // when: it is emitted
    // then: the schema refusal is a value, and the path still names the metrics file
    const root = projectRoot();
    const result = emitObservabilityEvent(validEvent({ category: 'nope' as never }), {
      projectRoot: root
    });
    expect(result.written).toBe(false);
    expect(result.reason).toBe('invalid-schema');
    expect(result.path).toBe(metricsFilePath(root, SID));
  });

  it('when the metrics path cannot be written, should report write-failed instead of throwing', () => {
    // given: a metrics path occupied by a FILE, so the append cannot open it
    // when: a valid event is emitted
    // then: the failure is a value — written is false and the reason says why
    const root = projectRoot();
    const metricsDir = metricsDirPath(root, SID);
    mkdirSync(dirname(metricsDir), { recursive: true });
    writeFileSync(metricsDir, 'not a directory', 'utf8');
    const result = emitObservabilityEvent(validEvent(), { projectRoot: root });
    expect(result.written).toBe(false);
    expect(result.reason).toBe('write-failed');
    expect(result.path).toBe(metricsFilePath(root, SID));
  });

  it('when the metrics file has malformed and unknown-schema lines, should skip both', () => {
    // given: a metrics file whose middle lines are not current-schema events
    // when: the session is read back
    // then: only the valid line survives, and the malformed ones are not thrown
    const root = projectRoot();
    const event = validEvent();
    const path = metricsFilePath(root, SID);
    mkdirSync(dirname(path), { recursive: true });
    const lines = [
      JSON.stringify(event),
      'this is not json',
      JSON.stringify({ ...validEvent(), category: 'nope' }),
      ''
    ];
    writeFileSync(path, lines.join('\n'), 'utf8');
    expect(readObservabilityEvents(root, SID)).toEqual([event]);
  });

  it('when the session has no metrics file, should return no events', () => {
    // given: a session id that resolves but has never written a metrics file
    // when: it is read back
    // then: the answer is an empty list, not a throw
    const root = projectRoot();
    expect(readObservabilityEvents(root, SID)).toEqual([]);
  });

  it('when a lease event names its rid, role and reason, should record all three', () => {
    // given: a lease event carrying every optional detail field
    // when: it is emitted
    // then: each field is on the recorded detail
    const root = projectRoot();
    const result = emitLeaseEvent({
      projectRoot: root,
      sessionId: SID,
      kind: 'spawn',
      leaseId: 'lease-1',
      rid: 'rid-1',
      role: 'rd',
      reason: 'worktree isolated'
    });
    expect(result.written).toBe(true);
    const [event] = readObservabilityEvents(root, SID);
    expect(event?.category).toBe('lease');
    expect(event?.detail).toEqual({
      kind: 'spawn',
      leaseId: 'lease-1',
      rid: 'rid-1',
      role: 'rd',
      reason: 'worktree isolated'
    });
  });

  it('when a lease event names only its kind and lease, should record no other field', () => {
    // given: a lease event with no optional fields
    // when: it is emitted
    // then: the recorded detail is exactly the two fields it was given
    const root = projectRoot();
    emitLeaseEvent({
      projectRoot: root,
      sessionId: SID,
      kind: 'gc',
      leaseId: 'lease-2'
    });
    const [event] = readObservabilityEvents(root, SID);
    expect(event?.detail).toStrictEqual({ kind: 'gc', leaseId: 'lease-2' });
  });

  it('when a cycle event is emitted, should record its cycle number and status', () => {
    // given: a completed cycle
    // when: it is emitted
    // then: the recorded category and detail carry the cycle and its status
    const root = projectRoot();
    emitCycleEvent({ projectRoot: root, sessionId: SID, cycle: 3, status: 'completed' });
    const [event] = readObservabilityEvents(root, SID);
    expect(event?.category).toBe('cycle');
    expect(event?.detail).toEqual({ cycle: 3, status: 'completed' });
  });

  it('when a monotonic-trigger event is emitted, should record its report and action', () => {
    // given: a blocking monotonic report
    // when: it is emitted
    // then: the recorded category and detail carry the report and the action
    const root = projectRoot();
    emitMonotonicTriggerEvent({
      projectRoot: root,
      sessionId: SID,
      report: 'block',
      action: 'dispatch-guard'
    });
    const [event] = readObservabilityEvents(root, SID);
    expect(event?.category).toBe('monotonic-trigger');
    expect(event?.detail).toEqual({ report: 'block', action: 'dispatch-guard' });
  });

  it('when token usage is emitted, should sum the counts and keep the source', () => {
    // given: a provider-reported input and output count
    // when: the token-usage event is emitted
    // then: the total is their sum, and both counts and the source are recorded
    const root = projectRoot();
    emitTokenUsageEvent({
      projectRoot: root,
      sessionId: SID,
      inputTokens: 120,
      outputTokens: 30,
      source: 'provider'
    });
    const [event] = readObservabilityEvents(root, SID);
    expect(event?.category).toBe('token-usage');
    expect(event?.detail).toEqual({
      inputTokens: 120,
      outputTokens: 30,
      totalTokens: 150,
      source: 'provider'
    });
  });

  it('when a negative token count is reported, should clamp it at zero', () => {
    // given: one negative count and one positive count
    // when: the token-usage event is emitted
    // then: the negative side contributes zero, so the total is the positive side
    const root = projectRoot();
    emitTokenUsageEvent({
      projectRoot: root,
      sessionId: SID,
      inputTokens: -5,
      outputTokens: 10,
      source: 'estimated'
    });
    const [event] = readObservabilityEvents(root, SID);
    expect(event?.detail['totalTokens']).toBe(10);
    expect(event?.detail['source']).toBe('estimated');
  });

  it('when a dispatch event names a rid, should store it at the top level', () => {
    // given: a dispatch event for a slice, with an explicit status
    // when: it is emitted
    // then: the top-level sliceRid is the rid, and the status is the one given
    const root = projectRoot();
    emitDispatchEvent({
      projectRoot: root,
      sessionId: SID,
      role: 'qa',
      status: 'running',
      rid: 'rid-7'
    });
    const [event] = readObservabilityEvents(root, SID);
    expect(event?.category).toBe('dispatch');
    expect(event?.sliceRid).toBe('rid-7');
    expect(event?.detail).toEqual({ status: 'running' });
  });

  it('when a dispatch event names no rid, should default its status to done', () => {
    // given: a dispatch event with neither a rid nor a status
    // when: it is emitted
    // then: the event carries no sliceRid, and the status is the default
    const root = projectRoot();
    emitDispatchEvent({ projectRoot: root, sessionId: SID, role: 'rd' });
    const [event] = readObservabilityEvents(root, SID);
    expect(event?.sliceRid).toBeUndefined();
    expect(event?.detail).toEqual({ status: 'done' });
  });
});

describe('Scenario: behavior — the schema guard and the detail readers', () => {
  it('when the record matches the current schema, should answer true and otherwise false', () => {
    // given: one current event and three records that are not current events
    // when: each is handed to the schema guard
    // then: only the current one passes
    expect(isCurrentSchemaVersion(validEvent())).toBe(true);
    expect(isCurrentSchemaVersion({ ...validEvent(), schemaVersion: 2 })).toBe(false);
    expect(isCurrentSchemaVersion({ ...validEvent(), category: 'nope' })).toBe(false);
    expect(isCurrentSchemaVersion(null)).toBe(false);
  });

  it('when a transition event carries a slice rid, should recognise it and otherwise not', () => {
    // given: a slice-transition event with a rid, a dispatch event, and a transition without a rid
    // when: each is tested
    // then: only the transition that names its slice is recognised
    expect(isSliceTransition(validEvent({ category: 'slice-transition', sliceRid: 'rid-1' }))).toBe(
      true
    );
    expect(isSliceTransition(validEvent({ category: 'dispatch', sliceRid: 'rid-1' }))).toBe(false);
    expect(isSliceTransition(validEvent({ category: 'slice-transition' }))).toBe(false);
  });

  it('when the detail names an artifact role, should return it and otherwise an empty string', () => {
    // given: one event whose detail carries a role, one whose role is not a string, one with none
    // when: the role is read
    // then: only the string role surfaces; every other shape becomes the empty string
    expect(artifactRole(validEvent({ detail: { artifactRole: 'qa' } }))).toBe('qa');
    expect(artifactRole(validEvent({ detail: { artifactRole: 7 } }))).toBe('');
    expect(artifactRole(validEvent())).toBe('');
  });

  it('when the detail names a transition target, should return it and otherwise null', () => {
    // given: one event naming a target, one whose target is not a string, one with none
    // when: the target is read
    // then: only the string target surfaces; every other shape becomes null
    expect(transitionTo(validEvent({ detail: { to: 'qa-handoff' } }))).toBe('qa-handoff');
    expect(transitionTo(validEvent({ detail: { to: 9 } }))).toBeNull();
    expect(transitionTo(validEvent())).toBeNull();
  });

  it('when two instants are compared, should report the gap and clamp non-answers to zero', () => {
    // given: a forward pair, a reversed pair, and pairs with an unparsable side
    // when: the difference is computed
    // then: the forward gap is exact, and every unusable pair reports zero
    expect(durationMsBetween('2026-11-29T00:00:00.000Z', '2026-11-29T00:00:01.500Z')).toBe(1500);
    expect(durationMsBetween('2026-11-29T00:00:01.500Z', '2026-11-29T00:00:00.000Z')).toBe(0);
    expect(durationMsBetween('not-a-date', '2026-11-29T00:00:00.000Z')).toBe(0);
    expect(durationMsBetween('2026-11-29T00:00:00.000Z', 'not-a-date')).toBe(0);
  });

  it('when an event is not a dispatch, should attribute no dispatch rid', () => {
    // given: a lease event that carries a sliceRid
    // when: the dispatch rid is read
    // then: only dispatch events attribute, so the answer is null
    expect(dispatchRid(validEvent({ category: 'lease', sliceRid: 'rid-1' }))).toBeNull();
  });

  it('when a dispatch names both a top-level rid and a requestId, should prefer the top level', () => {
    // given: a dispatch event whose detail also names a requestId
    // when: the dispatch rid is read
    // then: the top-level sliceRid wins over the fallback
    expect(
      dispatchRid(
        validEvent({
          category: 'dispatch',
          sliceRid: 'rid-top',
          detail: { requestId: 'rid-legacy' }
        })
      )
    ).toBe('rid-top');
  });

  it('when a dispatch names no string requestId and no slice, should return null', () => {
    // given: dispatch events whose requestId is a number, and one with no fallback at all
    // when: the dispatch rid is read
    // then: neither is attributable
    expect(dispatchRid(validEvent({ category: 'dispatch', detail: { requestId: 7 } }))).toBeNull();
    expect(dispatchRid(validEvent({ category: 'dispatch' }))).toBeNull();
  });

  it('when several sessions hold events, should merge them in timestamp order', () => {
    // given: two sessions whose directory order is the reverse of their event timestamps
    // when: every session is read at once
    // then: the merged list is ordered by the event timestamps, not by session directory
    const root = projectRoot();
    emitObservabilityEvent(
      validEvent({ sessionId: '2026-11-29-session-aaa', ts: '2026-11-29T00:00:05.000Z' }),
      { projectRoot: root }
    );
    emitObservabilityEvent(
      validEvent({ sessionId: '2026-11-29-session-zzz', ts: '2026-11-29T00:00:01.000Z' }),
      { projectRoot: root }
    );
    expect(readAllSessionEvents(root).map((event) => event.ts)).toEqual([
      '2026-11-29T00:00:01.000Z',
      '2026-11-29T00:00:05.000Z'
    ]);
  });

  it('when one session is read, should return only that session', () => {
    // given: two sessions with one event each
    // when: one session is read by id
    // then: only that session's event comes back
    const root = projectRoot();
    emitObservabilityEvent(validEvent({ sessionId: '2026-11-29-session-a' }), {
      projectRoot: root
    });
    emitObservabilityEvent(validEvent({ sessionId: '2026-11-29-session-b' }), {
      projectRoot: root
    });
    expect(readSessionEvents(root, '2026-11-29-session-b')).toHaveLength(1);
    expect(readSessionEvents(root, '2026-11-29-session-b')[0]?.sessionId).toBe(
      '2026-11-29-session-b'
    );
  });
});
