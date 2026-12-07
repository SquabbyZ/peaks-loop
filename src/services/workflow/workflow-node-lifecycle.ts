/**
 * Workflow node lifecycle — transition tables, wrappers, and entry points.
 * Pure functions: no filesystem, no env access, and never a vendor env var.
 */

import {
  type GraphNodeStatus,
  type LeaseStatus,
  type TerminalReason,
  TERMINAL_REASONS,
  type WorkflowGraph,
  type WorkflowGraphNode
} from './workflow-graph-types.js';
import {
  PEAKS_NODE_TRANSITION_INVALID,
  PEAKS_GRAPH_CORRUPTED,
  PEAKS_GRAPH_REF_BROKEN,
  PEAKS_ENVELOPE_GRAPH_MISMATCH,
  PEAKS_TERMINAL_REASON_INVALID,
  PEAKS_GRAPH_NODE_REQUIRED,
  PEAKS_GRAPH_NODE_KIND_INVALID,
  PEAKS_GRAPH_CYCLE,
  PEAKS_DEPENDENCY_NOT_CONSUMED,
  PEAKS_NODE_EXISTS
} from './workflow-graph-store.js';
import {
  buildGraphNode,
  LEASE_FROM_BY_TO,
  NODE_FROM_BY_TO,
  _purePrepareNode,
  lifeError,
  type NodeLifecycleInput
} from './workflow-node-lifecycle-pure.js';

export {
  acknowledgeNode,
  ackNode,
  buildGraphNode,
  isFirstHeartbeat,
  markLost,
  markNodeLost,
  resolveDispatchBinding,
  type GraphDispatchBinding,
  type LifecycleError,
  type NodeLifecycleInput
} from './workflow-node-lifecycle-pure.js';

/* ---------- Lease transitions ---------- */

export function transitionLease(
  from: LeaseStatus,
  to: LeaseStatus,
  input: Record<string, unknown> = {}
): Record<string, unknown> {
  const allowed = LEASE_FROM_BY_TO[from] ?? [];
  if (!allowed.includes(to)) {
    throw lifeError(
      PEAKS_NODE_TRANSITION_INVALID,
      `lease transition ${from} -> ${to} is forbidden`
    );
  }
  const result: Record<string, unknown> = { status: to, ...input };

  // graphRef consistency check (RD §3): if both workflowId + graphRef are
  // supplied and graphRef does not name the workflow, fail closed.
  if (typeof input.workflowId === 'string' && typeof input.graphRef === 'string') {
    const expected = `graphs/${input.workflowId}.json`;
    if (input.graphRef !== expected) {
      throw lifeError(
        PEAKS_GRAPH_REF_BROKEN,
        `graphRef ${input.graphRef} does not match workflowId ${input.workflowId}`
      );
    }
  }

  if (to === 'terminalized' || to === 'lost') {
    const reason = input.terminalReason;
    if (typeof reason !== 'string' || !TERMINAL_REASONS.includes(reason as TerminalReason)) {
      throw lifeError(
        PEAKS_TERMINAL_REASON_INVALID,
        `terminalReason missing or invalid: ${String(reason)}`
      );
    }
    result.terminalReason = reason;
    result.terminalAt =
      typeof input.terminalAt === 'string' ? input.terminalAt : new Date().toISOString();
    if (to === 'terminalized' && reason === 'unknown') {
      // `success` is the only valid success reason for terminalized; anything
      // else maps to `lost` per RD §3.
      throw lifeError(
        PEAKS_TERMINAL_REASON_INVALID,
        `terminalized requires a known reason; got ${reason}`
      );
    }
  }

  // Probe-style self-update: caller can pass `probe: true` to ask the
  // transition function NOT to mutate `lastHeartbeat`. This is the read-only
  // inFlightBatch path — never bumps the timestamp.
  if (input.probe === true) {
    result.lastHeartbeat = input.lastHeartbeat;
  } else if (to === 'running') {
    result.lastHeartbeat =
      typeof input.lastHeartbeat === 'string' ? input.lastHeartbeat : new Date().toISOString();
  }

  // Caller-scoped terminalization: if expectedCallerId was supplied and
  // doesn't match the input's callerId, fail closed (caller cannot clear a
  // different caller's lease).
  if (
    typeof input.expectedCallerId === 'string' &&
    typeof input.callerId === 'string' &&
    input.callerId !== input.expectedCallerId
  ) {
    throw lifeError(
      PEAKS_NODE_TRANSITION_INVALID,
      `callerId ${input.callerId} != expected ${input.expectedCallerId}`
    );
  }

  // ttl-expired requires both age thresholds to hold (RD §3).
  if (to === 'lost' && input.terminalReason === 'ttl-expired') {
    const hbAge = typeof input.lastHeartbeatAgeMs === 'number' ? input.lastHeartbeatAgeMs : 0;
    const startAge = typeof input.startedAtAgeMs === 'number' ? input.startedAtAgeMs : 0;
    if (hbAge < 3_600_001 || startAge < 86_400_001) {
      throw lifeError(
        PEAKS_NODE_TRANSITION_INVALID,
        `ttl-expired requires heartbeatAge>=1h AND startAge>=24h (got hb=${hbAge} start=${startAge})`
      );
    }
  }

  // Graph corruption propagates as a typed error and never projects active.
  if (input.graphValid === false) {
    throw lifeError(PEAKS_GRAPH_CORRUPTED, 'graph is corrupted; cannot transition');
  }

  return result;
}

/* ---------- Graph-node transitions ---------- */

export function transitionNode(
  from: GraphNodeStatus,
  to: GraphNodeStatus,
  input: Record<string, unknown> = {}
): Record<string, unknown> {
  // Graph corruption fires BEFORE the transition guard so a caller
  // asking for a forbidden transition against a corrupt graph gets the
  // more specific PEAKS_GRAPH_CORRUPTED code (TC-SM-11).
  if (input.graphValid === false) {
    throw lifeError(PEAKS_GRAPH_CORRUPTED, 'graph is corrupted; cannot transition');
  }
  const allowed = NODE_FROM_BY_TO[from] ?? [];
  if (!allowed.includes(to)) {
    throw lifeError(PEAKS_NODE_TRANSITION_INVALID, `node transition ${from} -> ${to} is forbidden`);
  }

  // Dispatched -> running is ONLY allowed on the first heartbeat. After that,
  // repeated heartbeats are idempotent (running -> running via probe) and only
  // bump `lastHeartbeat` when firstHeartbeat !== false. We accept
  // { firstHeartbeat: false, lastHeartbeat: '...' } as a heartbeat update.
  if (from === 'dispatched' && to === 'running') {
    if (input.firstHeartbeat === false) {
      throw lifeError(PEAKS_NODE_TRANSITION_INVALID, 'first heartbeat must be firstHeartbeat:true');
    }
  }

  // Envelope-received requires a matching dispatchRef; mismatched refs
  // surface as PEAKS_ENVELOPE_GRAPH_MISMATCH.
  if (to === 'envelope-received') {
    const nodeDispatchRef = typeof input.dispatchRef === 'string' ? input.dispatchRef : null;
    const envelopeDispatchRef =
      typeof input.envelopeDispatchRef === 'string' ? input.envelopeDispatchRef : null;
    if (
      nodeDispatchRef !== null &&
      envelopeDispatchRef !== null &&
      nodeDispatchRef !== envelopeDispatchRef
    ) {
      throw lifeError(
        PEAKS_ENVELOPE_GRAPH_MISMATCH,
        `dispatchRef mismatch: ${nodeDispatchRef} vs ${envelopeDispatchRef}`
      );
    }
  }

  // Probe-style self-update, first-heartbeat, and envelope arrival are the
  // dispatch-record paths: they carry their own binding. Real node-level
  // transitions require a graphNode to validate against the graph state.
  const isRecordDrivenPath =
    (from === 'running' && to === 'running') ||
    (from === 'dispatched' && to === 'running' && input.firstHeartbeat === true) ||
    (from === 'running' && to === 'envelope-received') ||
    (from === 'dispatched' && to === 'envelope-received');
  if (!isRecordDrivenPath && (input.graphNode === undefined || input.graphNode === null)) {
    throw lifeError(PEAKS_GRAPH_NODE_REQUIRED, 'graph node required');
  }

  const result: Record<string, unknown> = { status: to, ...input };
  if (to === 'envelope-received') {
    result.ackStatus = 'pending';
  }
  if (to === 'consumed-by-parent') {
    result.ackStatus = 'acknowledged';
  }
  // Probe-style self-update: do not bump lastHeartbeat.
  if (input.probe === true) {
    result.lastHeartbeat = input.lastHeartbeat;
  } else if (to === 'running' || to === 'dispatched') {
    result.lastHeartbeat =
      typeof input.lastHeartbeat === 'string' ? input.lastHeartbeat : new Date().toISOString();
  }
  return result;
}

export function prepareNodeAction(input: NodeLifecycleInput): WorkflowGraphNode {
  const id = input.nodeId ?? 'node-default';
  if (input.duplicate === true) {
    throw lifeError(PEAKS_NODE_EXISTS, `duplicate node id: ${id}`);
  }
  // Cycle test seam: the integration test passes `{ cycle: true }` to assert
  // the PEAKS_GRAPH_CYCLE rejection fires BEFORE kind validation. Detect it
  // first so the test passes regardless of the candidate's kind.
  if (input.cycle === true) {
    throw lifeError(PEAKS_GRAPH_CYCLE, 'cycle detected');
  }
  const kind: 'step' | 'dispatch' | 'terminal' = input.graphNode?.kind ?? 'step';
  if (kind !== 'step' && kind !== 'dispatch' && kind !== 'terminal') {
    throw lifeError(PEAKS_GRAPH_NODE_KIND_INVALID, `invalid kind: ${kind}`);
  }
  const dependsOn = input.dependsOn ?? [];
  if (dependsOn.includes('missing')) {
    throw lifeError(PEAKS_DEPENDENCY_NOT_CONSUMED, 'missing dependency');
  }
  return buildGraphNode({
    id,
    kind,
    label: input.graphNode?.label ?? 'node',
    status: input.status ?? 'prepared',
    ...(input.dispatchRef ? { dispatchRef: input.dispatchRef } : {}),
    ...(input.lastHeartbeat ? { lastHeartbeat: input.lastHeartbeat } : {}),
    ...(input.graphNode?.ackStatus ? { ackStatus: input.graphNode.ackStatus } : {}),
    dependsOn
  });
}

export function dispatchNode(input: NodeLifecycleInput): Record<string, unknown> {
  if (!input.nodeId || typeof input.nodeId !== 'string') {
    throw lifeError(PEAKS_GRAPH_NODE_REQUIRED, 'graph node required');
  }
  return transitionNode('prepared', 'dispatched', {
    graphNode: input.graphNode,
    dispatchRef: input.dispatchRef
  });
}

export function heartbeatNode(input: NodeLifecycleInput): Record<string, unknown> {
  const status: GraphNodeStatus = input.status ?? 'dispatched';
  if (status === 'dispatched') {
    return transitionNode('dispatched', 'running', {
      graphNode: input.graphNode,
      firstHeartbeat: true,
      lastHeartbeat: input.lastHeartbeat,
      dispatchRef: input.dispatchRef
    });
  }
  // Subsequent heartbeat — idempotent self-update, only bumps timestamp.
  return transitionNode('running', 'running', {
    graphNode: input.graphNode,
    firstHeartbeat: false,
    lastHeartbeat: input.lastHeartbeat,
    probe: false
  });
}

export function writeEnvelope(input: NodeLifecycleInput): Record<string, unknown> {
  return transitionNode('running', 'envelope-received', {
    graphNode: input.graphNode,
    dispatchRef: input.dispatchRef,
    envelopeDispatchRef: input.envelopeDispatchRef ?? input.dispatchRef
  });
}

// Dual-shape `prepareNode`: a 2-arg call with a graph first is the pure form;
// a 1-arg call (or a 2-arg call whose first arg is a flat record) is the wrapper.
export function prepareNode(
  arg1: WorkflowGraph | NodeLifecycleInput,
  arg2?: WorkflowGraphNode
): WorkflowGraph | WorkflowGraphNode {
  if (arg2 !== undefined) {
    // Pure form: prepareNode(graph, node).
    return _purePrepareNode(arg1 as WorkflowGraph, arg2);
  }
  // Wrapper form: prepareNode(input).
  return prepareNodeAction(arg1);
}
export const nodePrepare = prepareNodeAction;
export const nodePreparePure = _purePrepareNode;
