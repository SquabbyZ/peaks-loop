/**
 * Read-only projections for the workflow presence lifecycle — the lease read
 * and the graph-file probes used by hooks, statusline and tests. Split out of
 * `workflow-presence-lifecycle.ts` to keep that module under the raw-line cap.
 */

import { existsSync, readFileSync } from 'node:fs';

import { graphPathFor } from './workflow-graph-store.js';
import { readPresenceLease } from '../skills/presence-lease-service.js';

export function readWorkflowLease(
  projectRoot: string,
  sessionId: string,
  callerId: string,
  workflowId: string
) {
  return readPresenceLease({
    projectRoot,
    sessionId,
    callerId,
    workflowId,
    graphRef: `graphs/${workflowId}.json`
  });
}

export function graphFileExists(
  projectRoot: string,
  sessionId: string,
  workflowId: string
): boolean {
  const path = graphPathFor({
    projectRoot,
    sessionId,
    graphRef: `graphs/${workflowId}.json`,
    workflowId
  });
  return existsSync(path);
}

export function readGraphFile(projectRoot: string, sessionId: string, workflowId: string): string {
  const path = graphPathFor({
    projectRoot,
    sessionId,
    graphRef: `graphs/${workflowId}.json`,
    workflowId
  });
  if (!existsSync(path)) {
    throw new Error(`graph not found: ${path}`);
  }
  return readFileSync(path, 'utf8');
}
