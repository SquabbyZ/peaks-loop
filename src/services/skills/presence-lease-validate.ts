/**
 * Shape validation for the canonical presence-lease service.
 *
 * Fail-closed on missing session / unresolved caller. The resolved callerId
 * is passed in as a typed argument; these helpers only check its shape.
 */
import { WORKFLOW_ID_REGEX } from '../workflow/workflow-graph-types.js';
import {
  PEAKS_CALLER_NOT_RESOLVED,
  PEAKS_GRAPH_REF_BROKEN,
  PEAKS_SESSION_NOT_BOUND
} from '../workflow/workflow-graph-store.js';
import { presenceError } from './presence-lease-store.js';

/** Validate `callerId` shape. Returns trimmed value or throws. */
export function validateCallerId(callerId: string | undefined | null): string {
  if (typeof callerId !== 'string') {
    throw presenceError(PEAKS_CALLER_NOT_RESOLVED, 'callerId is not a string');
  }
  const trimmed = callerId.trim();
  if (trimmed.length === 0) {
    throw presenceError(PEAKS_CALLER_NOT_RESOLVED, 'callerId is empty');
  }
  if (!/^[a-zA-Z0-9._-]{1,200}$/.test(trimmed)) {
    throw presenceError(PEAKS_CALLER_NOT_RESOLVED, `callerId shape invalid: ${trimmed}`);
  }
  return trimmed;
}

export function validateSessionId(sessionId: string | undefined | null): string {
  if (typeof sessionId !== 'string' || sessionId.length === 0) {
    throw presenceError(PEAKS_SESSION_NOT_BOUND, 'sessionId is required');
  }
  if (!WORKFLOW_ID_REGEX.test(sessionId)) {
    throw presenceError(PEAKS_SESSION_NOT_BOUND, `sessionId shape invalid: ${sessionId}`);
  }
  return sessionId;
}

export function validateWorkflowId(workflowId: string | undefined | null): string {
  if (typeof workflowId !== 'string' || workflowId.length === 0) {
    throw presenceError(PEAKS_GRAPH_REF_BROKEN, 'workflowId required');
  }
  if (!WORKFLOW_ID_REGEX.test(workflowId)) {
    throw presenceError(PEAKS_GRAPH_REF_BROKEN, `workflowId shape invalid: ${workflowId}`);
  }
  return workflowId;
}
