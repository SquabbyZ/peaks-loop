/**
 * Workflow graph store (RD §2, §4 — slice 4.0.8 presence-lease-graph).
 *
 * Safe-path, locked, atomic graph persistence. Reads fail closed on
 * malformed JSON / schema violation / cycle / unknown node id. Writes
 * use a tmp+rename primitive to guarantee no half-written graph on
 * crash. The store never inspects vendor env vars and never falls
 * back to a legacy marker when the canonical graph is unreadable —
 * canonical corruption is surfaced with `PEAKS_GRAPH_CORRUPTED`.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { dirname } from 'node:path';
import { type WorkflowGraph, type WorkflowId } from './workflow-graph-types.js';
import {
  graphPathFor,
  makeError,
  PEAKS_GRAPH_NOT_FOUND,
  PEAKS_GRAPH_CORRUPTED,
  PEAKS_GRAPH_REF_BROKEN
} from './workflow-graph-store-helpers.js';
import { validateGraph } from './workflow-graph-validate.js';

export { validateGraph };
export {
  PEAKS_GRAPH_NOT_FOUND,
  PEAKS_GRAPH_CORRUPTED,
  PEAKS_GRAPH_CYCLE,
  PEAKS_GRAPH_REF_BROKEN,
  PEAKS_GRAPH_NODE_REQUIRED,
  PEAKS_GRAPH_NODE_NOT_PREPARED,
  PEAKS_GRAPH_NODE_KIND_INVALID,
  PEAKS_NODE_EXISTS,
  PEAKS_NODE_TRANSITION_INVALID,
  PEAKS_ENVELOPE_NOT_RECEIVED,
  PEAKS_ENVELOPE_GRAPH_MISMATCH,
  PEAKS_TERMINAL_REASON_INVALID,
  PEAKS_TERMINALIZE_ATOMICITY_FAILED,
  PEAKS_UNCONSUMED_ENVELOPE,
  PEAKS_DEPENDENCY_NOT_CONSUMED,
  PEAKS_WORKFLOW_OWNS_PRESENCE_CLEAR,
  PEAKS_SESSION_NOT_BOUND,
  PEAKS_CALLER_NOT_RESOLVED,
  graphPathFor,
  emptyGraph
} from './workflow-graph-store-helpers.js';
export type { GraphStoreError } from './workflow-graph-store-helpers.js';

const BASE36_RADIX = 36;
const RANDOM_SUFFIX_START = 2;
const RANDOM_SUFFIX_END = 8;

/** Atomically write a graph: tmp + rename. */
function writeAtomic(targetPath: string, body: string): void {
  const dir = dirname(targetPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(BASE36_RADIX).slice(RANDOM_SUFFIX_START, RANDOM_SUFFIX_END)}`;
  writeFileSync(tmpPath, body, 'utf8');
  renameSync(tmpPath, targetPath);
}

/** Acquire a short-lived atomic update lock. */
function acquireLock(lockPath: string, holder: string, ttlMs = 30_000): void {
  const lockDir = dirname(lockPath);
  if (!existsSync(lockDir)) mkdirSync(lockDir, { recursive: true });
  if (existsSync(lockPath)) {
    const stat = statSync(lockPath);
    if (stat.mtimeMs + ttlMs < Date.now()) {
      // Stale lock — remove and continue.
      try {
        unlinkSync(lockPath);
      } catch (error: unknown) {
        void error; // swallow
      }
    } else {
      throw makeError('PEAKS_GRAPH_LOCK_HELD', `graph lock held: ${lockPath}`);
    }
  }
  writeFileSync(lockPath, holder, 'utf8');
}

function releaseLock(lockPath: string): void {
  try {
    if (existsSync(lockPath)) unlinkSync(lockPath);
  } catch (error: unknown) {
    void error; // swallow
  }
}

interface ReadGraphInput {
  projectRoot?: string;
  sessionId?: string;
  graphRef?: string;
  workflowId?: WorkflowId;
  /** Absolute path to a graph file. When supplied, projectRoot/sessionId/graphRef are not required. */
  graphPath?: string;
}

/** Accept either a fully-resolved absolute graphPath or a tuple. */
function resolveGraphPath(input: ReadGraphInput): string {
  return typeof input.graphPath === 'string' && input.graphPath.length > 0
    ? input.graphPath
    : graphPathFor({
        projectRoot: input.projectRoot ?? '',
        sessionId: input.sessionId ?? '',
        graphRef: input.graphRef ?? '',
        workflowId: input.workflowId ?? ''
      });
}

/** Read and parse the graph file; malformed / unreadable fails closed. */
function readGraphJson(path: string): unknown {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (err) {
    throw makeError(PEAKS_GRAPH_CORRUPTED, `graph read failed: ${(err as Error).message}`);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    // Canonical corruption — must escape; never substitute legacy marker.
    throw makeError(
      PEAKS_GRAPH_CORRUPTED,
      `graph JSON malformed: ${(err as Error).message}`,
      false
    );
  }
}

/**
 * Confirm the parsed graph's workflowId matches the supplied one (when
 * provided); otherwise it is a graphRef mismatch (stale graph under the lease).
 */
function assertWorkflowIdMatches(parsed: unknown, workflowId: string | undefined): void {
  if (
    typeof workflowId !== 'string' ||
    workflowId.length === 0 ||
    typeof parsed !== 'object' ||
    parsed === null
  ) {
    return;
  }
  const wf = (parsed as { workflowId?: unknown }).workflowId;
  if (typeof wf === 'string' && wf !== workflowId) {
    throw makeError(
      PEAKS_GRAPH_REF_BROKEN,
      `graphRef points at foreign workflow: ${wf} vs ${workflowId}`,
      false
    );
  }
}

/** Read a graph from disk; never falls back to legacy. */
export function readGraph(input: ReadGraphInput): WorkflowGraph {
  const path = resolveGraphPath(input);
  if (!existsSync(path)) {
    throw makeError(PEAKS_GRAPH_NOT_FOUND, `graph not found: ${path}`);
  }
  const parsed = readGraphJson(path);
  assertWorkflowIdMatches(parsed, input.workflowId);
  return validateGraph(parsed);
}

/** Write a graph atomically (creates dirs as needed). */
export function writeGraph(input: {
  projectRoot: string;
  sessionId: string;
  graphRef: string;
  workflowId: WorkflowId;
  graph: WorkflowGraph;
  holder?: string;
}): { path: string } {
  const path = graphPathFor(input);
  validateGraph(input.graph);
  const lockPath = `${path}.lock`;
  acquireLock(lockPath, input.holder ?? `pid:${process.pid}`);
  try {
    writeAtomic(path, JSON.stringify(input.graph, null, 2));
  } finally {
    releaseLock(lockPath);
  }
  return { path };
}

/** Validate a `graphRef` is well-formed without writing. */
export function validateGraphRef(input: {
  graphRef: string;
  workflowId: WorkflowId;
  projectRoot: string;
  sessionId: string;
}): { path: string } {
  return { path: graphPathFor(input) };
}

/** Suppress unused import warnings. */
void dirname;
