/**
 * Assertion-quality rules for the test-case score: the three API layers, weak
 * assertions, per-step expected values and the peaks-mut blend.
 */

/* eslint-disable no-magic-numbers -- penalties and the mut blend are fixed by PRD v8 */

import type { TestCaseDeduction, TestCaseMutEvidence } from './quality-testcase-types.js';
import type { TestCaseRecord } from './quality-testcases-input.js';

const WEAK_ASSERTION = /(?:正常即可|正常就行|不报错就行|无异常即可|no error|works fine)/i;
const ONLY_WEAK = /^(?:正常|无异常|ok|fine|works fine|no error|okay)$/i;
const EXPECTED_MARKER = /(?:->|=>|→|expect|期望|预期|should|返回|显示|=)/i;
const STEP_EXPECTED = /(?:->|=>|→|expect|期望|预期|should|返回|显示)/i;

function isApiCase(record: TestCaseRecord): boolean {
  return (
    /(?:api|http|接口)/i.test(record.type) ||
    record.httpStatus.length > 0 ||
    record.businessCode.length > 0 ||
    record.keyFields.length > 0
  );
}

function assertionLayers(record: TestCaseRecord): {
  readonly http: boolean;
  readonly code: boolean;
  readonly key: boolean;
} {
  const text = record.assertions;
  return {
    http: record.httpStatus.length > 0 || /HTTP\s*\d{3}|status\s*[:=]\s*\d{3}/i.test(text),
    code:
      record.businessCode.length > 0 || /(?:business\s*)?code\s*[:=]|envelope\s+code/i.test(text),
    key:
      record.keyFields.length > 0 ||
      (/(?:data\.|字段|field)/i.test(text) && EXPECTED_MARKER.test(text))
  };
}

function assertionPenaltyFor(record: TestCaseRecord, deductions: TestCaseDeduction[]): number {
  let penalty = 0;
  if (isApiCase(record)) {
    const layers = assertionLayers(record);
    for (const [layer, present] of Object.entries(layers)) {
      if (present) continue;
      penalty += 15;
      deductions.push({
        caseId: record.id,
        dimension: 'assertion_quality',
        reason: `API case ${record.id} is missing the ${layer} assertion layer`
      });
    }
  }
  const assertions = record.assertions.trim();
  if (assertions.length === 0 || WEAK_ASSERTION.test(assertions) || ONLY_WEAK.test(assertions)) {
    deductions.push({
      caseId: record.id,
      dimension: 'assertion_quality',
      reason: `case ${record.id} has a missing or weak assertion`
    });
    return penalty + 15;
  }
  const steps = record.steps.split(/<br\s*\/?>|;|\r?\n/i).filter((step) => step.trim());
  if (steps.length === 0 || steps.some((step) => !STEP_EXPECTED.test(step))) {
    deductions.push({
      caseId: record.id,
      dimension: 'assertion_quality',
      reason: `case ${record.id} has a step with no explicit expected value`
    });
    return penalty + 8;
  }
  return penalty;
}

export function scoreAssertions(
  records: readonly TestCaseRecord[],
  mut: TestCaseMutEvidence | null,
  deductions: TestCaseDeduction[]
): number {
  let penalty = 0;
  for (const record of records) {
    penalty += assertionPenaltyFor(record, deductions);
  }
  const ruleScore = Math.max(0, 100 - penalty);
  if (mut === null) return ruleScore;
  return Math.round(ruleScore * 0.7 + mut.mutationScore * 0.3);
}
