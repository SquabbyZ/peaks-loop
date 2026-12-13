/**
 * Judgment and scoring for the load check: the per-target findings and the
 * scorecard dimensions. Reuses the existing measurement finding shape.
 */

/* eslint-disable no-magic-numbers -- dimension weights are ratios */

import {
  measurementFinding,
  type MeasurementRuleId
} from './quality-measurement-plain-language.js';
import type { LoadEndpointMeasurement, LoadScenarioMeasurement } from './quality-load-types.js';
import type { QualityFinding, ScoreDimension } from './quality-types.js';

const P95_WEIGHT = 0.3;
const P99_WEIGHT = 0.25;
const RPS_WEIGHT = 0.2;
const ERROR_WEIGHT = 0.25;

type Row = {
  readonly p95: number;
  readonly p95Budget: number;
  readonly p99: number;
  readonly p99Budget: number;
  readonly rps: number;
  readonly minRps: number;
  readonly errorRate: number;
  readonly maxErrorRate: number;
};

function scoreBudget(value: number, budget: number): number {
  if (value <= budget) return 100;
  return Math.max(0, 100 - Math.ceil(((value - budget) / budget) * 100));
}

function scoreRps(value: number, minimum: number): number {
  if (value >= minimum) return 100;
  return Math.max(0, Math.round((value / minimum) * 100));
}

function rowOf(entry: LoadEndpointMeasurement | LoadScenarioMeasurement): Row {
  return {
    p95: entry.p95,
    p95Budget: entry.p95BudgetMs,
    p99: entry.p99,
    p99Budget: entry.p99BudgetMs,
    rps: entry.rps,
    minRps: entry.minRps,
    errorRate: entry.errorRate,
    maxErrorRate: entry.maxErrorRate
  };
}

function dimension(
  rows: readonly Row[],
  spec: {
    readonly name: string;
    readonly pick: (row: Row) => number;
    readonly evidence: string;
    readonly weight: number;
  }
): ScoreDimension {
  return {
    dimension: spec.name,
    score: Math.round(rows.reduce((sum, row) => sum + spec.pick(row), 0) / rows.length),
    weight: spec.weight,
    evidence: `${rows.length} target(s); ${spec.evidence}`
  };
}

export function dimensionsOf(collected: {
  readonly endpoints: readonly LoadEndpointMeasurement[];
  readonly scenarios: readonly LoadScenarioMeasurement[];
}): ScoreDimension[] {
  const rows = [
    ...collected.endpoints.map((entry) => rowOf(entry)),
    ...collected.scenarios.map((entry) => rowOf(entry))
  ];
  return [
    dimension(rows, {
      name: 'p95_latency',
      pick: (row) => scoreBudget(row.p95, row.p95Budget),
      evidence: 'p95 against budget',
      weight: P95_WEIGHT
    }),
    dimension(rows, {
      name: 'p99_latency',
      pick: (row) => scoreBudget(row.p99, row.p99Budget),
      evidence: 'p99 against budget',
      weight: P99_WEIGHT
    }),
    dimension(rows, {
      name: 'throughput',
      pick: (row) => scoreRps(row.rps, row.minRps),
      evidence: 'RPS against minimum',
      weight: RPS_WEIGHT
    }),
    dimension(rows, {
      name: 'error_rate',
      pick: (row) => (row.errorRate <= row.maxErrorRate ? 100 : 0),
      evidence: 'error rate against maximum',
      weight: ERROR_WEIGHT
    })
  ];
}

function finding(ruleId: MeasurementRuleId, message: string): QualityFinding {
  return measurementFinding({ checkId: 'load', ruleId, message });
}

function budgetFindings(entry: {
  readonly id: string;
  readonly p95: number;
  readonly p95BudgetMs: number;
  readonly p99: number;
  readonly p99BudgetMs: number;
  readonly rps: number;
  readonly minRps: number;
  readonly samples: number;
}): QualityFinding[] {
  const findings: QualityFinding[] = [];
  if (entry.p95 > entry.p95BudgetMs) {
    findings.push(
      finding(
        'QUALITY_LOAD_P95_OVER_BUDGET',
        `${entry.id}: p95 ${entry.p95}ms exceeds budget ${entry.p95BudgetMs}ms (samples ${entry.samples})`
      )
    );
  }
  if (entry.p99 > entry.p99BudgetMs) {
    findings.push(
      finding(
        'QUALITY_LOAD_P99_OVER_BUDGET',
        `${entry.id}: p99 ${entry.p99}ms exceeds budget ${entry.p99BudgetMs}ms (samples ${entry.samples})`
      )
    );
  }
  if (entry.rps < entry.minRps) {
    findings.push(
      finding(
        'QUALITY_LOAD_RPS_UNDER_MIN',
        `${entry.id}: throughput ${entry.rps} rps is below the minimum ${entry.minRps} rps`
      )
    );
  }
  return findings;
}

export function endpointFindings(entry: LoadEndpointMeasurement): QualityFinding[] {
  return budgetFindings({ ...entry, id: entry.endpointId });
}

export function scenarioFindings(entry: LoadScenarioMeasurement): QualityFinding[] {
  return budgetFindings({ ...entry, id: entry.scenarioId });
}
