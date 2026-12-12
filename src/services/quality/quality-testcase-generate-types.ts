/**
 * Types for requirement-to-test-case generation, evaluation and revision.
 */

import type { ScoreDimension } from './quality-types.js';
import type { TestCaseDeduction } from './quality-testcase-types.js';
import type { TestCaseVerdict } from './quality-testcases-score.js';

export type ApiEndpoint = { readonly method: string; readonly path: string };

export type RequirementAnalysis = {
  readonly title: string;
  readonly slug: string;
  readonly functionPoint: string;
  readonly boundaryValue: number;
  readonly states: readonly string[];
  readonly endpoints: readonly ApiEndpoint[];
  readonly ui: boolean;
  readonly performance: boolean;
};

export type AutomationCandidate = {
  readonly candidate: boolean;
  readonly reason: string;
};

export type GeneratedCase = {
  readonly id: string;
  readonly title: string;
  readonly functionPoint: string;
  readonly preconditions: string;
  readonly steps: readonly string[];
  readonly expected: string;
  readonly assertions: string;
  readonly tags: readonly string[];
  readonly priority: string;
  readonly type: string;
  readonly testData: string;
  readonly cleanup: string;
  readonly owner: string;
  readonly httpStatus: string;
  readonly businessCode: string;
  readonly keyFields: string;
  readonly automation: AutomationCandidate;
  /** The strategy or standard that produced the case, for the coverage report. */
  readonly source: string;
};

export type CaseSeed = Omit<
  GeneratedCase,
  | 'id'
  | 'functionPoint'
  | 'owner'
  | 'automation'
  | 'source'
  | 'httpStatus'
  | 'businessCode'
  | 'keyFields'
> & {
  readonly source: string;
  readonly automation?: AutomationCandidate;
  readonly httpStatus?: string;
  readonly businessCode?: string;
  readonly keyFields?: string;
};

export type StandardsCoverage = {
  readonly strategies: readonly string[];
  readonly api: readonly string[];
  readonly functional: readonly string[];
  readonly performance: string;
  readonly automation: string;
};

export type ScoredCaseSet = {
  readonly total: number;
  readonly verdict: TestCaseVerdict;
  readonly dimensions: readonly ScoreDimension[];
  readonly deductions: readonly TestCaseDeduction[];
};

export type ChangedSummary = {
  readonly originalCases: number;
  readonly addedCases: number;
  readonly keptCases: number;
  readonly revisedCases: number;
};

export type EvaluationResult = {
  readonly markdown: string;
  readonly before: ScoredCaseSet;
  readonly after: ScoredCaseSet;
  readonly supplements: readonly GeneratedCase[];
  readonly changed: ChangedSummary;
  readonly humanConfirmationRequired: true;
};
