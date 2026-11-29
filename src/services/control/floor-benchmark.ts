import type { Criterion } from './criterion.js';
import { evaluatePromotion } from './criterion-promotion.js';
import { replayCriterion } from './criterion-replay.js';
import { validateSliceDeclaration } from './slice-declaration.js';

export interface FloorProbe {
  readonly id: string;
  readonly statement: string;
  readonly run: () => { readonly passed: boolean; readonly detail: string };
}

export interface FloorProbeResult {
  readonly id: string;
  readonly statement: string;
  readonly passed: boolean;
  readonly detail: string;
}

export interface FloorReport {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly results: readonly FloorProbeResult[];
  readonly verdict: 'pass' | 'fail' | 'insufficient-evidence';
}

const PROBE_CRITERION: Criterion = {
  id: 'floor-probe',
  statement: 'floor benchmark probe criterion',
  layer: 'method',
  status: 'candidate',
  predicate: { kind: 'gate-fail-at-least', gateId: 'verify-pipeline', count: 2 },
  supportingTickets: ['rid-1', 'rid-2'],
  promotedAt: null,
  signature: null
};

const VALID_SIGNATURE = {
  decidedBy: 'floor-benchmark',
  decidedAt: '2026-11-29T00:00:00Z',
  verbatimChoice: 'approve'
};

// Every built-in probe calls the real rule it names and reports what actually
// happened, so a regression in the module turns the probe red rather than
// leaving a copy of the rule that can drift.
function checkPromotionRejectsDuplicateSupport(): { passed: boolean; detail: string } {
  const result = evaluatePromotion({
    criterion: { ...PROBE_CRITERION, supportingTickets: ['rid-1', 'rid-1'] },
    tickets: [{ rid: 'rid-1', layer: 'criterion', clearer: true }],
    wouldFireOn: ['rid-1'],
    signature: VALID_SIGNATURE
  });
  const rejected = !result.ok && result.errors.includes('DUPLICATE_SUPPORT');
  return {
    passed: rejected,
    detail: rejected
      ? 'evaluatePromotion refused a duplicated supporting ticket with DUPLICATE_SUPPORT'
      : `expected a DUPLICATE_SUPPORT refusal, got ${result.ok ? 'ok' : result.errors.join(', ')}`
  };
}

function checkReplayReportsUnmeasured(): { passed: boolean; detail: string } {
  const result = replayCriterion(PROBE_CRITERION, []);
  const unmeasured = result.measured === false;
  return {
    passed: unmeasured,
    detail: unmeasured
      ? 'replayCriterion reported measured=false for an empty fact set'
      : 'replayCriterion claimed a measurement from an empty fact set'
  };
}

function checkSliceDeclarationRejectsMissingDiscoveryPoint(): { passed: boolean; detail: string } {
  const result = validateSliceDeclaration({ rid: 'rid-1', kind: 'execution' });
  const rejected = result.ok === false;
  return {
    passed: rejected,
    detail: rejected
      ? 'validateSliceDeclaration refused an execution slice without a discovery point'
      : 'validateSliceDeclaration accepted an execution slice without a discovery point'
  };
}

export const BUILT_IN_PROBES: readonly FloorProbe[] = [
  {
    id: 'promotion-rejects-duplicate-support',
    statement: 'the promotion gate refuses a criterion supported by the same ticket twice',
    run: checkPromotionRejectsDuplicateSupport
  },
  {
    id: 'replay-reports-unmeasured-on-empty-facts',
    statement: 'replay reports an empty fact set as unmeasured, never as a clean run',
    run: checkReplayReportsUnmeasured
  },
  {
    id: 'slice-declaration-rejects-missing-discovery-point',
    statement: 'an execution slice without a discovery point is refused',
    run: checkSliceDeclarationRejectsMissingDiscoveryPoint
  }
];

function runProbe(probe: FloorProbe): FloorProbeResult {
  try {
    const outcome = probe.run();
    return {
      id: probe.id,
      statement: probe.statement,
      passed: outcome.passed,
      detail: outcome.detail
    };
  } catch (error: unknown) {
    return {
      id: probe.id,
      statement: probe.statement,
      passed: false,
      detail: error instanceof Error ? error.message : String(error)
    };
  }
}

// UTF-16 code-unit order, unlike localeCompare, so the same input always
// produces the same report on every machine.
function byId(a: FloorProbeResult, b: FloorProbeResult): number {
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

// Three probes are the floor: a smaller registry is not evidence of a floor.
const MIN_PROBES = 3;

function floorVerdict(total: number, failed: number): FloorReport['verdict'] {
  if (failed > 0) return 'fail';
  if (total < MIN_PROBES) return 'insufficient-evidence';
  return 'pass';
}

export function runFloorBenchmark(probes: readonly FloorProbe[]): FloorReport {
  const results = probes.map(runProbe).sort(byId);
  const passed = results.filter((result) => result.passed).length;
  const failed = results.length - passed;
  return {
    total: results.length,
    passed,
    failed,
    results,
    verdict: floorVerdict(results.length, failed)
  };
}

function passedById(report: FloorReport): Map<string, boolean> {
  const map = new Map<string, boolean>();
  for (const result of report.results) map.set(result.id, result.passed);
  return map;
}

// Reproducible only when both reports cover the same id set and every id keeps
// its outcome; an equal pass count with a different probe is a different floor.
export function checkReproducible(a: FloorReport, b: FloorReport): boolean {
  const left = passedById(a);
  const right = passedById(b);
  if (left.size !== right.size) return false;
  return [...left].every(([id, passed]) => right.get(id) === passed);
}
