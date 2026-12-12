/**
 * The deterministic five-dimension test-case score.
 *
 * Weights are frozen: coverage 25%, assertion quality 25%, exception-flow
 * coverage 20%, executability 15%, maintainability 15%. Every deduction names a
 * case id and a reason; no raw cell value is copied into a reason.
 */

/* eslint-disable no-magic-numbers -- the weights and thresholds are fixed by PRD v8 */

import type { ScoreDimension } from './quality-types.js';
import type { TestCaseDeduction, TestCaseMutEvidence } from './quality-testcase-types.js';
import type { TestCaseRecord } from './quality-testcases-input.js';
import { scoreAssertions } from './quality-testcases-assertion.js';
import {
  groupByFunctionPoint,
  scoreCoverage,
  scoreExceptionFlow
} from './quality-testcases-coverage.js';
import { scoreExecutability, scoreMaintainability } from './quality-testcases-maintenance.js';

export const TESTCASE_WEIGHTS = {
  coverage_completeness: 0.25,
  assertion_quality: 0.25,
  exception_flow_coverage: 0.2,
  executability: 0.15,
  maintainability: 0.15
} as const;

export const TESTCASE_DIMENSION_MINIMUM = 70;
export const DEFAULT_TESTCASE_THRESHOLD = 85;

export type TestCaseVerdict = 'pass' | 'needs-supplement' | 'reject';

export type TestCaseScore = {
  readonly dimensions: readonly ScoreDimension[];
  readonly total: number;
  readonly verdict: TestCaseVerdict;
  readonly deductions: readonly TestCaseDeduction[];
};

type Dim = keyof typeof TESTCASE_WEIGHTS;

function deductionsFor(
  deductions: readonly TestCaseDeduction[],
  dimension: Dim
): TestCaseDeduction[] {
  return deductions.filter((deduction) => deduction.dimension === dimension);
}

function assertionEvidence(count: number, mut: TestCaseMutEvidence | null): string {
  if (mut === null) return `${count} issue(s); peaks-mut evidence not provided`;
  return `${count} issue(s); mutation score ${mut.mutationScore}%; weak-assertion rate ${Math.round(mut.weakAssertionRate * 100)}%`;
}

function buildDimensions(input: {
  readonly scores: {
    readonly coverage: number;
    readonly assertions: number;
    readonly exceptionFlow: number;
    readonly executability: number;
    readonly maintainability: number;
  };
  readonly groups: ReadonlyMap<string, TestCaseRecord[]>;
  readonly records: readonly TestCaseRecord[];
  readonly deductions: readonly TestCaseDeduction[];
  readonly mut: TestCaseMutEvidence | null;
}): ScoreDimension[] {
  const { scores, groups, records, deductions, mut } = input;
  const count = (dimension: Dim): number => deductionsFor(deductions, dimension).length;
  return [
    {
      dimension: 'coverage_completeness',
      score: scores.coverage,
      weight: TESTCASE_WEIGHTS.coverage_completeness,
      evidence: `${groups.size} function point(s); ${count('coverage_completeness')} issue(s)`
    },
    {
      dimension: 'assertion_quality',
      score: scores.assertions,
      weight: TESTCASE_WEIGHTS.assertion_quality,
      evidence: assertionEvidence(count('assertion_quality'), mut)
    },
    {
      dimension: 'exception_flow_coverage',
      score: scores.exceptionFlow,
      weight: TESTCASE_WEIGHTS.exception_flow_coverage,
      evidence: `${count('exception_flow_coverage')} issue(s) across ${groups.size} function point(s)`
    },
    {
      dimension: 'executability',
      score: scores.executability,
      weight: TESTCASE_WEIGHTS.executability,
      evidence: `${count('executability')} issue(s) across ${records.length} case(s)`
    },
    {
      dimension: 'maintainability',
      score: scores.maintainability,
      weight: TESTCASE_WEIGHTS.maintainability,
      evidence: `${count('maintainability')} issue(s) across ${records.length} case(s)`
    }
  ];
}

function verdictFor(
  total: number,
  threshold: number,
  dimensions: readonly ScoreDimension[]
): TestCaseVerdict {
  if (total < 70) return 'reject';
  const below = dimensions.some((dimension) => dimension.score < TESTCASE_DIMENSION_MINIMUM);
  if (total >= threshold && !below) return 'pass';
  return 'needs-supplement';
}

/** Score a parsed case set; the rules decide every number and the verdict. */
export function scoreTestCases(input: {
  readonly records: readonly TestCaseRecord[];
  readonly threshold: number;
  readonly mut: TestCaseMutEvidence | null;
}): TestCaseScore {
  const { records, threshold, mut } = input;
  const deductions: TestCaseDeduction[] = [];
  const groups = groupByFunctionPoint(records);
  const scores = {
    coverage: scoreCoverage(groups, records, deductions),
    assertions: scoreAssertions(records, mut, deductions),
    exceptionFlow: scoreExceptionFlow(groups, deductions),
    executability: scoreExecutability(records, deductions),
    maintainability: scoreMaintainability(records, deductions)
  };
  const dimensions = buildDimensions({ scores, groups, records, deductions, mut });
  const total = Math.round(
    dimensions.reduce((sum, dimension) => sum + dimension.score * dimension.weight, 0)
  );
  return {
    dimensions,
    total,
    verdict: verdictFor(total, threshold, dimensions),
    deductions
  };
}
