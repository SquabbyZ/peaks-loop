export interface DispatchFact {
  readonly sliceRid: string;
  readonly createdAt: string;
  readonly totalTokens: number;
}

export interface GateFact {
  readonly sliceRid: string;
  readonly at: string;
  readonly outcome: string;
  readonly gateId: string;
}

export interface RidEvidence {
  readonly rid: string;
  readonly dispatchCount: number;
  readonly firstDispatchAt: string | null;
  readonly lastDispatchAt: string | null;
  readonly gatePass: number;
  readonly gateFail: number;
  readonly firstFailureAt: string | null;
  readonly firstFailureGateId: string | null;
  readonly tokensBeforeFailure: number | null;
}

interface RidFacts {
  readonly dispatches: DispatchFact[];
  readonly gates: GateFact[];
}

function factsFor(byRid: Map<string, RidFacts>, rid: string): RidFacts {
  const existing = byRid.get(rid);
  if (existing !== undefined) return existing;
  const created: RidFacts = { dispatches: [], gates: [] };
  byRid.set(rid, created);
  return created;
}

function countOutcome(gates: readonly GateFact[], outcome: string): number {
  let count = 0;
  for (const gate of gates) {
    if (gate.outcome === outcome) count += 1;
  }
  return count;
}

function firstFailure(gates: readonly GateFact[]): GateFact | null {
  let earliest: GateFact | null = null;
  for (const gate of gates) {
    if (gate.outcome !== 'fail') continue;
    if (earliest === null || Date.parse(gate.at) < Date.parse(earliest.at)) earliest = gate;
  }
  return earliest;
}

function extremeDispatchAt(
  dispatches: readonly DispatchFact[],
  pick: 'min' | 'max'
): string | null {
  let chosen: string | null = null;
  for (const fact of dispatches) {
    if (chosen === null) {
      chosen = fact.createdAt;
      continue;
    }
    const later = Date.parse(fact.createdAt) > Date.parse(chosen);
    if (pick === 'min' ? !later : later) chosen = fact.createdAt;
  }
  return chosen;
}

function tokensBeforeFailure(
  dispatches: readonly DispatchFact[],
  firstFailureAt: string | null
): number | null {
  if (firstFailureAt === null) return null;
  const cutoff = Date.parse(firstFailureAt);
  let total = 0;
  for (const fact of dispatches) {
    if (Date.parse(fact.createdAt) <= cutoff) total += fact.totalTokens;
  }
  return total;
}

function buildRow(rid: string, facts: RidFacts): RidEvidence {
  const failure = firstFailure(facts.gates);
  return {
    rid,
    dispatchCount: facts.dispatches.length,
    firstDispatchAt: extremeDispatchAt(facts.dispatches, 'min'),
    lastDispatchAt: extremeDispatchAt(facts.dispatches, 'max'),
    gatePass: countOutcome(facts.gates, 'pass'),
    gateFail: countOutcome(facts.gates, 'fail'),
    firstFailureAt: failure === null ? null : failure.at,
    firstFailureGateId: failure === null ? null : failure.gateId,
    tokensBeforeFailure: tokensBeforeFailure(facts.dispatches, failure === null ? null : failure.at)
  };
}

export function deriveRidEvidence(
  dispatches: readonly DispatchFact[],
  gates: readonly GateFact[]
): readonly RidEvidence[] {
  const byRid = new Map<string, RidFacts>();
  for (const fact of dispatches) factsFor(byRid, fact.sliceRid).dispatches.push(fact);
  for (const gate of gates) factsFor(byRid, gate.sliceRid).gates.push(gate);

  const rows: RidEvidence[] = [];
  for (const rid of [...byRid.keys()].sort()) {
    const facts = byRid.get(rid);
    if (facts !== undefined) rows.push(buildRow(rid, facts));
  }
  return rows;
}
