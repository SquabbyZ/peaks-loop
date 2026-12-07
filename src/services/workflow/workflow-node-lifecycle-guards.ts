/**
 * Lease-transition guards for `workflow-node-lifecycle.ts`. Extracted so that
 * module stays under the 300 raw-line cap; validation order and error codes
 * are unchanged.
 */

import { type LeaseStatus, type TerminalReason, TERMINAL_REASONS } from './workflow-graph-types.js';
import { PEAKS_GRAPH_REF_BROKEN, PEAKS_TERMINAL_REASON_INVALID } from './workflow-graph-store.js';
import { lifeError } from './workflow-node-lifecycle-pure.js';

/** graphRef consistency check (RD §3) — fail closed on a mismatch. */
export function assertGraphRefConsistent(input: Record<string, unknown>): void {
  if (typeof input.workflowId === 'string' && typeof input.graphRef === 'string') {
    const expected = `graphs/${input.workflowId}.json`;
    if (input.graphRef !== expected) {
      throw lifeError(
        PEAKS_GRAPH_REF_BROKEN,
        `graphRef ${input.graphRef} does not match workflowId ${input.workflowId}`
      );
    }
  }
}

/** Terminal transitions require a valid reason; `terminalized` must be known. */
export function applyTerminalReason(
  to: LeaseStatus,
  input: Record<string, unknown>,
  result: Record<string, unknown>
): void {
  if (to !== 'terminalized' && to !== 'lost') return;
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
