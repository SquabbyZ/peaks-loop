/**
 * Evaluate a generated or supplied case set with the existing five-dimension
 * score, then supplement it from the named deductions. Originals are kept.
 */

import { caseDraft, type CaseDraft } from './quality-testcase-build.js';
import type {
  ChangedSummary,
  EvaluationResult,
  GeneratedCase,
  RequirementAnalysis,
  ScoredCaseSet
} from './quality-testcase-generate-types.js';
import { caseRow, recordRow, renderCaseTable } from './quality-testcase-generate-markdown.js';
import { parseTestCaseInput, type TestCaseRecord } from './quality-testcases-input.js';
import { scoreTestCases } from './quality-testcases-score.js';

const REQUIRED_EXCEPTIONS = 3;

function scoreOf(records: readonly TestCaseRecord[], threshold: number): ScoredCaseSet {
  return scoreTestCases({ records, threshold, mut: null });
}

function supplementSeed(
  analysis: RequirementAnalysis,
  kind: 'positive' | 'negative' | 'boundary' | 'assertion' | 'executable',
  index: number
): CaseDraft {
  const b = analysis.boundaryValue;
  const suffix = String(index).padStart(2, '0');
  const titles = {
    positive: `Supplement ${suffix}: ${analysis.functionPoint} positive main flow`,
    negative: `Supplement ${suffix}: ${analysis.functionPoint} invalid input is refused`,
    boundary: `Supplement ${suffix}: ${analysis.functionPoint} boundary value ${b + 1}`,
    assertion: `Supplement ${suffix}: ${analysis.functionPoint} strong assertion case`,
    executable: `Supplement ${suffix}: ${analysis.functionPoint} fully specified case`
  } as const;
  const steps = [
    'Prepare the state -> the fixture is ready',
    'Run the action -> the response is recorded',
    'Assert the outcome -> the expected value is visible'
  ];
  return caseDraft(analysis, {
    source: 'supplement',
    title: titles[kind],
    preconditions: 'The feature is reachable and the fixture is prepared.',
    steps,
    expected: 'The action completes with the expected value -> HTTP 200, code 0',
    assertions:
      'HTTP status = 200; business code = 0; data.value -> the expected value; the record count is one',
    tags: kind === 'positive' ? ['C01'] : kind === 'boundary' ? ['C03'] : ['C02'],
    priority: 'P1',
    type: analysis.endpoints.length > 0 ? 'api' : 'functional',
    testData: `value=${kind === 'boundary' ? b + 1 : 'valid-value'}; fieldB=10`,
    cleanup: 'Delete any record created by the supplement.',
    httpStatus: analysis.endpoints.length > 0 ? '200' : '',
    businessCode: analysis.endpoints.length > 0 ? '0' : '',
    keyFields: analysis.endpoints.length > 0 ? 'data.value -> expected' : ''
  });
}

function coverageSupplements(
  records: readonly TestCaseRecord[],
  analysis: RequirementAnalysis
): CaseDraft[] {
  const drafts: CaseDraft[] = [];
  const tags = new Set(records.flatMap((record) => record.tags));
  const groups = new Map<string, TestCaseRecord[]>();
  for (const record of records) {
    const key = record.functionPoint.length > 0 ? record.functionPoint : 'all';
    const list = groups.get(key) ?? [];
    list.push(record);
    groups.set(key, list);
  }
  let index = 1;
  for (const cases of groups.values()) {
    if (!cases.some((record) => record.tags.includes('C01'))) {
      drafts.push(supplementSeed(analysis, 'positive', index++));
    }
    const exceptions = cases.filter((record) => record.tags.some((tag) => tag !== 'C01')).length;
    for (let missing = exceptions; missing < REQUIRED_EXCEPTIONS; missing += 1) {
      drafts.push(supplementSeed(analysis, 'negative', index++));
    }
  }
  for (const tag of ['C02', 'C03', 'C12']) {
    if (!tags.has(tag)) {
      drafts.push(supplementSeed(analysis, tag === 'C03' ? 'boundary' : 'negative', index++));
    }
  }
  return drafts;
}

function dimensionSupplements(score: ScoredCaseSet, analysis: RequirementAnalysis): CaseDraft[] {
  const dimensions = new Set(score.deductions.map((deduction) => deduction.dimension));
  const drafts: CaseDraft[] = [];
  if (dimensions.has('assertion_quality')) drafts.push(supplementSeed(analysis, 'assertion', 1));
  if (dimensions.has('executability') || dimensions.has('maintainability')) {
    drafts.push(supplementSeed(analysis, 'executable', 2));
  }
  return drafts;
}

/** Deterministic supplements for the deductions the score named. */
export function supplementsFor(input: {
  readonly records: readonly TestCaseRecord[];
  readonly score: ScoredCaseSet;
  readonly analysis: RequirementAnalysis;
}): CaseDraft[] {
  const drafts = [
    ...coverageSupplements(input.records, input.analysis),
    ...dimensionSupplements(input.score, input.analysis)
  ];
  const seen = new Set<string>();
  return drafts.filter((draft) => {
    if (seen.has(draft.title)) return false;
    seen.add(draft.title);
    return true;
  });
}

function withIds(analysis: RequirementAnalysis, drafts: readonly CaseDraft[]): GeneratedCase[] {
  return drafts.map((draft, index) => ({
    ...draft,
    id: `TC-${analysis.slug}-S${String(index + 1).padStart(2, '0')}`
  }));
}

export function evaluateAndRevise(input: {
  readonly casesMarkdown: string;
  readonly threshold: number;
  readonly analysis: RequirementAnalysis;
}): EvaluationResult {
  const records = parseTestCaseInput('cases.md', input.casesMarkdown);
  const before = scoreOf(records, input.threshold);
  const supplements =
    before.verdict === 'pass'
      ? []
      : withIds(
          input.analysis,
          supplementsFor({ records, score: before, analysis: input.analysis })
        );
  const rows = [...records.map(recordRow), ...supplements.map(caseRow)];
  const markdown = rows.length === 0 ? input.casesMarkdown : renderCaseTable(rows);
  const revisedRecords = parseTestCaseInput('cases.md', markdown);
  const after = scoreOf(revisedRecords, input.threshold);
  const changed: ChangedSummary = {
    originalCases: records.length,
    addedCases: supplements.length,
    keptCases: records.length,
    revisedCases: 0
  };
  return {
    markdown,
    before,
    after,
    supplements,
    changed,
    humanConfirmationRequired: true
  };
}
