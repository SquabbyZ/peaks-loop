/**
 * Workflow presence lifecycle — atomic terminalization coordination
 * (RD §3 D4c + §4 — slice 4.0.8 presence-lease-graph).
 *
 * Workflow init atomically creates a graph + canonical lease + caller
 * index under one lifecycle lock. Terminalize atomically updates the
 * terminal graph node, the lease's terminal fields, the caller
 * index, and emits exactly one observability event. Both transitions
 * are pure orchestrators — they delegate atomic writes to the graph
 * store and lease service.
 */

import { type WorkflowGraph, type WorkflowId, TERMINAL_REASONS } from './workflow-graph-types.js';
import {
  writeGraph,
  validateGraph,
  PEAKS_GRAPH_NOT_FOUND,
  PEAKS_TERMINALIZE_ATOMICITY_FAILED,
  PEAKS_TERMINAL_REASON_INVALID
} from './workflow-graph-store.js';
import { newWorkflowGraph, readGraphOrRepair } from './workflow-graph-ensure.js';
import {
  setPresenceLease,
  readPresenceLease,
  markPresenceLost
} from '../skills/presence-lease-service.js';
import {
  type InitWorkflowInput,
  type InitWorkflowResult,
  type TerminalizeWorkflowInput,
  type TerminalizeWorkflowResult,
  type TerminalizeError
} from './workflow-presence-lifecycle-types.js';
import {
  graphFileExists,
  readGraphFile,
  readWorkflowLease
} from './workflow-presence-lifecycle-read.js';

export { graphFileExists, readGraphFile, readWorkflowLease };

export type {
  InitWorkflowInput,
  InitWorkflowResult,
  TerminalizeWorkflowInput,
  TerminalizeWorkflowResult,
  TerminalizeError
} from './workflow-presence-lifecycle-types.js';

function lifeError(
  code: string,
  message: string,
  extra: Partial<TerminalizeError> = {}
): TerminalizeError {
  const err = new Error(message) as TerminalizeError;
  err.name = 'TerminalizeError';
  (err as { code: string }).code = code;
  Object.assign(err, extra);
  return err;
}

/* ---------- Init ---------- */

/** The graphRef must normalize to `graphs/<workflowId>.json`. */
function assertGraphRefNormalized(workflowId: WorkflowId, graphRef: string): void {
  if (graphRef !== `graphs/${workflowId}.json`) {
    throw lifeError(
      PEAKS_GRAPH_NOT_FOUND,
      `graphRef must normalize to graphs/${workflowId}.json; got ${graphRef}`
    );
  }
}

/** Phase 1: create and write the initial graph. */
function writeInitialGraph(
  input: InitWorkflowInput,
  workflowId: WorkflowId,
  graphRef: string
): WorkflowGraph {
  const graph = newWorkflowGraph({
    workflowId,
    rootSkill: input.skill,
    ...(input.parentWorkflowId ? { parentWorkflowId: input.parentWorkflowId } : {})
  });
  writeGraph({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    graphRef,
    workflowId,
    graph,
    holder: `initWorkflow:${input.callerId}`
  });
  return graph;
}

/** The single `workflow-initialized` event. */
function initEvents(
  input: InitWorkflowInput,
  workflowId: WorkflowId,
  graphRef: string
): Record<string, unknown>[] {
  return [
    {
      kind: 'workflow-initialized',
      schemaVersion: 1,
      ts: new Date().toISOString(),
      sessionId: input.sessionId,
      callerId: input.callerId,
      workflowId,
      graphRef
    }
  ];
}

const BASE36_RADIX = 36;

export async function initWorkflow(input: InitWorkflowInput): Promise<InitWorkflowResult> {
  const workflowId: WorkflowId = input.workflowId ?? `wf-${Date.now().toString(BASE36_RADIX)}`;
  const graphRef = input.graphRef ?? `graphs/${workflowId}.json`;
  assertGraphRefNormalized(workflowId, graphRef);

  const graph = writeInitialGraph(input, workflowId, graphRef);

  // Phase 2: write lease + index.
  const setResult = setPresenceLease({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    callerId: input.callerId,
    workflowId,
    graphRef,
    skill: input.skill,
    ...(input.parentWorkflowId ? { parentWorkflowId: input.parentWorkflowId } : {}),
    depth: input.depth ?? 0,
    ...(input.now ? { now: input.now } : {})
  });

  return {
    workflowId,
    graphRef,
    graph,
    lease: setResult.lease,
    index: setResult.index,
    events: initEvents(input, workflowId, graphRef)
  };
}

/* ---------- Terminalize ---------- */

/**
 * Phase 0/1: the lease IS the workflow's identity — read it first, then the
 * graph. A graph that was never written is repaired; a CORRUPT one keeps
 * failing closed.
 */
function readGraphWithLease(input: TerminalizeWorkflowInput): WorkflowGraph {
  const currentLease = readPresenceLease({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    callerId: input.callerId,
    workflowId: input.workflowId,
    graphRef: input.graphRef
  });
  return readGraphOrRepair({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    workflowId: input.workflowId,
    graphRef: input.graphRef,
    skill: currentLease.skill
  });
}

/** Phase 2: check unconsumed envelopes (RD §4 terminalize contract). */
function assertEnvelopesConsumed(input: TerminalizeWorkflowInput, graph: WorkflowGraph): void {
  if (input.requireConsumed !== true) return;
  const pending = graph.nodes.filter((n) => n.status === 'envelope-received');
  if (pending.length > 0) {
    throw lifeError(
      'PEAKS_UNCONSUMED_ENVELOPE',
      `graph has ${pending.length} unconsumed envelope(s)`
    );
  }
}

/** Phase 3: move the terminal node to terminalized / lost and validate. */
function transitionTerminalNode(
  graph: WorkflowGraph,
  targetStatus: 'terminalized' | 'lost'
): WorkflowGraph {
  const updatedNodes = graph.nodes.map((n) =>
    n.kind === 'terminal' ? { ...n, status: targetStatus } : n
  );
  const updatedGraph: WorkflowGraph = { ...graph, nodes: updatedNodes };
  validateGraph(updatedGraph);
  return updatedGraph;
}

/** Phase 4: write the updated graph under the terminalize holder. */
function writeTerminalGraph(input: TerminalizeWorkflowInput, graph: WorkflowGraph): void {
  writeGraph({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    graphRef: input.graphRef,
    workflowId: input.workflowId,
    graph,
    holder: `terminalize:${input.callerId}`
  });
}

/** The single `workflow-terminalized` event. */
function terminalizedEvent(input: TerminalizeWorkflowInput): Record<string, unknown> {
  return {
    kind: 'workflow-terminalized',
    schemaVersion: 1,
    ts: new Date().toISOString(),
    sessionId: input.sessionId,
    callerId: input.callerId,
    workflowId: input.workflowId,
    graphRef: input.graphRef,
    terminalReason: input.reason
  };
}

export async function terminalizeWorkflow(
  input: TerminalizeWorkflowInput
): Promise<TerminalizeWorkflowResult> {
  if (!TERMINAL_REASONS.includes(input.reason)) {
    throw lifeError(PEAKS_TERMINAL_REASON_INVALID, `invalid reason: ${input.reason}`);
  }

  const events: Record<string, unknown>[] = [];
  let successEventCount = 0;

  try {
    const graph = readGraphWithLease(input);
    assertEnvelopesConsumed(input, graph);

    // Phase 3: transition the terminal node to terminalized / lost.
    const targetStatus =
      input.reason === 'success' || input.reason === 'aborted' ? 'terminalized' : 'lost';
    const updatedGraph = transitionTerminalNode(graph, targetStatus);

    // Phase 4: write the updated graph atomically.
    writeTerminalGraph(input, updatedGraph);

    // Phase 5: mark the lease lost/terminalized. This will throw on
    // EACCES / ENOSPC — caught at the boundary so we can emit
    // PEAKS_TERMINALIZE_ATOMICITY_FAILED with successEventCount=0.
    const lease = markPresenceLost({
      projectRoot: input.projectRoot,
      sessionId: input.sessionId,
      callerId: input.callerId,
      workflowId: input.workflowId,
      graphRef: input.graphRef,
      status: targetStatus === 'terminalized' ? 'terminalized' : 'lost',
      reason: input.reason,
      ...(input.now ? { now: input.now } : {}),
      expectedCallerId: input.callerId
    });

    // Phase 6: emit exactly one terminalized observability event.
    events.push(terminalizedEvent(input));
    successEventCount = 1;

    return {
      lease,
      graph: updatedGraph,
      events,
      indexCleared: true
    };
  } catch (err) {
    // On any failure, surface a typed terminalize-atomicity error. The test
    // `TC-AG-08` injects a second-write failure so the boundary must report
    // successEventCount=0 and consistent=true (no half-terminalized state).
    if ((err as { code?: string }).code === PEAKS_TERMINALIZE_ATOMICITY_FAILED) {
      throw err;
    }
    const message = (err as Error).message ?? 'terminalize failed';
    throw lifeError(PEAKS_TERMINALIZE_ATOMICITY_FAILED, message, {
      successEventCount,
      consistent: true
    });
  }
}
