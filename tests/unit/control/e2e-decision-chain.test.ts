// tests/unit/control/e2e-decision-chain.test.ts
//
// End-to-end proof that the S1+S2 control loop closes on one rid: a declared
// execution slice, a dispatch record carrying the decision chain (slice rid,
// criteria-set hash, decision reason) and a dispatch observability event all
// resolve to the same slice. Each of the three writes is covered on its own by
// its module's suite; this file only proves they line up through their real,
// fs-backed public entry points.
//
// Dimensions covered:
//   - integration: the chain crosses the real dispatch-record and observability
//     write/read paths over a throwaway project root.
// Dimensions omitted:
//   - render: the per-module output shapes are asserted in their own suites;
//     here they are only inputs to the alignment assertion.
//   - behavior: there is no input variation to walk — one happy-path chain.
//   - a11y: no human-visible text or exit code.

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  emptyCriteriaBundle,
  hashCriteriaBundle
} from '~/src/services/control/criteria-registry.js';
import { validateSliceDeclaration } from '~/src/services/control/slice-declaration.js';
import {
  readRecord,
  writeInitialDispatchRecord
} from '~/src/services/dispatch/dispatch-record-writer.js';
import { dispatchRid } from '~/src/services/observability/aggregation-helpers.js';
import {
  emitDispatchEvent,
  readObservabilityEvents
} from '~/src/services/observability/observability-service.js';

declareDimensions(
  'tests/unit/control/e2e-decision-chain.test.ts',
  ['integration'],
  [
    {
      dim: 'render',
      reason:
        'per-module output shapes belong to their own suites; here they are inputs to alignment'
    },
    { dim: 'behavior', reason: 'no input variation: one happy-path chain' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

// `upgradeRecord` re-parses the persisted toolCall and requires `{ name, args }`,
// so the stub keeps that minimum shape.
const toolCall = { name: 'Task', args: { prompt: 'x' } } as never;

describe('Scenario: integration — the decision chain resolves to one rid', () => {
  it('when a declared execution slice is dispatched, should attribute the record and the event to that rid', () => {
    // given: a throwaway project root, a declared execution slice and an empty criteria bundle
    // when: a dispatch record is written and a dispatch event is emitted for the same rid
    // then: the declaration is accepted, the record carries the chain, and the event resolves to the rid
    const root = mkdtempSync(join(tmpdir(), 'peaks-e2e-'));
    const sessionId = '2026-11-29-session-e2e';
    const declaration = validateSliceDeclaration({
      rid: 'rid-1',
      kind: 'execution',
      discoveryPoint: 'gate:verify-pipeline'
    });
    expect(declaration.ok).toBe(true);

    const bundle = emptyCriteriaBundle('peaks-code');
    const { path } = writeInitialDispatchRecord({
      projectRoot: root,
      sessionId,
      requestId: 'rid-1',
      role: 'rd',
      prompt: 'p',
      toolCall,
      batchId: 'b1',
      sliceRid: 'rid-1',
      criteriaSetHash: hashCriteriaBundle(bundle),
      decisionReason: 'execution slice'
    });
    emitDispatchEvent({ projectRoot: root, sessionId, role: 'rd', status: 'done', rid: 'rid-1' });

    const record = readRecord(path);
    expect(record.sliceRid).toBe('rid-1');
    expect(record.criteriaSetHash).toBe(hashCriteriaBundle(bundle));
    expect(record.decisionReason).toBe('execution slice');

    const events = readObservabilityEvents(root, sessionId);
    expect(events.map(dispatchRid)).toEqual(['rid-1']);
  });
});
