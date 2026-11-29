import type { GateFact, RidEvidence } from './evidence-model.js';

export interface EscapeLength {
  readonly rid: string;
  readonly introduction: 'rid-first-dispatch';
  readonly observationsBeforeFailure: number;
  readonly wallClockMs: number | null;
  readonly tokensBeforeFailure: number | null;
  readonly firstFailureGateId: string;
}

function observationsBefore(
  rid: string,
  firstFailureAt: string,
  gates: readonly GateFact[]
): number {
  const cutoff = Date.parse(firstFailureAt);
  let count = 0;
  for (const gate of gates) {
    if (gate.sliceRid === rid && Date.parse(gate.at) < cutoff) count += 1;
  }
  return count;
}

function spanFrom(firstDispatchAt: string, firstFailureAt: string): number {
  return Date.parse(firstFailureAt) - Date.parse(firstDispatchAt);
}

export function computeEscapeLength(
  evidence: readonly RidEvidence[],
  gates: readonly GateFact[]
): readonly EscapeLength[] {
  const rows: EscapeLength[] = [];
  for (const row of evidence) {
    if (row.firstDispatchAt === null || row.firstFailureAt === null) continue;
    if (row.firstFailureGateId === null) continue;
    rows.push({
      rid: row.rid,
      introduction: 'rid-first-dispatch',
      observationsBeforeFailure: observationsBefore(row.rid, row.firstFailureAt, gates),
      wallClockMs: spanFrom(row.firstDispatchAt, row.firstFailureAt),
      tokensBeforeFailure: row.tokensBeforeFailure,
      firstFailureGateId: row.firstFailureGateId
    });
  }
  return rows;
}
