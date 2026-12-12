/**
 * Markdown table and summary output for generated test cases.
 *
 * The table is the input the existing parser reads, so the same document that a
 * person reviews is the document the five-dimension score judges.
 */

import type { TestCaseRecord } from './quality-testcases-input.js';
import type {
  ChangedSummary,
  GeneratedCase,
  RequirementAnalysis,
  ScoredCaseSet,
  StandardsCoverage
} from './quality-testcase-generate-types.js';

const HEADER = [
  'id',
  'title',
  'function point',
  'preconditions',
  'steps',
  'expected result',
  'assertions',
  'tags',
  'priority',
  'type',
  'test data',
  'cleanup',
  'owner',
  'http status',
  'business code',
  'key fields',
  'automation'
] as const;

function cell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
}

function row(cells: readonly string[]): string {
  return `| ${cells.map(cell).join(' | ')} |`;
}

function automationText(candidate: {
  readonly candidate: boolean;
  readonly reason: string;
}): string {
  return `${candidate.candidate ? 'yes' : 'no'} — ${candidate.reason}`;
}

export function caseRow(value: GeneratedCase): string {
  return row([
    value.id,
    value.title,
    value.functionPoint,
    value.preconditions,
    value.steps.join('<br>'),
    value.expected,
    value.assertions,
    value.tags.join(','),
    value.priority,
    value.type,
    value.testData,
    value.cleanup,
    value.owner,
    value.httpStatus,
    value.businessCode,
    value.keyFields,
    automationText(value.automation)
  ]);
}

export function recordRow(value: TestCaseRecord): string {
  return row([
    value.id,
    value.title,
    value.functionPoint,
    value.preconditions,
    value.steps,
    value.expected,
    value.assertions,
    value.tags.join(','),
    value.priority,
    value.type,
    value.testData,
    value.cleanup,
    value.owner,
    value.httpStatus,
    value.businessCode,
    value.keyFields,
    'kept from the original set'
  ]);
}

export function renderCaseTable(rows: readonly string[]): string {
  return [row([...HEADER]), row(HEADER.map(() => '---')), ...rows].join('\n');
}

function scoreTable(score: ScoredCaseSet): string {
  return [
    '| dimension | score | weight | evidence |',
    '| --- | --- | --- | --- |',
    ...score.dimensions.map(
      (dimension) =>
        `| ${dimension.dimension} | ${dimension.score} | ${dimension.weight} | ${dimension.evidence} |`
    ),
    '',
    `Weighted total: **${score.total}** — verdict: **${score.verdict}**`,
    '',
    ...(score.deductions.length === 0
      ? ['No deductions.']
      : score.deductions.map(
          (deduction) => `- ${deduction.caseId} / ${deduction.dimension}: ${deduction.reason}`
        ))
  ].join('\n');
}

function coverageLines(coverage: StandardsCoverage): string {
  return [
    `- strategies: ${coverage.strategies.join(', ')}`,
    `- API standard: ${coverage.api.length === 0 ? 'not-applicable (no endpoint)' : coverage.api.join(', ')}`,
    `- functional standard: ${coverage.functional.join(', ')}`,
    `- performance standard: ${coverage.performance}`,
    `- automation standard: ${coverage.automation}`
  ].join('\n');
}

function changedLines(changed: ChangedSummary): string {
  return [
    `- original cases: ${changed.originalCases}`,
    `- added cases: ${changed.addedCases}`,
    `- kept cases: ${changed.keptCases}`,
    `- revised cases: ${changed.revisedCases}`
  ].join('\n');
}

export function generationMarkdown(input: {
  readonly analysis: RequirementAnalysis;
  readonly table: string;
  readonly before: ScoredCaseSet;
  readonly after: ScoredCaseSet;
  readonly coverage: StandardsCoverage;
  readonly changed: ChangedSummary;
}): string {
  return [
    `# Generated test cases — ${input.analysis.title}`,
    '',
    `- function point: ${input.analysis.functionPoint}`,
    `- boundary value: ${input.analysis.boundaryValue} (cases at -1, 0 and +1)`,
    `- states: ${input.analysis.states.join(', ')}`,
    `- endpoints: ${input.analysis.endpoints.map((endpoint) => `${endpoint.method} ${endpoint.path}`).join(', ') || 'none'}`,
    '',
    '## Cases',
    '',
    input.table,
    '',
    '## Five-dimension score',
    '',
    scoreTable(input.after),
    '',
    '## Standards coverage',
    '',
    coverageLines(input.coverage),
    '',
    '## Changed vs original',
    '',
    changedLines(input.changed),
    '',
    '## Confirmation',
    '',
    `A human must confirm the final set. The score before revision was ${input.before.total} (${input.before.verdict}); the score after revision is ${input.after.total} (${input.after.verdict}). No model may raise the score.`
  ].join('\n');
}
