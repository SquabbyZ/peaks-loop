/**
 * Coverage and exception-flow dimensions for the test-case score.
 */

/* eslint-disable no-magic-numbers -- the C01–C14 matrix and weights are fixed by PRD v8 */

import type { TestCaseDeduction } from './quality-testcase-types.js';
import type { TestCaseRecord } from './quality-testcases-input.js';

export function groupByFunctionPoint(
  records: readonly TestCaseRecord[]
): Map<string, TestCaseRecord[]> {
  const groups = new Map<string, TestCaseRecord[]>();
  for (const record of records) {
    const key = record.functionPoint.length > 0 ? record.functionPoint : 'all';
    const list = groups.get(key) ?? [];
    list.push(record);
    groups.set(key, list);
  }
  return groups;
}

function hasNonPositiveTag(record: TestCaseRecord): boolean {
  return record.tags.some((tag) => tag !== 'C01');
}

export function scoreCoverage(
  groups: ReadonlyMap<string, TestCaseRecord[]>,
  records: readonly TestCaseRecord[],
  deductions: TestCaseDeduction[]
): number {
  let penalty = 0;
  for (const [feature, cases] of groups) {
    const positives = cases.filter((record) => record.tags.includes('C01')).length;
    if (positives === 0) {
      penalty += 20;
      deductions.push({
        caseId: feature,
        dimension: 'coverage_completeness',
        reason: `function point ${feature} has no positive (C01) case`
      });
    }
    const exceptions = cases.filter(hasNonPositiveTag).length;
    const missing = Math.max(0, 3 - exceptions);
    if (missing > 0) {
      penalty += missing * 20;
      deductions.push({
        caseId: feature,
        dimension: 'coverage_completeness',
        reason: `function point ${feature} has ${exceptions} exception/boundary case(s); 3 required`
      });
    }
  }
  for (const dimension of ['C01', 'C02', 'C03', 'C12']) {
    if (!records.some((record) => record.tags.includes(dimension))) {
      penalty += 10;
      deductions.push({
        caseId: 'all',
        dimension: 'coverage_completeness',
        reason: `dimension ${dimension} is not covered`
      });
    }
  }
  return Math.max(0, 100 - penalty);
}

export function scoreExceptionFlow(
  groups: ReadonlyMap<string, TestCaseRecord[]>,
  deductions: TestCaseDeduction[]
): number {
  if (groups.size === 0) return 0;
  let ratioSum = 0;
  for (const [feature, cases] of groups) {
    const exceptions = cases.filter(hasNonPositiveTag).length;
    ratioSum += Math.min(1, exceptions / 3);
    if (exceptions < 3) {
      deductions.push({
        caseId: feature,
        dimension: 'exception_flow_coverage',
        reason: `function point ${feature} needs ${3 - exceptions} more exception/boundary case(s)`
      });
    }
  }
  return Math.round((100 * ratioSum) / groups.size);
}
