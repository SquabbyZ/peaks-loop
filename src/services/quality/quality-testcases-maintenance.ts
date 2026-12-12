/**
 * Executability and maintainability rules for the test-case score.
 */

/* eslint-disable no-magic-numbers -- penalties are fixed by PRD v8 */

import type { TestCaseDeduction } from './quality-testcase-types.js';
import type { TestCaseRecord } from './quality-testcases-input.js';

const ORDER_DEPENDENCY = /(?:after|depends on|先执行|依赖|run after)\s*(?:TC-|case|用例)/i;
const PRIORITY = /^(?:P[0-4]|high|medium|low|critical|高|中|低|必须)$/i;
const STABLE_ID = /^[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+$/;

export function scoreExecutability(
  records: readonly TestCaseRecord[],
  deductions: TestCaseDeduction[]
): number {
  let penalty = 0;
  for (const record of records) {
    const data = record.testData.length > 0 || /(?:data|数据)\s*[:=]/i.test(record.steps);
    const cleanup =
      record.cleanup.length > 0 ||
      /(?:cleanup|清理)\s*[:=]/i.test(`${record.steps}\n${record.expected}`);
    const fields: readonly [string, boolean][] = [
      ['preconditions', record.preconditions.length > 0],
      ['steps', record.steps.length > 0],
      ['test data', data],
      ['expected result', record.expected.length > 0],
      ['cleanup', cleanup]
    ];
    for (const [field, present] of fields) {
      if (present) continue;
      penalty += 8;
      deductions.push({
        caseId: record.id,
        dimension: 'executability',
        reason: `case ${record.id} is missing ${field}`
      });
    }
    if (ORDER_DEPENDENCY.test(record.steps)) {
      penalty += 20;
      deductions.push({
        caseId: record.id,
        dimension: 'executability',
        reason: `case ${record.id} depends on execution order`
      });
    }
  }
  return Math.max(0, 100 - penalty);
}

type MaintainContext = {
  readonly ids: Set<string>;
  readonly titles: Map<string, string>;
};

function normalizedTitle(record: TestCaseRecord): string {
  return record.title
    .toLowerCase()
    .replace(/[^a-z0-9一-鿿]/g, '')
    .replace(/(?:positive|negative|正常|异常|成功|失败)/g, '');
}

function idPenalty(
  record: TestCaseRecord,
  context: MaintainContext,
  deductions: TestCaseDeduction[]
): number {
  let penalty = 0;
  if (!STABLE_ID.test(record.id)) {
    penalty += 10;
    deductions.push({
      caseId: record.id,
      dimension: 'maintainability',
      reason: `case ${record.id} has no stable id`
    });
  }
  if (context.ids.has(record.id)) {
    penalty += 15;
    deductions.push({
      caseId: record.id,
      dimension: 'maintainability',
      reason: `case id ${record.id} is duplicated`
    });
  }
  context.ids.add(record.id);
  return penalty;
}

function contentPenalty(record: TestCaseRecord, deductions: TestCaseDeduction[]): number {
  let penalty = 0;
  if (record.title.length < 6 || record.title === record.id) {
    penalty += 5;
    deductions.push({
      caseId: record.id,
      dimension: 'maintainability',
      reason: `case ${record.id} has an unreadable title`
    });
  }
  if (!PRIORITY.test(record.priority)) {
    penalty += 5;
    deductions.push({
      caseId: record.id,
      dimension: 'maintainability',
      reason: `case ${record.id} has no valid priority`
    });
  }
  if (record.owner.length === 0) {
    penalty += 3;
    deductions.push({
      caseId: record.id,
      dimension: 'maintainability',
      reason: `case ${record.id} has no owner`
    });
  }
  if (record.testData.length === 0 && !/(?:data|数据)\s*[:=]/i.test(record.steps)) {
    penalty += 3;
    deductions.push({
      caseId: record.id,
      dimension: 'maintainability',
      reason: `case ${record.id} does not separate data from steps`
    });
  }
  return penalty;
}

function duplicateTitlePenalty(
  record: TestCaseRecord,
  context: MaintainContext,
  deductions: TestCaseDeduction[]
): number {
  const key = `${record.functionPoint.toLowerCase()}::${normalizedTitle(record)}`;
  const previous = context.titles.get(key);
  if (previous === undefined) {
    context.titles.set(key, record.id);
    return 0;
  }
  deductions.push({
    caseId: record.id,
    dimension: 'maintainability',
    reason: `case ${record.id} duplicates case ${previous}`
  });
  return 15;
}

function contradictionPenalty(
  records: readonly TestCaseRecord[],
  deductions: TestCaseDeduction[]
): number {
  const idempotent = records.filter((record) => /幂等|idempotent/i.test(record.assertions));
  const duplicateCreates = records.filter((record) =>
    /重复创建|creates? a new|duplicate create/i.test(record.assertions)
  );
  if (idempotent.length === 0 || duplicateCreates.length === 0) return 0;
  deductions.push({
    caseId: idempotent[0]?.id ?? 'all',
    dimension: 'maintainability',
    reason: `cases ${idempotent[0]?.id ?? '?'} and ${duplicateCreates[0]?.id ?? '?'} disagree on idempotency`
  });
  return 10;
}

export function scoreMaintainability(
  records: readonly TestCaseRecord[],
  deductions: TestCaseDeduction[]
): number {
  const context: MaintainContext = { ids: new Set(), titles: new Map() };
  let penalty = 0;
  for (const record of records) {
    penalty += idPenalty(record, context, deductions);
    penalty += contentPenalty(record, deductions);
    penalty += duplicateTitlePenalty(record, context, deductions);
  }
  penalty += contradictionPenalty(records, deductions);
  return Math.max(0, 100 - penalty);
}
