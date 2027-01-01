/**
 * Graph shape validation for the workflow graph store. Split out of
 * `workflow-graph-store.ts` to keep that module under the raw-line cap; every
 * failure is still surfaced as `PEAKS_GRAPH_CORRUPTED`.
 */

import { isArray } from '../../shared/array-guards.js';
import {
  type WorkflowGraph,
  type WorkflowGraphNode,
  type NodeId,
  WORKFLOW_ID_REGEX,
  NODE_ID_REGEX
} from './workflow-graph-types.js';
import { detectCycle, makeError, PEAKS_GRAPH_CORRUPTED } from './workflow-graph-store-helpers.js';

interface GraphShell {
  readonly nodes: WorkflowGraph['nodes'];
  readonly edges: WorkflowGraph['edges'];
}

function isValidWorkflowId(value: unknown): value is string {
  return typeof value === 'string' && WORKFLOW_ID_REGEX.test(value);
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isValidNodeId(value: unknown): value is string {
  return typeof value === 'string' && NODE_ID_REGEX.test(value);
}

function requireGraphLists(g: Partial<WorkflowGraph>): GraphShell {
  // `isArray` (not `Array.isArray`, which is typed `arg is any[]`): the guard
  // here is the same runtime check, but the built-in would widen the node/edge
  // lists to `any[]`, making every access in the loops below an `any` access.
  if (g.nodes === undefined || !isArray(g.nodes))
    throw makeError(PEAKS_GRAPH_CORRUPTED, 'nodes missing');
  if (g.edges === undefined || !isArray(g.edges))
    throw makeError(PEAKS_GRAPH_CORRUPTED, 'edges missing');
  return { nodes: g.nodes, edges: g.edges };
}

/** Validate the top-level fields and return the narrowed node/edge lists. */
function validateGraphHeader(graph: unknown): GraphShell {
  if (typeof graph !== 'object' || graph === null) {
    throw makeError(PEAKS_GRAPH_CORRUPTED, 'graph is not an object');
  }
  const g = graph as Partial<WorkflowGraph>;
  if (!isValidWorkflowId(g.workflowId)) {
    throw makeError(PEAKS_GRAPH_CORRUPTED, 'workflowId missing or invalid');
  }
  if (!isNonEmptyString(g.rootSkill)) {
    throw makeError(PEAKS_GRAPH_CORRUPTED, 'rootSkill missing');
  }
  if (!isOptionalString(g.parentWorkflowId)) {
    throw makeError(PEAKS_GRAPH_CORRUPTED, 'parentWorkflowId must be a string when present');
  }
  const shell = requireGraphLists(g);
  if (g.schemaVersion !== 1) throw makeError(PEAKS_GRAPH_CORRUPTED, 'schemaVersion must be 1');
  return shell;
}

function assertDispatchOnlyFields(n: WorkflowGraphNode): void {
  if (n.kind === 'dispatch') return;
  if (n.dispatchRef !== undefined || n.lastHeartbeat !== undefined) {
    throw makeError(
      PEAKS_GRAPH_CORRUPTED,
      'dispatchRef/lastHeartbeat only valid on dispatch nodes'
    );
  }
}

/** Validate every node; returns the id set and the terminal count. */
function validateGraphNodes(nodes: WorkflowGraph['nodes']): {
  ids: Set<NodeId>;
  terminalCount: number;
} {
  const ids = new Set<NodeId>();
  let terminalCount = 0;
  for (const n of nodes) {
    if (!isValidNodeId(n.id)) {
      throw makeError(PEAKS_GRAPH_CORRUPTED, `invalid node id: ${String(n.id)}`);
    }
    if (ids.has(n.id)) throw makeError(PEAKS_GRAPH_CORRUPTED, `duplicate node id: ${n.id}`);
    ids.add(n.id);
    if (!['step', 'dispatch', 'terminal'].includes(n.kind)) {
      throw makeError(PEAKS_GRAPH_CORRUPTED, `invalid node kind: ${n.kind}`);
    }
    if (!isNonEmptyString(n.label)) {
      throw makeError(PEAKS_GRAPH_CORRUPTED, 'label missing');
    }
    if (!isArray(n.dependsOn)) {
      throw makeError(PEAKS_GRAPH_CORRUPTED, 'dependsOn must be an array');
    }
    if (n.kind === 'terminal') terminalCount += 1;
    assertDispatchOnlyFields(n);
  }
  return { ids, terminalCount };
}

/** Every edge must reference known nodes. */
function validateGraphEdges(edges: WorkflowGraph['edges'], ids: Set<NodeId>): void {
  for (const e of edges) {
    if (typeof e.from !== 'string' || !ids.has(e.from)) {
      throw makeError(PEAKS_GRAPH_CORRUPTED, `edge from unknown node: ${String(e.from)}`);
    }
    if (typeof e.to !== 'string' || !ids.has(e.to)) {
      throw makeError(PEAKS_GRAPH_CORRUPTED, `edge to unknown node: ${String(e.to)}`);
    }
  }
}

/** Every `dependsOn` entry must reference a known node. */
function validateGraphDependencies(nodes: WorkflowGraph['nodes'], ids: Set<NodeId>): void {
  for (const n of nodes) {
    for (const dep of n.dependsOn) {
      if (!ids.has(dep)) {
        throw makeError(PEAKS_GRAPH_CORRUPTED, `dependsOn references unknown node: ${dep}`);
      }
    }
  }
}

/** Validate a graph shape; throw `PEAKS_GRAPH_CORRUPTED` on any violation. */
export function validateGraph(graph: unknown): WorkflowGraph {
  const shell = validateGraphHeader(graph);
  const { ids, terminalCount } = validateGraphNodes(shell.nodes);
  if (terminalCount !== 1) {
    throw makeError(
      PEAKS_GRAPH_CORRUPTED,
      `exactly one terminal node required (got ${terminalCount})`
    );
  }
  validateGraphEdges(shell.edges, ids);
  validateGraphDependencies(shell.nodes, ids);
  if (detectCycle(shell.nodes)) {
    throw makeError(PEAKS_GRAPH_CORRUPTED, 'graph contains a cycle');
  }
  return graph as WorkflowGraph;
}
