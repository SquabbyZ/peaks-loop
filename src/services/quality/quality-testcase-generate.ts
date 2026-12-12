/**
 * Requirement-to-test-case generation and revision, with the existing
 * five-dimension score as the only verdict authority.
 *
 * Generation is deterministic. A below-threshold set is supplemented from the
 * named deductions while the originals stay in the output; a human confirms the
 * final set, and no model can raise a score.
 */

import { writeEvidence } from './quality-evidence.js';
import { analyzeRequirement } from './quality-testcase-analyze.js';
import {
  assignCaseIds,
  caseDraft,
  strategyAndStandardDrafts,
  type CaseDraft
} from './quality-testcase-build.js';
import {
  generationMarkdown,
  renderCaseTable,
  caseRow
} from './quality-testcase-generate-markdown.js';
import type {
  EvaluationResult,
  GeneratedCase,
  RequirementAnalysis,
  StandardsCoverage
} from './quality-testcase-generate-types.js';
import { evaluateAndRevise } from './quality-testcase-evaluate.js';
import type { KnowledgeMatch } from './quality-knowledge-types.js';
import { redactSensitive } from './quality-testcases-sensitivity.js';

export const TESTCASE_GENERATION_SCHEMA = 'quality-testcase-generation/1' as const;
const MIN_TITLE_LENGTH = 3;
const STRATEGY_SOURCES = [
  'positive',
  'negative',
  'boundary',
  'equivalence',
  'state-flow',
  'scenario',
  'priority-type',
  'decision-table'
] as const;

function coverageOf(cases: readonly GeneratedCase[]): StandardsCoverage {
  const strategies = [
    ...new Set(
      cases
        .map((value) => value.source)
        .filter((value) => STRATEGY_SOURCES.includes(value as (typeof STRATEGY_SOURCES)[number]))
    )
  ];
  const api = cases.filter((value) => value.source === 'api').map((value) => value.title);
  const functional = cases
    .filter((value) => value.source === 'functional')
    .map((value) => value.title);
  const performance = cases.some((value) => value.source === 'performance')
    ? 'applicable: baseline, steady, peak, stability and stepped load'
    : 'not-applicable: no API or performance surface';
  const manual = cases.filter((value) => !value.automation.candidate).length;
  const automation =
    manual === 0
      ? `all ${cases.length} case(s) are automation candidates`
      : `${manual} manual/subjective case(s); ${cases.length - manual} automation candidate(s)`;
  return { strategies, api, functional, performance, automation };
}

function diffCase(analysis: RequirementAnalysis): CaseDraft[] {
  return [
    caseDraft(analysis, {
      source: 'scenario',
      title: `${analysis.functionPoint} changed-code regression scenario`,
      preconditions: 'The code diff under test is applied to the target environment.',
      steps: [
        'Exercise the changed path -> the response is recorded',
        'Exercise the unchanged neighbour path -> the response is unchanged',
        'Compare both results -> the changed path is covered and the neighbour is intact'
      ],
      expected: 'The changed path is covered and the neighbour is intact -> HTTP 200 for both',
      assertions:
        'The changed path returns 200 -> the neighbour path returns the same result as before',
      tags: ['C06'],
      priority: 'P1',
      type: 'functional',
      testData: 'changed=true; neighbour=unchanged',
      cleanup: 'Revert the fixture to the base state.'
    })
  ];
}

function evidenceFor(input: {
  readonly analysis: RequirementAnalysis;
  readonly evaluation: EvaluationResult;
  readonly coverage: StandardsCoverage;
  readonly requirementText: string;
  readonly apiSpec: unknown;
  readonly diff: string | null;
  readonly threshold: number;
  readonly now: string;
  readonly mode: 'generate' | 'revise';
  readonly knowledge: KnowledgeMatch | null;
}): unknown {
  return {
    schemaVersion: TESTCASE_GENERATION_SCHEMA,
    mode: input.mode,
    generatedAt: input.now,
    threshold: input.threshold,
    analysis: input.analysis,
    coverage: input.coverage,
    scoreBefore: input.evaluation.before,
    scoreAfter: input.evaluation.after,
    changed: input.evaluation.changed,
    supplements: input.evaluation.supplements,
    humanConfirmationRequired: input.evaluation.humanConfirmationRequired,
    knowledge: input.knowledge,
    requirement: {
      redacted: redactSensitive(input.requirementText),
      apiSpecProvided: input.apiSpec !== null && input.apiSpec !== undefined,
      diffProvided: input.diff !== null,
      diffLines: input.diff === null ? 0 : input.diff.split(/\r?\n/).length
    }
  };
}

export type GenerationOutcome = {
  readonly analysis: RequirementAnalysis;
  readonly cases: readonly GeneratedCase[];
  readonly evaluation: EvaluationResult;
  readonly coverage: StandardsCoverage;
  readonly markdown: string;
  readonly evidencePath: string;
};

export function generateTestCases(input: {
  readonly projectRoot: string;
  readonly requirementText: string;
  readonly apiSpec?: unknown;
  readonly diff?: string | null;
  readonly threshold: number;
  readonly now: string;
  readonly knowledge?: KnowledgeMatch | null;
}): GenerationOutcome {
  const redactedRequirement = redactSensitive(input.requirementText);
  const analysis = analyzeRequirement({ text: redactedRequirement, apiSpec: input.apiSpec });
  const drafts: CaseDraft[] = [...strategyAndStandardDrafts(analysis)];
  if (input.diff !== null && input.diff !== undefined) drafts.push(...diffCase(analysis));
  const cases = assignCaseIds(analysis, drafts);
  const evaluation = evaluateAndRevise({
    casesMarkdown: renderCaseTable(cases.map(caseRow)),
    threshold: input.threshold,
    analysis
  });
  const coverage = coverageOf(cases);
  const markdown = generationMarkdown({
    analysis,
    table: evaluation.markdown,
    before: evaluation.before,
    after: evaluation.after,
    coverage,
    changed: evaluation.changed
  });
  const json = evidenceFor({
    analysis,
    evaluation,
    coverage,
    requirementText: input.requirementText,
    apiSpec: input.apiSpec ?? null,
    diff: input.diff ?? null,
    threshold: input.threshold,
    now: input.now,
    mode: 'generate',
    knowledge: input.knowledge ?? null
  });
  const written = writeEvidence(input.projectRoot, 'testcases-generated', json, markdown);
  return {
    analysis,
    cases: [...cases, ...evaluation.supplements],
    evaluation,
    coverage,
    markdown,
    evidencePath: written.jsonPath
  };
}

function reviseAnalysis(casesText: string): RequirementAnalysis {
  const analyzed = analyzeRequirement({ text: casesText });
  return analyzed.title.startsWith('|') || analyzed.title.length < MIN_TITLE_LENGTH
    ? {
        ...analyzed,
        title: 'existing case set',
        functionPoint: 'existing case set',
        slug: 'EXISTING'
      }
    : analyzed;
}

export function reviseTestCases(input: {
  readonly projectRoot: string;
  readonly casesText: string;
  readonly threshold: number;
  readonly now: string;
}): GenerationOutcome {
  const analysis = reviseAnalysis(input.casesText);
  const evaluation = evaluateAndRevise({
    casesMarkdown: input.casesText,
    threshold: input.threshold,
    analysis
  });
  const coverage = coverageOf(evaluation.supplements);
  const markdown = generationMarkdown({
    analysis,
    table: evaluation.markdown,
    before: evaluation.before,
    after: evaluation.after,
    coverage,
    changed: evaluation.changed
  });
  const json = evidenceFor({
    analysis,
    evaluation,
    coverage,
    requirementText: input.casesText,
    apiSpec: null,
    diff: null,
    threshold: input.threshold,
    now: input.now,
    mode: 'revise',
    knowledge: null
  });
  const written = writeEvidence(input.projectRoot, 'testcases-revised', json, markdown);
  return {
    analysis,
    cases: evaluation.supplements,
    evaluation,
    coverage,
    markdown,
    evidencePath: written.jsonPath
  };
}
