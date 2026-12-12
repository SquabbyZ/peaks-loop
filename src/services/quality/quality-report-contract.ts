/**
 * The shared report contract: every check report and the gate report must
 * expose a rule-computed scorecard, plain-language findings and the four
 * control-loop answers. This module validates the shape; it never changes a
 * score or a verdict.
 */

/* eslint-disable no-magic-numbers -- contract tolerances are protocol constants */

import type {
  ControlLoop,
  GateReport,
  QualityCheckReport,
  QualityFinding,
  Scorecard
} from './quality-types.js';
import type { ContractProblem } from './quality-report-types.js';

export const REPORT_CONTRACT_VERSION = 'report-contract/1';

function plainLanguageProblems(finding: QualityFinding, index: number): ContractProblem[] {
  const problems: ContractProblem[] = [];
  for (const field of ['what', 'why', 'how'] as const) {
    if (finding.plainLanguage[field].trim().length === 0) {
      problems.push({
        field: `findings[${index}].plainLanguage.${field}`,
        message: 'every finding needs a plain-language what/why/how line'
      });
    }
  }
  if (finding.message.trim().length === 0) {
    problems.push({ field: `findings[${index}].message`, message: 'a finding needs a message' });
  }
  return problems;
}

function dimensionProblems(
  dimension: Scorecard['dimensions'][number],
  index: number
): ContractProblem[] {
  const problems: ContractProblem[] = [];
  if (dimension.dimension.trim().length === 0) {
    problems.push({
      field: `scorecard.dimensions[${index}].dimension`,
      message: 'name required'
    });
  }
  if (!Number.isFinite(dimension.score) || dimension.score < 0 || dimension.score > 100) {
    problems.push({
      field: `scorecard.dimensions[${index}].score`,
      message: 'score must be 0..100'
    });
  }
  if (!Number.isFinite(dimension.weight) || dimension.weight <= 0) {
    problems.push({
      field: `scorecard.dimensions[${index}].weight`,
      message: 'weight must be positive'
    });
  }
  if (dimension.evidence.trim().length === 0) {
    problems.push({
      field: `scorecard.dimensions[${index}].evidence`,
      message: 'evidence required'
    });
  }
  return problems;
}

function scorecardProblems(scorecard: Scorecard | null): ContractProblem[] {
  if (scorecard === null) {
    return [{ field: 'scorecard', message: 'a completed report needs a scorecard' }];
  }
  const problems: ContractProblem[] = [];
  if (scorecard.dimensions.length === 0) {
    problems.push({ field: 'scorecard.dimensions', message: 'the scorecard needs dimensions' });
  }
  for (const [index, dimension] of scorecard.dimensions.entries()) {
    problems.push(...dimensionProblems(dimension, index));
  }
  const weight = scorecard.dimensions.reduce((sum, dimension) => sum + dimension.weight, 0);
  if (weight < 0.99 || weight > 1.01) {
    problems.push({ field: 'scorecard.weights', message: `weights must sum to 1 (got ${weight})` });
  }
  const weighted = scorecard.dimensions.reduce(
    (sum, dimension) => sum + dimension.score * dimension.weight,
    0
  );
  if (Math.abs(scorecard.total - weighted) > 1) {
    problems.push({
      field: 'scorecard.total',
      message: `total ${scorecard.total} does not match the weighted sum ${Math.round(weighted * 10) / 10}`
    });
  }
  return problems;
}

function controlLoopProblems(controlLoop: ControlLoop): ContractProblem[] {
  return (['feedbackSource', 'stability', 'observability', 'controllability'] as const)
    .filter((field) => controlLoop[field].trim().length === 0)
    .map((field) => ({
      field: `controlLoop.${field}`,
      message: 'the four control-loop answers are required'
    }));
}

/** Every problem in a check report, or an empty array when the contract holds. */
export function checkReportProblems(report: QualityCheckReport): ContractProblem[] {
  const problems: ContractProblem[] = [];
  const completed = report.status === 'pass' || report.status === 'fail';
  if (completed) problems.push(...scorecardProblems(report.scorecard));
  if (completed && report.findings === null) {
    problems.push({ field: 'findings', message: 'a completed report needs a findings array' });
  }
  for (const [index, finding] of (report.findings ?? []).entries()) {
    problems.push(...plainLanguageProblems(finding, index));
  }
  problems.push(...controlLoopProblems(report.controlLoop));
  if (report.status === 'not-run' && report.reasonCode === null) {
    problems.push({ field: 'reasonCode', message: 'a not-run report needs a reason code' });
  }
  if (report.evidencePath === null) {
    problems.push({ field: 'evidencePath', message: 'every check report needs an evidence path' });
  }
  return problems;
}

/** Every problem in a gate report, or an empty array when the contract holds. */
export function gateReportProblems(report: GateReport): ContractProblem[] {
  const problems: ContractProblem[] = [];
  problems.push(...scorecardProblems(report.scorecard));
  for (const [index, finding] of report.findings.entries()) {
    problems.push(...plainLanguageProblems(finding, index));
  }
  problems.push(...controlLoopProblems(report.controlLoop));
  return problems;
}

/** True when every completed report can be aggregated without a missing field. */
export function contractHolds(problems: readonly ContractProblem[]): boolean {
  return problems.length === 0;
}
