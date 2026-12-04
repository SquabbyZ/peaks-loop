/**
 * Read-only evidence reader — joins this session's dispatch records with its
 * gate events by slice rid.
 *
 * Nothing here writes: the dispatch record is an immutable, lifecycle-managed
 * fact and a gate event is an append-only observation, so the evidence is a
 * VIEW derived from them, not a field written back onto either. A record that
 * cannot be parsed is skipped — never counted as a zero-dispatch rid, never a
 * thrown error — because a corrupt file is one unusable fact, not the end of
 * the query.
 */

import {
  deriveRidEvidence,
  type DispatchFact,
  type GateFact,
  type RidEvidence
} from './evidence-model.js';
import { computeEscapeLength, type EscapeLength } from './escape-length.js';
import { readStoredSliceDeclaration } from './slice-declaration-store.js';
import type { SetpointRef } from './slice-declaration.js';
import {
  readActiveDispatchIndex,
  readRecord,
  type DispatchRecord
} from '../dispatch/dispatch-record-writer.js';
import { readObservabilityEvents } from '../observability/observability-service.js';

export interface ControlEvidenceInput {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly rid?: string;
}

/** A row joined with the setpoint the rid declared, or `unset` when none is stored. */
export interface ControlEvidenceRow extends RidEvidence {
  readonly setpoint: SetpointRef;
}

export interface ControlEvidenceReport {
  readonly rid: string | null;
  readonly rows: readonly ControlEvidenceRow[];
  readonly escapes: readonly EscapeLength[];
}

function toDispatchFact(record: DispatchRecord): DispatchFact {
  return {
    sliceRid: record.sliceRid ?? record.requestId,
    createdAt: record.createdAt,
    totalTokens: (record.tokenUsage?.promptTokens ?? 0) + (record.tokenUsage?.completionTokens ?? 0)
  };
}

function readDispatchFacts(projectRoot: string, sessionId: string): readonly DispatchFact[] {
  const index = readActiveDispatchIndex(projectRoot, sessionId);
  const facts: DispatchFact[] = [];
  for (const entry of Object.values(index)) {
    try {
      facts.push(toDispatchFact(readRecord(entry.recordPath)));
    } catch {
      // An unreadable record is one unusable fact; the rest of the index still
      // answers the query. Skipping it is also what keeps it from being counted
      // as a dispatch of zero, which would invent a rid that never dispatched.
      continue;
    }
  }
  return facts;
}

function readGateFacts(projectRoot: string, sessionId: string): readonly GateFact[] {
  const facts: GateFact[] = [];
  for (const event of readObservabilityEvents(projectRoot, sessionId)) {
    if (event.category !== 'gate' || typeof event.sliceRid !== 'string') continue;
    const { outcome, gateId } = event.detail;
    if (typeof outcome !== 'string' || typeof gateId !== 'string') continue;
    facts.push({ sliceRid: event.sliceRid, at: event.ts, outcome, gateId });
  }
  return facts;
}

/** Join each row with the setpoint its rid declared; no stored declaration is `unset`. */
function attachSetpoints(
  projectRoot: string,
  rows: readonly RidEvidence[]
): readonly ControlEvidenceRow[] {
  return rows.map((row) => {
    const stored = readStoredSliceDeclaration(projectRoot, row.rid);
    return {
      ...row,
      setpoint: stored === undefined ? { kind: 'unset' } : stored.declaration.setpoint
    };
  });
}

export function readControlEvidence(input: ControlEvidenceInput): ControlEvidenceReport {
  const dispatches = readDispatchFacts(input.projectRoot, input.sessionId);
  const gates = readGateFacts(input.projectRoot, input.sessionId);
  const rows = deriveRidEvidence(dispatches, gates);
  const escapes = computeEscapeLength(rows, gates);
  const rid = input.rid ?? null;
  if (rid === null) {
    return { rid: null, rows: attachSetpoints(input.projectRoot, rows), escapes };
  }
  return {
    rid,
    rows: attachSetpoints(
      input.projectRoot,
      rows.filter((row) => row.rid === rid)
    ),
    escapes: escapes.filter((row) => row.rid === rid)
  };
}
