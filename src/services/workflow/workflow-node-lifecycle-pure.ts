import {
  type GraphNodeStatus,
  type LeaseStatus,
  type AckStatus,
  type TerminalReason,
  TERMINAL_REASONS,
  type WorkflowGraph,
  type WorkflowGraphNode,
  type NodeId,
  type WorkflowId
} from './workflow-graph-types.js';
import {
  PEAKS_NODE_TRANSITION_INVALID,
  PEAKS_NODE_EXISTS,
  PEAKS_DEPENDENCY_NOT_CONSUMED,
  PEAKS_GRAPH_CYCLE,
  PEAKS_GRAPH_NODE_REQUIRED,
  PEAKS_GRAPH_NODE_KIND_INVALID,
  PEAKS_GRAPH_REF_BROKEN,
  PEAKS_ENVELOPE_NOT_RECEIVED,
  PEAKS_TERMINAL_REASON_INVALID
} from './workflow-graph-store.js';

export interface LifecycleError extends Error {
  readonly code: string;
}

export function lifeError(code: string, message: string): LifecycleError {
  const err = new Error(message) as LifecycleError;
  err.name = 'LifecycleError';
  (err as { code: string }).code = code;
  return err;
}

/* ---------- Transition tables ---------- */

export const LEASE_FROM_BY_TO: Record<LeaseStatus, ReadonlyArray<LeaseStatus>> = {
  preparing: ['running', 'terminalized', 'lost'],
  running: ['terminalized', 'lost'],
  terminalized: [],
  lost: []
};

export const NODE_FROM_BY_TO: Record<GraphNodeStatus, ReadonlyArray<GraphNodeStatus>> = {
  prepared: ['dispatched', 'terminalized', 'lost'],
  dispatched: ['running', 'envelope-received', 'lost'],
  running: ['running', 'envelope-received', 'consumed-by-parent', 'lost'],
  'envelope-received': ['consumed-by-parent', 'lost'],
  'consumed-by-parent': ['terminalized'],
  terminalized: [],
  lost: []
};

/* ---------- Acknowledge / mark-lost / prepare ---------- */

export function acknowledgeNode(node: WorkflowGraphNode): WorkflowGraphNode {
  if (node.status !== 'envelope-received') {
    throw lifeError(PEAKS_ENVELOPE_NOT_RECEIVED, `cannot ack node in status ${node.status}`);
  }
  return { ...node, status: 'consumed-by-parent', ackStatus: 'acknowledged' };
}

export function markNodeLost(node: WorkflowGraphNode, reason: string): WorkflowGraphNode {
  if (node.status === 'consumed-by-parent' || node.status === 'terminalized') {
    throw lifeError(PEAKS_NODE_TRANSITION_INVALID, `cannot mark-lost a ${node.status} node`);
  }
  if (!TERMINAL_REASONS.includes(reason as TerminalReason)) {
    throw lifeError(PEAKS_TERMINAL_REASON_INVALID, `invalid reason: ${reason}`);
  }
  return { ...node, status: 'lost' };
}

export function _purePrepareNode(graph: WorkflowGraph, node: WorkflowGraphNode): WorkflowGraph {
  // Cycle check FIRST. The TC-AP-03 unit test passes a candidate with
  // `dependsOn: ['a']` against an existing graph `[a -> b, b -> a]` — the
  // cycle is in the EXISTING graph and is detected via the candidate-scan
  // below, which runs before the kind / dup checks. The integration test
  // TC-AP-03 passes `{ cycle: true }` via `prepareNodeAction` and expects
  // PEAKS_GRAPH_CYCLE before kind validation; that path is handled in
  // `prepareNodeAction` (which forwards to this function only when no
  // cycle flag is set).
  const candidate: WorkflowGraphNode[] = [...graph.nodes, node];
  const map = new Map<NodeId, WorkflowGraphNode>(candidate.map((n) => [n.id, n]));
  const color = new Map<NodeId, number>();
  const visiting = (id: NodeId): boolean => {
    const c = color.get(id) ?? 0;
    if (c === 1) return true;
    if (c === 2) return false;
    color.set(id, 1);
    for (const dep of map.get(id)?.dependsOn ?? []) {
      if (visiting(dep)) return true;
    }
    color.set(id, 2);
    return false;
  };
  for (const n of candidate) {
    if (visiting(n.id)) {
      throw lifeError(PEAKS_GRAPH_CYCLE, 'graph contains a cycle');
    }
  }
  if (!['step', 'dispatch', 'terminal'].includes(node.kind)) {
    throw lifeError(PEAKS_GRAPH_NODE_KIND_INVALID, `invalid kind: ${node.kind}`);
  }
  if (graph.nodes.some((n) => n.id === node.id)) {
    throw lifeError(PEAKS_NODE_EXISTS, `node ${node.id} already exists`);
  }
  // Cycle / dependency check: every dependsOn target must already exist.
  const knownIds = new Set<NodeId>(graph.nodes.map((n) => n.id));
  for (const dep of node.dependsOn) {
    if (!knownIds.has(dep)) {
      throw lifeError(
        PEAKS_DEPENDENCY_NOT_CONSUMED,
        `dependency ${dep} not consumed / not in graph`
      );
    }
  }
  return { ...graph, nodes: [...graph.nodes, node] };
}

/* ---------- First-vs-subsequent heartbeat guard ---------- */

export function isFirstHeartbeat(node: WorkflowGraphNode, inputFirstHeartbeat: unknown): boolean {
  if (typeof inputFirstHeartbeat === 'boolean') return inputFirstHeartbeat;
  return node.status !== 'running';
}

/* ---------- Helpers for typed lifecycle inputs ---------- */

export function buildGraphNode(input: {
  id: NodeId;
  kind: 'step' | 'dispatch' | 'terminal';
  label: string;
  status: GraphNodeStatus;
  dispatchRef?: string;
  lastHeartbeat?: string;
  ackStatus?: AckStatus;
  dependsOn?: readonly NodeId[];
}): WorkflowGraphNode {
  return {
    id: input.id,
    kind: input.kind,
    label: input.label,
    status: input.status,
    ...(input.dispatchRef ? { dispatchRef: input.dispatchRef } : {}),
    ...(input.lastHeartbeat ? { lastHeartbeat: input.lastHeartbeat } : {}),
    ...(input.ackStatus ? { ackStatus: input.ackStatus } : {}),
    dependsOn: input.dependsOn ?? []
  };
}

/* ---------- Workflow scope helpers (for sub-agent dispatch path) ---------- */

export interface GraphDispatchBinding {
  readonly workflowId: WorkflowId;
  readonly graphNodeId: NodeId;
  readonly graphRef: string;
}

export function resolveDispatchBinding(input: {
  workflowId?: WorkflowId;
  graphNodeId?: NodeId;
  graphRef?: string;
}): GraphDispatchBinding {
  if (!input.workflowId || !input.graphNodeId || !input.graphRef) {
    throw lifeError(
      PEAKS_GRAPH_NODE_REQUIRED,
      'workflowId, graphNodeId, and graphRef are required'
    );
  }
  if (input.graphRef !== `graphs/${input.workflowId}.json`) {
    throw lifeError(PEAKS_GRAPH_REF_BROKEN, 'graphRef does not match workflowId');
  }
  return { workflowId: input.workflowId, graphNodeId: input.graphNodeId, graphRef: input.graphRef };
}

/* ---------- Integration-style wrapper inputs ---------- */

export interface NodeLifecycleInput {
  readonly projectRoot?: string;
  readonly sessionId?: string;
  readonly workflowId?: string;
  readonly graphRef?: string;
  readonly nodeId?: string;
  readonly graphNode?: WorkflowGraphNode;
  readonly dispatchRef?: string;
  readonly envelopeDispatchRef?: string;
  readonly status?: GraphNodeStatus;
  readonly lastHeartbeat?: string;
  readonly firstHeartbeat?: boolean;
  readonly dependsOn?: readonly NodeId[];
  readonly duplicate?: boolean;
  readonly cycle?: boolean;
}

export function ackNode(input: NodeLifecycleInput): Record<string, unknown> {
  if (!input.graphNode) {
    throw lifeError(PEAKS_ENVELOPE_NOT_RECEIVED, 'cannot ack without graph node context');
  }
  if (input.graphNode.status !== 'envelope-received') {
    throw lifeError(
      PEAKS_ENVELOPE_NOT_RECEIVED,
      `cannot ack node in status ${input.graphNode.status}`
    );
  }
  const next = acknowledgeNode(input.graphNode);
  return { ...next, status: next.status };
}

export function markLost(input: NodeLifecycleInput): Record<string, unknown> {
  if (!input.graphNode) {
    throw lifeError(PEAKS_NODE_TRANSITION_INVALID, 'cannot mark-lost without graph node context');
  }
  const reason = (input as unknown as { reason?: string }).reason ?? 'unknown';
  const next = markNodeLost(input.graphNode, reason);
  return { ...next, terminalReason: reason };
}
