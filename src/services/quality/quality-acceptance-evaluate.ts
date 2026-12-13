/**
 * Evaluate product acceptance: parse the criteria, gather the evidence, mark
 * covered / gap / not-run, and render the report. A missing or unreadable check
 * is NOT-RUN, never covered.
 */

import {
  type AcceptanceReport,
  type CriterionResult,
  type ProposedVerdict,
  type RecordedDecision
} from './quality-acceptance-types.js';
import { mapCriterion, parseCriteria } from './quality-acceptance-parse.js';
import { caseEvidenceOf, resultsFor, type CaseEvidence } from './quality-acceptance-evidence.js';
import { finalizeAcceptance } from './quality-acceptance-report.js';
import { QualityInputError } from './quality-types.js';

export type EvaluateInput = {
  readonly projectRoot: string;
  readonly releaseId: string;
  readonly stage: string;
  readonly criteriaText: string;
  readonly casesText?: string | null;
  readonly casesPath?: string | null;
  readonly decision: RecordedDecision | null;
  readonly now: string;
};

function casesFrom(input: EvaluateInput): CaseEvidence | null {
  if (input.casesText === undefined || input.casesText === null) return null;
  if (input.casesPath === undefined || input.casesPath === null) return null;
  return caseEvidenceOf(input.casesText, input.casesPath);
}

function verdictOf(results: readonly CriterionResult[]): ProposedVerdict {
  if (results.every((result) => result.status === 'covered')) return 'accept';
  if (results.some((result) => result.status === 'gap')) return 'reject';
  return 'not-run';
}

export function evaluateAcceptance(input: EvaluateInput): AcceptanceReport {
  const parsed = parseCriteria(input.criteriaText);
  if (parsed.length === 0) {
    throw new QualityInputError(
      'QUALITY_ACCEPTANCE_CRITERIA_MISSING',
      'the acceptance criteria file has no criterion'
    );
  }
  const cases = casesFrom(input);
  const criteria = parsed.map((criterion) => mapCriterion(criterion));
  const results = resultsFor({
    projectRoot: input.projectRoot,
    releaseId: input.releaseId,
    stage: input.stage,
    criteria,
    cases
  });
  const proposedVerdict = verdictOf(results);
  if (input.decision === 'accept' && proposedVerdict !== 'accept') {
    throw new QualityInputError(
      'QUALITY_ACCEPTANCE_NOT_COVERED',
      'acceptance was refused: at least one criterion is a gap or not-run'
    );
  }
  return finalizeAcceptance({
    projectRoot: input.projectRoot,
    now: input.now,
    releaseId: input.releaseId,
    stage: input.stage,
    decision: input.decision,
    results,
    proposedVerdict
  });
}
