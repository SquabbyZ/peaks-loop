// tests/unit/services/observability/dispatch-slice-attribution.test.ts
//
// Unit tests for attributing a `dispatch` observability event to the slice it
// belongs to: the top-level `sliceRid` the emitter writes, the fallback to
// `detail.requestId` that keeps legacy dispatches attributable, and the fact
// that attribution stays inside the session that emitted it.
//
// Dimensions covered:
//   - behavior: dispatchRid over an in-memory event literal
//   - integration: the real emit write and read path over a throwaway root
// Dimensions omitted:
//   - render: the reader returns a bare string or null, not an output surface.
//   - a11y: no human-visible text or exit code.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { dispatchRid } from '~/src/services/observability/aggregation-helpers.js';
import {
  emitDispatchEvent,
  readObservabilityEvents,
  type ObservabilityEvent
} from '~/src/services/observability/observability-service.js';

declareDimensions(
  'tests/unit/services/observability/dispatch-slice-attribution.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the reader returns a bare string or null, not an output surface' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

/** A throwaway project root; the emitter writes its metrics under it. */
function projectRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-obs-'));
  roots.push(root);
  return root;
}

describe('Scenario: integration — a dispatch event is attributable to its slice', () => {
  it('when a dispatch is emitted with a rid, should store it as a top-level sliceRid', () => {
    // given: a throwaway project root and a session
    // when: a dispatch event is emitted carrying rid-9
    // then: the stored event holds the rid at the top level, and dispatchRid reads it
    const root = projectRoot();
    const sessionId = '2026-11-29-session-test';
    const result = emitDispatchEvent({
      projectRoot: root,
      sessionId,
      role: 'rd',
      status: 'done',
      rid: 'rid-9'
    });
    expect(result.written).toBe(true);
    const events = readObservabilityEvents(root, sessionId);
    expect(events).toHaveLength(1);
    expect(events[0]?.sliceRid).toBe('rid-9');
    expect(events.map(dispatchRid)).toEqual(['rid-9']);
  });

  it('when two sessions dispatch different rids, should attribute each event to its own session', () => {
    // given: one project root shared by two sessions
    // when: each session emits a dispatch for a different rid
    // then: each session reads back only its own rid — no cross-session merge
    const root = projectRoot();
    emitDispatchEvent({
      projectRoot: root,
      sessionId: '2026-11-29-session-a',
      role: 'rd',
      status: 'done',
      rid: 'rid-a'
    });
    emitDispatchEvent({
      projectRoot: root,
      sessionId: '2026-11-29-session-b',
      role: 'rd',
      status: 'done',
      rid: 'rid-b'
    });
    const a = readObservabilityEvents(root, '2026-11-29-session-a').map(dispatchRid);
    const b = readObservabilityEvents(root, '2026-11-29-session-b').map(dispatchRid);
    expect(a).toEqual(['rid-a']);
    expect(b).toEqual(['rid-b']);
  });
});

describe('Scenario: behavior — a legacy dispatch stays attributable', () => {
  it('when a dispatch event has no role and only a detail.requestId, should fall back to it', () => {
    // given: a hand-built dispatch event with no role and no top-level sliceRid
    // when: dispatchRid is called on it
    // then: it returns the detail.requestId the real dispatch site writes
    const event: ObservabilityEvent = {
      schemaVersion: 1,
      ts: '2026-11-29T00:00:00.000Z',
      sessionId: '2026-11-29-session-test',
      category: 'dispatch',
      detail: { requestId: 'rid-11', status: 'done' }
    };
    expect(dispatchRid(event)).toBe('rid-11');
  });
});
