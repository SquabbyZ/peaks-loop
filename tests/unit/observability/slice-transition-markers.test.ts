// tests/unit/observability/slice-transition-markers.test.ts
//
// WHY THIS FILE EXISTS. The two `slice-transition` emitters write different
// detail shapes; the marker is what lets a reader tell a prerequisite CHECK
// from a state MOVE without inferring it from whether `prereqOk` happens to
// be present. This file reads both events back off disk and pins the marker,
// so the projection's measured/unmeasured split rests on a recorded fact.
//
// Dimensions:
//   - behavior:    the marker value each emitter records
//   - integration: the real emitters writing a session metrics file
//   - render:      OMITTED — the event is a machine record
//   - a11y:        OMITTED — no operator-facing message originates here

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { emitPrereqTransitionEvent } from '~/src/services/artifacts/prerequisite-transition-event.js';
import { transitionRequestArtifact } from '~/src/services/artifacts/request-artifact-service.js';
import {
  readObservabilityEvents,
  type ObservabilityEvent
} from '~/src/services/observability/observability-service.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../_setup/tmp-workspace.js';

declareDimensions(
  'tests/unit/observability/slice-transition-markers.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the event is a machine record; it renders no surface' },
    { dim: 'a11y', reason: 'no human-visible message originates here' }
  ]
);

const SESSION_ID = '2026-12-02-session-markers';
const RID = '2026-12-02-marker-fixture';
const ws = withTmpWorkspacePerTest('peaks-transition-markers-');

function seedRdArtifact(root: string): void {
  const path = join(root, '.peaks', '_runtime', SESSION_ID, 'rd', 'requests', `001-${RID}.md`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `# RD Request ${RID}\n\n- session: ${SESSION_ID}\n- state: draft\n- type: feature\n`,
    'utf8'
  );
}

function transitionEvent(events: readonly ObservabilityEvent[]): ObservabilityEvent {
  const event = events.find((candidate) => candidate.category === 'slice-transition');
  if (event === undefined) throw new Error('no slice-transition event was recorded');
  return event;
}

describe('Scenario: behavior — the check emitter marks its event as evaluated', () => {
  it('when a prerequisite check is emitted, should record prereqEvaluated true with the boolean result', () => {
    // given: a failed prerequisite check with one missing artifact
    // when: the check emitter records the transition event
    // then: the detail carries prereqEvaluated true and the boolean prereqOk
    const root = ws().path;
    emitPrereqTransitionEvent({
      projectRoot: root,
      sessionId: SESSION_ID,
      role: 'rd',
      newState: 'qa-handoff',
      requestId: RID,
      result: {
        ok: false,
        missing: [{ kind: 'absent', path: 'rd/code-review-x.md', description: 'missing review' }],
        warnings: []
      }
    });

    const detail = transitionEvent(readObservabilityEvents(root, SESSION_ID)).detail;

    expect(detail['prereqEvaluated']).toBe(true);
    expect(detail['prereqOk']).toBe(false);
  });
});

describe('Scenario: integration — the state-move emitter marks its event as not evaluated', () => {
  it('when a request artifact is moved to a new state, should record prereqEvaluated false and no prereqOk', async () => {
    // given: a real rd artifact parked at draft in a real session tree
    // when: it is moved one state forward with the incomplete escape hatch
    // then: the recorded move carries prereqEvaluated false and no boolean result
    seedRdArtifact(ws().path);
    await transitionRequestArtifact({
      role: 'rd',
      requestId: RID,
      projectRoot: ws().path,
      sessionId: SESSION_ID,
      newState: 'spec-locked',
      confirmed: true,
      allowIncomplete: true
    });

    const events = readObservabilityEvents(ws().path, SESSION_ID);
    const move = events.find(
      (event) => event.category === 'slice-transition' && event.detail['from'] !== undefined
    );
    if (move === undefined) throw new Error('no state-move event was recorded');

    expect(move.detail['prereqEvaluated']).toBe(false);
    expect('prereqOk' in move.detail).toBe(false);
  });
});
