// tests/unit/services/workflow/workflow-node-lifecycle-wrappers.test.ts
//
// Coverage for lifecycle wrappers, re-exported helpers, transition result
// shape and clock-derived default timestamps.
// Dimensions covered: behavior, integration, render, a11y.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  PEAKS_DEPENDENCY_NOT_CONSUMED,
  PEAKS_ENVELOPE_GRAPH_MISMATCH,
  PEAKS_ENVELOPE_NOT_RECEIVED,
  PEAKS_GRAPH_CYCLE,
  PEAKS_GRAPH_NODE_KIND_INVALID,
  PEAKS_GRAPH_NODE_REQUIRED,
  PEAKS_GRAPH_REF_BROKEN,
  PEAKS_NODE_EXISTS,
  PEAKS_NODE_TRANSITION_INVALID,
  PEAKS_TERMINAL_REASON_INVALID
} from '../../../../src/services/workflow/workflow-graph-store.js';
import {
  ackNode,
  acknowledgeNode,
  buildGraphNode,
  dispatchNode,
  heartbeatNode,
  isFirstHeartbeat,
  markLost,
  markNodeLost,
  prepareNode,
  prepareNodeAction,
  resolveDispatchBinding,
  transitionLease,
  transitionNode,
  writeEnvelope
} from '../../../../src/services/workflow/workflow-node-lifecycle.js';
import type {
  WorkflowGraph,
  WorkflowGraphNode
} from '../../../../src/services/workflow/workflow-graph-types.js';
import type { NodeLifecycleInput } from '../../../../src/services/workflow/workflow-node-lifecycle-pure.js';

declareDimensions('tests/unit/services/workflow/workflow-node-lifecycle-wrappers.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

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

function makeGraph(nodes: readonly WorkflowGraphNode[] = []): WorkflowGraph {
  return { workflowId: 'wf-1', rootSkill: 'peaks-code', nodes, edges: [], schemaVersion: 1 };
}

describe('behavior — lifecycle wrappers and re-exports', () => {
  it('when prepareNodeAction is called, should apply defaults and conditional fields', () => {
    // given: a bare input and a fully-populated input
    // when: prepareNodeAction builds nodes
    // then: defaults fill missing fields while provided fields are copied
    const defaults = prepareNodeAction({});
    const full = prepareNodeAction({
      nodeId: 'step-2',
      status: 'dispatched',
      dispatchRef: 'dispatch/x.json',
      lastHeartbeat: '2026-07-01T00:00:00.000Z',
      dependsOn: ['node-1'],
      graphNode: makeNode({
        id: 'step-2',
        kind: 'dispatch',
        label: 'Step 2',
        ackStatus: 'pending'
      })
    });

    expect(defaults).toEqual({
      id: 'node-default',
      kind: 'step',
      label: 'node',
      status: 'prepared',
      dependsOn: []
    });
    expect(full).toEqual({
      id: 'step-2',
      kind: 'dispatch',
      label: 'Step 2',
      status: 'dispatched',
      dispatchRef: 'dispatch/x.json',
      lastHeartbeat: '2026-07-01T00:00:00.000Z',
      ackStatus: 'pending',
      dependsOn: ['node-1']
    });
  });

  it('when prepareNodeAction receives invalid graph inputs, should reject each violation', () => {
    // given: duplicate, cycle, invalid kind and missing-dependency inputs
    // when: prepareNodeAction runs for each
    // then: each violation maps to its typed error code
    const duplicate = errorOf(() => prepareNodeAction({ nodeId: 'dup', duplicate: true }));
    const cycle = errorOf(() =>
      prepareNodeAction({
        cycle: true,
        graphNode: { ...makeNode(), kind: 'bogus' } as unknown as WorkflowGraphNode
      })
    );
    const badKind = errorOf(() =>
      prepareNodeAction({
        graphNode: { ...makeNode(), kind: 'bogus' } as unknown as WorkflowGraphNode
      })
    );
    const dependency = errorOf(() => prepareNodeAction({ dependsOn: ['missing'] }));

    expect(duplicate.code).toBe(PEAKS_NODE_EXISTS);
    expect(duplicate.message).toBe('duplicate node id: dup');
    expect(cycle.code).toBe(PEAKS_GRAPH_CYCLE);
    expect(badKind.code).toBe(PEAKS_GRAPH_NODE_KIND_INVALID);
    expect(badKind.message).toBe('invalid kind: bogus');
    expect(dependency.code).toBe(PEAKS_DEPENDENCY_NOT_CONSUMED);
    expect(dependency.message).toBe('missing dependency');
  });

  it('when dispatchNode runs, should require a string nodeId and dispatch a prepared node', () => {
    // given: missing, non-string and valid node ids
    // when: dispatchNode runs for each
    // then: invalid ids throw PEAKS_GRAPH_NODE_REQUIRED and the valid one dispatches
    const missing = errorOf(() => dispatchNode({}));
    const nonString = errorOf(() => dispatchNode({ nodeId: 42 as unknown as string }));
    const dispatched = dispatchNode({
      nodeId: 'node-1',
      graphNode: makeNode(),
      dispatchRef: 'dispatch/x.json'
    });

    expect(missing.code).toBe(PEAKS_GRAPH_NODE_REQUIRED);
    expect(nonString.code).toBe(PEAKS_GRAPH_NODE_REQUIRED);
    expect(dispatched.status).toBe('dispatched');
    expect(dispatched.dispatchRef).toBe('dispatch/x.json');
  });

  it('when heartbeatNode runs, should handle first and subsequent heartbeats', () => {
    // given: default dispatched status and running status with/without timestamps
    // when: heartbeatNode runs for each
    // then: dispatched starts running and running self-updates with fresh heartbeats
    const first = heartbeatNode({ lastHeartbeat: '2026-08-01T00:00:00.000Z' });
    const subsequent = heartbeatNode({ status: 'running' });
    const subsequentFixed = heartbeatNode({
      status: 'running',
      lastHeartbeat: '2026-08-02T00:00:00.000Z'
    });

    expect(first.status).toBe('running');
    expect(first.firstHeartbeat).toBe(true);
    expect(first.lastHeartbeat).toBe('2026-08-01T00:00:00.000Z');
    expect(subsequent.status).toBe('running');
    expect(subsequent.firstHeartbeat).toBe(false);
    expect(subsequent.probe).toBe(false);
    expect(subsequent.lastHeartbeat).toEqual(expect.stringMatching(ISO_TIMESTAMP));
    expect(subsequentFixed.lastHeartbeat).toBe('2026-08-02T00:00:00.000Z');
  });

  it('when writeEnvelope runs, should default envelopeDispatchRef to dispatchRef', () => {
    // given: running inputs with a fallback dispatchRef, an explicit matching ref and a mismatch
    // when: writeEnvelope runs for each
    // then: matching refs arrive pending while a mismatch throws
    const fallback = writeEnvelope({ dispatchRef: 'dispatch/a.json' });
    const explicit = writeEnvelope({
      dispatchRef: 'dispatch/a.json',
      envelopeDispatchRef: 'dispatch/a.json'
    });
    const mismatch = errorOf(() =>
      writeEnvelope({ dispatchRef: 'dispatch/a.json', envelopeDispatchRef: 'dispatch/b.json' })
    );

    expect(fallback.status).toBe('envelope-received');
    expect(fallback.ackStatus).toBe('pending');
    expect(explicit.status).toBe('envelope-received');
    expect(mismatch.code).toBe(PEAKS_ENVELOPE_GRAPH_MISMATCH);
  });

  it('when prepareNode is called in both shapes, should route to pure and wrapper forms', () => {
    // given: a graph plus node for the 2-arg form and a wrapper input for the 1-arg form
    // when: prepareNode is called with each shape
    // then: the 2-arg form returns a graph containing the node and the 1-arg form returns a node
    const graph = makeGraph();
    const node = makeNode();
    const pure = prepareNode(graph, node);
    const wrapped = prepareNode({ nodeId: 'wrap-1' });
    const missingDep = errorOf(() =>
      prepareNode(graph, makeNode({ id: 'node-2', dependsOn: ['ghost'] }))
    );
    const cyclicGraph = makeGraph([
      makeNode({ id: 'a', dependsOn: ['b'] }),
      makeNode({ id: 'b', dependsOn: ['a'] })
    ]);
    const cyclic = errorOf(() => prepareNode(cyclicGraph, makeNode({ id: 'c', dependsOn: ['a'] })));

    expect((pure as WorkflowGraph).nodes).toEqual([node]);
    expect((wrapped as WorkflowGraphNode).id).toBe('wrap-1');
    expect(missingDep.code).toBe(PEAKS_DEPENDENCY_NOT_CONSUMED);
    expect(cyclic.code).toBe(PEAKS_GRAPH_CYCLE);
  });

  it('when re-exported helpers run, should acknowledge, mark lost and resolve bindings', () => {
    // given: node fixtures in envelope-received/running states and binding inputs
    // when: ackNode, markLost, isFirstHeartbeat and resolveDispatchBinding run
    // then: valid calls return typed results and invalid ones throw their codes
    const envelopeNode = makeNode({ status: 'envelope-received' });
    const acked = ackNode({ graphNode: envelopeNode });
    const ackMissing = errorOf(() => ackNode({}));
    const ackWrongStatus = errorOf(() => ackNode({ graphNode: makeNode() }));
    const directAck = acknowledgeNode(envelopeNode);

    const withReason = (input: Record<string, unknown>): NodeLifecycleInput =>
      input as unknown as NodeLifecycleInput;
    const lost = markLost(withReason({ graphNode: makeNode(), reason: 'aborted' }));
    const lostDefault = markLost({ graphNode: makeNode() });
    const lostMissing = errorOf(() => markLost({}));
    const lostTerminal = errorOf(() =>
      markLost(withReason({ graphNode: makeNode({ status: 'terminalized' }), reason: 'aborted' }))
    );
    const lostBadReason = errorOf(() =>
      markLost(withReason({ graphNode: makeNode(), reason: 'nope' }))
    );
    const directLost = markNodeLost(makeNode(), 'success');

    const running = makeNode({ status: 'running' });
    const prepared = makeNode({ status: 'prepared' });
    const binding = resolveDispatchBinding({
      workflowId: 'wf-1',
      graphNodeId: 'node-1',
      graphRef: 'graphs/wf-1.json'
    });
    const bindingMissing = errorOf(() => resolveDispatchBinding({ workflowId: 'wf-1' }));
    const bindingBroken = errorOf(() =>
      resolveDispatchBinding({ workflowId: 'wf-1', graphNodeId: 'n', graphRef: 'graphs/x.json' })
    );

    expect(acked).toMatchObject({ status: 'consumed-by-parent', ackStatus: 'acknowledged' });
    expect(directAck.status).toBe('consumed-by-parent');
    expect(ackMissing.code).toBe(PEAKS_ENVELOPE_NOT_RECEIVED);
    expect(ackWrongStatus.code).toBe(PEAKS_ENVELOPE_NOT_RECEIVED);
    expect(lost).toMatchObject({ status: 'lost', terminalReason: 'aborted' });
    expect(lostDefault.terminalReason).toBe('unknown');
    expect(directLost.status).toBe('lost');
    expect(lostMissing.code).toBe(PEAKS_NODE_TRANSITION_INVALID);
    expect(lostTerminal.code).toBe(PEAKS_NODE_TRANSITION_INVALID);
    expect(lostBadReason.code).toBe(PEAKS_TERMINAL_REASON_INVALID);
    expect(isFirstHeartbeat(running, undefined)).toBe(false);
    expect(isFirstHeartbeat(prepared, undefined)).toBe(true);
    expect(isFirstHeartbeat(running, true)).toBe(true);
    expect(isFirstHeartbeat(prepared, false)).toBe(false);
    expect(binding).toEqual({
      workflowId: 'wf-1',
      graphNodeId: 'node-1',
      graphRef: 'graphs/wf-1.json'
    });
    expect(bindingMissing.code).toBe(PEAKS_GRAPH_NODE_REQUIRED);
    expect(bindingBroken.code).toBe(PEAKS_GRAPH_REF_BROKEN);
  });

  it('when buildGraphNode receives optional fields, should include only present ones', () => {
    // given: minimal and full node inputs
    // when: buildGraphNode runs for each
    // then: absent optional fields are omitted from the returned node
    const minimal = buildGraphNode({
      id: 'n1',
      kind: 'step',
      label: 'N1',
      status: 'prepared'
    });
    const full = buildGraphNode({
      id: 'n2',
      kind: 'terminal',
      label: 'N2',
      status: 'running',
      dispatchRef: 'dispatch/x.json',
      lastHeartbeat: '2026-09-01T00:00:00.000Z',
      ackStatus: 'not-required',
      dependsOn: ['n1']
    });

    expect(minimal).toEqual({
      id: 'n1',
      kind: 'step',
      label: 'N1',
      status: 'prepared',
      dependsOn: []
    });
    expect(full).toEqual({
      id: 'n2',
      kind: 'terminal',
      label: 'N2',
      status: 'running',
      dispatchRef: 'dispatch/x.json',
      lastHeartbeat: '2026-09-01T00:00:00.000Z',
      ackStatus: 'not-required',
      dependsOn: ['n1']
    });
  });
});

describe('integration — clock-derived default timestamps', () => {
  it('when no timestamp is supplied, should generate current ISO timestamps', () => {
    // given: transitions that omit lastHeartbeat, terminalAt and heartbeat input
    // when: they run against the real clock
    // then: every generated timestamp is a valid ISO date close to now
    const before = Date.now();
    const lease = transitionLease('preparing', 'running');
    const terminal = transitionLease('running', 'terminalized', { terminalReason: 'success' });
    const node = transitionNode('running', 'running', {});
    const beat = heartbeatNode({ status: 'running' });

    const stamps = [
      lease.lastHeartbeat,
      terminal.terminalAt,
      node.lastHeartbeat,
      beat.lastHeartbeat
    ];
    for (const stamp of stamps) {
      expect(stamp).toEqual(expect.stringMatching(ISO_TIMESTAMP));
      const parsed = Date.parse(stamp as string);
      expect(parsed).toBeGreaterThanOrEqual(before - 5_000);
      expect(parsed).toBeLessThanOrEqual(Date.now() + 5_000);
    }
  });
});

describe('render — transition result record shape', () => {
  it('when transitions succeed, should return the status plus copied input keys', () => {
    // given: inputs carrying extra descriptive keys for a lease and a node transition
    // when: each transition runs
    // then: the result spreads input keys alongside status and state flags
    const lease = transitionLease('preparing', 'running', {
      callerId: 'caller-1',
      marker: 'kept'
    });
    const node = transitionNode('running', 'running', {
      marker: 'kept',
      lastHeartbeat: '2026-10-01T00:00:00.000Z'
    });

    expect(lease).toMatchObject({
      status: 'running',
      callerId: 'caller-1',
      marker: 'kept'
    });
    expect(node).toMatchObject({
      status: 'running',
      marker: 'kept',
      lastHeartbeat: '2026-10-01T00:00:00.000Z'
    });
  });
});

describe('a11y — wrapper errors stay structured', () => {
  it('when wrapper inputs are invalid, should throw errors carrying a code and message', () => {
    // given: invalid ack and mark-lost wrapper inputs
    // when: each failure is captured
    // then: the errors remain LifecycleError instances with readable messages
    const ackError = errorOf(() => ackNode({}));
    const lostError = errorOf(() => markLost({}));

    expect(ackError.name).toBe('LifecycleError');
    expect(ackError.message).toBe('cannot ack without graph node context');
    expect(lostError.name).toBe('LifecycleError');
    expect(lostError.message).toBe('cannot mark-lost without graph node context');
  });
});
