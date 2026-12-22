// tests/unit/services/workflow/workflow-node-lifecycle.test.ts
//
// Behaviour and branch coverage for lease/node transition tables and guards.
// Dimensions covered: behavior, a11y.
// render and integration are covered by workflow-node-lifecycle-wrappers.test.ts.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  PEAKS_ENVELOPE_GRAPH_MISMATCH,
  PEAKS_GRAPH_CORRUPTED,
  PEAKS_GRAPH_NODE_KIND_INVALID,
  PEAKS_GRAPH_NODE_REQUIRED,
  PEAKS_GRAPH_REF_BROKEN,
  PEAKS_NODE_TRANSITION_INVALID,
  PEAKS_TERMINAL_REASON_INVALID
} from '../../../../src/services/workflow/workflow-graph-store.js';
import {
  prepareNodeAction,
  transitionLease,
  transitionNode
} from '../../../../src/services/workflow/workflow-node-lifecycle.js';
import type {
  GraphNodeStatus,
  LeaseStatus,
  WorkflowGraphNode
} from '../../../../src/services/workflow/workflow-graph-types.js';

declareDimensions(
  'tests/unit/services/workflow/workflow-node-lifecycle.test.ts',
  ['behavior', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'clock-derived timestamp assertions live in workflow-node-lifecycle-wrappers.test.ts'
    },
    {
      dim: 'render',
      reason: 'transition record shape assertions live in workflow-node-lifecycle-wrappers.test.ts'
    }
  ]
);

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function errorOf(fn: () => unknown): {
  name: string | undefined;
  code: string | undefined;
  message: string;
} {
  try {
    fn();
  } catch (error) {
    const err = error as Error & { code?: string };
    return { name: err.name, code: err.code, message: err.message };
  }
  throw new Error('expected function to throw');
}

function makeNode(overrides: Partial<WorkflowGraphNode> = {}): WorkflowGraphNode {
  return {
    id: 'node-1',
    kind: 'step',
    label: 'Node',
    status: 'prepared',
    dependsOn: [],
    ...overrides
  };
}

describe('behavior — lease transitions and guards', () => {
  it('when a lease transitions to running, should set status and heartbeat timestamp', () => {
    // given: a preparing lease with no input and one with explicit/probe heartbeats
    // when: transitionLease runs for each
    // then: status is running and lastHeartbeat follows the explicit, probe or clock rules
    const generated = transitionLease('preparing', 'running', {
      lastHeartbeat: undefined
    });
    const explicit = transitionLease('preparing', 'running', {
      lastHeartbeat: '2026-01-01T00:00:00.000Z'
    });
    const probe = transitionLease('preparing', 'running', {
      probe: true,
      lastHeartbeat: '2026-01-02T00:00:00.000Z'
    });
    const probeMissing = transitionLease('preparing', 'running', {
      probe: true,
      lastHeartbeat: undefined
    });

    expect(generated.status).toBe('running');
    expect(generated.lastHeartbeat).toEqual(expect.stringMatching(ISO_TIMESTAMP));
    expect(explicit.lastHeartbeat).toBe('2026-01-01T00:00:00.000Z');
    expect(probe.lastHeartbeat).toBe('2026-01-02T00:00:00.000Z');
    expect(probeMissing.lastHeartbeat).toBeUndefined();
  });

  it('when a lease transition is not allowed, should throw the invalid transition code', () => {
    // given: terminalized and unknown source states
    // when: forbidden transitions are requested
    // then: each throws PEAKS_NODE_TRANSITION_INVALID with a forbidden message
    const terminalized = errorOf(() =>
      transitionLease('terminalized', 'running', { graphNode: makeNode() })
    );
    const unknownFrom = errorOf(() => transitionLease('bogus' as LeaseStatus, 'running'));
    const lostToLost = errorOf(() =>
      transitionLease('lost', 'lost', { terminalReason: 'aborted' })
    );

    expect(terminalized.code).toBe(PEAKS_NODE_TRANSITION_INVALID);
    expect(terminalized.message).toContain('lease transition terminalized -> running is forbidden');
    expect(unknownFrom.code).toBe(PEAKS_NODE_TRANSITION_INVALID);
    expect(unknownFrom.message).toContain('lease transition bogus -> running is forbidden');
    expect(lostToLost.code).toBe(PEAKS_NODE_TRANSITION_INVALID);
  });

  it('when a lease terminalizes, should require a known terminal reason', () => {
    // given: terminalized transitions with missing, invalid and unknown reasons plus success
    // when: transitionLease runs for each
    // then: invalid reasons throw and success sets terminalReason and terminalAt
    const missing = errorOf(() => transitionLease('running', 'terminalized', {}));
    const invalid = errorOf(() =>
      transitionLease('running', 'terminalized', { terminalReason: 'not-a-reason' })
    );
    const unknown = errorOf(() =>
      transitionLease('running', 'terminalized', { terminalReason: 'unknown' })
    );
    const success = transitionLease('running', 'terminalized', {
      terminalReason: 'success',
      terminalAt: '2026-03-01T00:00:00.000Z'
    });

    expect(missing.code).toBe(PEAKS_TERMINAL_REASON_INVALID);
    expect(missing.message).toContain('terminalReason missing or invalid: undefined');
    expect(invalid.code).toBe(PEAKS_TERMINAL_REASON_INVALID);
    expect(unknown.code).toBe(PEAKS_TERMINAL_REASON_INVALID);
    expect(unknown.message).toContain('terminalized requires a known reason; got unknown');
    expect(success.terminalReason).toBe('success');
    expect(success.terminalAt).toBe('2026-03-01T00:00:00.000Z');
  });

  it('when a lease is lost with ttl-expired, should enforce both age thresholds', () => {
    // given: ttl-expired losses with missing, one-below and exactly-at threshold ages
    // when: transitionLease runs for each
    // then: only the at-threshold input passes and terminalAt is generated when absent
    const noAges = errorOf(() =>
      transitionLease('running', 'lost', { terminalReason: 'ttl-expired' })
    );
    const lowHeartbeat = errorOf(() =>
      transitionLease('running', 'lost', {
        terminalReason: 'ttl-expired',
        lastHeartbeatAgeMs: 3_600_000,
        startedAtAgeMs: 86_400_001
      })
    );
    const lowStart = errorOf(() =>
      transitionLease('running', 'lost', {
        terminalReason: 'ttl-expired',
        lastHeartbeatAgeMs: 3_600_001,
        startedAtAgeMs: 86_400_000
      })
    );
    const passed = transitionLease('running', 'lost', {
      terminalReason: 'ttl-expired',
      lastHeartbeatAgeMs: 3_600_001,
      startedAtAgeMs: 86_400_001
    });

    expect(noAges.code).toBe(PEAKS_NODE_TRANSITION_INVALID);
    expect(noAges.message).toContain('hb=0 start=0');
    expect(lowHeartbeat.message).toContain('hb=3600000 start=86400001');
    expect(lowStart.message).toContain('hb=3600001 start=86400000');
    expect(passed.terminalReason).toBe('ttl-expired');
    expect(passed.terminalAt).toEqual(expect.stringMatching(ISO_TIMESTAMP));
  });

  it('when a lease is lost for a non-ttl reason, should skip age thresholds', () => {
    // given: a lost transition with the aborted reason and explicit terminalAt
    // when: transitionLease runs
    // then: it succeeds without age inputs
    const result = transitionLease('preparing', 'lost', {
      terminalReason: 'aborted',
      terminalAt: '2026-04-01T00:00:00.000Z'
    });

    expect(result.status).toBe('lost');
    expect(result.terminalReason).toBe('aborted');
    expect(result.terminalAt).toBe('2026-04-01T00:00:00.000Z');
  });

  it('when workflowId and graphRef are supplied, should reject a mismatched graphRef', () => {
    // given: matching, mismatched and partially-supplied graph references
    // when: transitionLease runs
    // then: only the mismatch throws PEAKS_GRAPH_REF_BROKEN
    const mismatch = errorOf(() =>
      transitionLease('preparing', 'running', { workflowId: 'wf-1', graphRef: 'graphs/other.json' })
    );
    const match = transitionLease('preparing', 'running', {
      workflowId: 'wf-1',
      graphRef: 'graphs/wf-1.json'
    });
    const partial = transitionLease('preparing', 'running', { workflowId: 'wf-1' });

    expect(mismatch.code).toBe(PEAKS_GRAPH_REF_BROKEN);
    expect(mismatch.message).toContain('graphs/other.json does not match workflowId wf-1');
    expect(match.status).toBe('running');
    expect(partial.status).toBe('running');
  });

  it('when expectedCallerId differs from callerId, should fail closed', () => {
    // given: matching, mismatched and single-sided caller ids
    // when: transitionLease runs
    // then: only the mismatch throws a callerId error
    const mismatch = errorOf(() =>
      transitionLease('preparing', 'running', { expectedCallerId: 'a', callerId: 'b' })
    );
    const match = transitionLease('preparing', 'running', { expectedCallerId: 'a', callerId: 'a' });
    const single = transitionLease('preparing', 'running', { expectedCallerId: 'a' });

    expect(mismatch.code).toBe(PEAKS_NODE_TRANSITION_INVALID);
    expect(mismatch.message).toBe('callerId b != expected a');
    expect(match.status).toBe('running');
    expect(single.status).toBe('running');
  });

  it('when the graph is marked invalid, should throw graph corrupted on lease transition', () => {
    // given: an allowed lease transition flagged with graphValid false
    // when: transitionLease runs
    // then: it throws PEAKS_GRAPH_CORRUPTED
    const result = errorOf(() => transitionLease('preparing', 'running', { graphValid: false }));

    expect(result.code).toBe(PEAKS_GRAPH_CORRUPTED);
    expect(result.message).toBe('graph is corrupted; cannot transition');
  });
});

describe('behavior — graph node transitions', () => {
  it('when the graph is corrupt, should report corruption before a forbidden transition', () => {
    // given: a forbidden node transition with graphValid false
    // when: transitionNode runs
    // then: PEAKS_GRAPH_CORRUPTED wins over PEAKS_NODE_TRANSITION_INVALID
    const corrupt = errorOf(() =>
      transitionNode('terminalized', 'prepared', { graphValid: false })
    );
    const forbidden = errorOf(() => transitionNode('terminalized', 'prepared'));
    const unknownFrom = errorOf(() => transitionNode('bogus' as GraphNodeStatus, 'prepared'));

    expect(corrupt.code).toBe(PEAKS_GRAPH_CORRUPTED);
    expect(forbidden.code).toBe(PEAKS_NODE_TRANSITION_INVALID);
    expect(forbidden.message).toContain('node transition terminalized -> prepared is forbidden');
    expect(unknownFrom.code).toBe(PEAKS_NODE_TRANSITION_INVALID);
  });

  it('when dispatched transitions to running, should reject firstHeartbeat false', () => {
    // given: dispatched -> running with firstHeartbeat false, true and undefined
    // when: transitionNode runs for each
    // then: false throws, while true and undefined follow the record and node paths
    const rejected = errorOf(() =>
      transitionNode('dispatched', 'running', { firstHeartbeat: false })
    );
    const first = transitionNode('dispatched', 'running', {
      firstHeartbeat: true,
      lastHeartbeat: '2026-05-01T00:00:00.000Z'
    });
    const missingFlag = errorOf(() =>
      transitionNode('dispatched', 'running', { graphNode: undefined })
    );

    expect(rejected.code).toBe(PEAKS_NODE_TRANSITION_INVALID);
    expect(rejected.message).toBe('first heartbeat must be firstHeartbeat:true');
    expect(first.status).toBe('running');
    expect(first.lastHeartbeat).toBe('2026-05-01T00:00:00.000Z');
    expect(missingFlag.code).toBe(PEAKS_GRAPH_NODE_REQUIRED);
  });

  it('when a record-driven path runs without a graphNode, should allow self-update and envelope paths', () => {
    // given: running->running, running->envelope-received and dispatched->envelope-received inputs
    // when: transitionNode runs without a graphNode
    // then: each is accepted and probe controls whether lastHeartbeat is bumped
    const self = transitionNode('running', 'running', {});
    const probe = transitionNode('running', 'running', {
      probe: true,
      lastHeartbeat: '2026-06-01T00:00:00.000Z'
    });
    const delivered = transitionNode('running', 'envelope-received', {});
    const dispatchedDelivered = transitionNode('dispatched', 'envelope-received', {});

    expect(self.lastHeartbeat).toEqual(expect.stringMatching(ISO_TIMESTAMP));
    expect(probe.lastHeartbeat).toBe('2026-06-01T00:00:00.000Z');
    expect(delivered.ackStatus).toBe('pending');
    expect(dispatchedDelivered.ackStatus).toBe('pending');
  });

  it('when a non-record transition lacks a graphNode, should require one', () => {
    // given: transitions outside the record-driven set with missing or null graphNode
    // when: transitionNode runs
    // then: each throws PEAKS_GRAPH_NODE_REQUIRED
    const missing = errorOf(() => transitionNode('prepared', 'dispatched'));
    const nulled = errorOf(() =>
      transitionNode('running', 'consumed-by-parent', { graphNode: null })
    );
    const envelopeConsume = errorOf(() =>
      transitionNode('envelope-received', 'consumed-by-parent')
    );

    expect(missing.code).toBe(PEAKS_GRAPH_NODE_REQUIRED);
    expect(missing.message).toBe('graph node required');
    expect(nulled.code).toBe(PEAKS_GRAPH_NODE_REQUIRED);
    expect(envelopeConsume.code).toBe(PEAKS_GRAPH_NODE_REQUIRED);
  });

  it('when graphNode is supplied, should mark ack status for envelope and consumed states', () => {
    // given: running->consumed-by-parent, prepared->dispatched and prepared->terminalized inputs
    // when: transitionNode runs with a graphNode
    // then: consumed-by-parent acknowledges and dispatched carries input dispatchRef
    const node = makeNode({ status: 'running' });
    const consumed = transitionNode('running', 'consumed-by-parent', { graphNode: node });
    const dispatched = transitionNode('prepared', 'dispatched', {
      graphNode: makeNode(),
      dispatchRef: 'dispatch/abc.json'
    });
    const terminal = transitionNode('prepared', 'terminalized', {
      graphNode: makeNode(),
      terminalReason: 'success'
    });

    expect(consumed.ackStatus).toBe('acknowledged');
    expect(consumed.status).toBe('consumed-by-parent');
    expect('lastHeartbeat' in consumed).toBe(false);
    expect(dispatched.status).toBe('dispatched');
    expect(dispatched.dispatchRef).toBe('dispatch/abc.json');
    expect(dispatched.lastHeartbeat).toEqual(expect.stringMatching(ISO_TIMESTAMP));
    expect(terminal.status).toBe('terminalized');
  });

  it('when an envelope arrives, should compare node and envelope dispatch refs', () => {
    // given: matching, mismatched and single-sided dispatch refs
    // when: transitionNode moves to envelope-received
    // then: only the mismatch throws PEAKS_ENVELOPE_GRAPH_MISMATCH
    const mismatch = errorOf(() =>
      transitionNode('running', 'envelope-received', {
        dispatchRef: 'dispatch/a.json',
        envelopeDispatchRef: 'dispatch/b.json'
      })
    );
    const match = transitionNode('running', 'envelope-received', {
      dispatchRef: 'dispatch/a.json',
      envelopeDispatchRef: 'dispatch/a.json'
    });
    const onlyEnvelope = transitionNode('running', 'envelope-received', {
      envelopeDispatchRef: 'dispatch/b.json'
    });
    const onlyNode = transitionNode('running', 'envelope-received', {
      dispatchRef: 'dispatch/a.json'
    });

    expect(mismatch.code).toBe(PEAKS_ENVELOPE_GRAPH_MISMATCH);
    expect(mismatch.message).toBe('dispatchRef mismatch: dispatch/a.json vs dispatch/b.json');
    expect(match.ackStatus).toBe('pending');
    expect(onlyEnvelope.ackStatus).toBe('pending');
    expect(onlyNode.ackStatus).toBe('pending');
  });
});

describe('a11y — structured lifecycle errors are human-readable', () => {
  it('when a transition fails, should throw a named LifecycleError with code and message', () => {
    // given: a forbidden lease transition and a missing graph node transition
    // when: each failure is captured
    // then: the error name is LifecycleError and both code and message are populated
    const leaseError = errorOf(() => transitionLease('terminalized', 'running'));
    const nodeError = errorOf(() => transitionNode('prepared', 'dispatched'));
    const kindError = errorOf(() =>
      prepareNodeAction({
        graphNode: { ...makeNode(), kind: 'weird' } as unknown as WorkflowGraphNode
      })
    );

    expect(leaseError.name).toBe('LifecycleError');
    expect(leaseError.code).toBe(PEAKS_NODE_TRANSITION_INVALID);
    expect(leaseError.message.length).toBeGreaterThan(0);
    expect(nodeError.name).toBe('LifecycleError');
    expect(nodeError.message).toBe('graph node required');
    expect(kindError.name).toBe('LifecycleError');
    expect(kindError.code).toBe(PEAKS_GRAPH_NODE_KIND_INVALID);
    expect(kindError.message).toBe('invalid kind: weird');
  });
});
