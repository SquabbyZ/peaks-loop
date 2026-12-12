/**
 * Test-case input parsing for the five-dimension QA score.
 *
 * Supports a Markdown table and a heading/list Markdown document. The required
 * fields are id, title, preconditions, steps, expected result, assertions,
 * C01–C14 tags and priority; a missing column or an unrecognisable header is a
 * not-run refusal, never a zero or a full score.
 */

/* eslint-disable no-magic-numbers -- C01–C14 is the fixed coverage vocabulary */

import { QualityInputError } from './quality-types.js';

export type TestCaseRecord = {
  readonly id: string;
  readonly title: string;
  readonly functionPoint: string;
  readonly preconditions: string;
  readonly steps: string;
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
  readonly line: number;
};

type Column =
  | 'id'
  | 'title'
  | 'preconditions'
  | 'steps'
  | 'expected'
  | 'assertions'
  | 'tags'
  | 'priority'
  | 'functionPoint'
  | 'type'
  | 'testData'
  | 'cleanup'
  | 'owner'
  | 'httpStatus'
  | 'businessCode'
  | 'keyFields';

const REQUIRED: readonly Column[] = [
  'id',
  'title',
  'preconditions',
  'steps',
  'expected',
  'assertions',
  'tags',
  'priority'
];

const ALIASES: Record<Column, readonly string[]> = {
  id: ['id', 'case', 'case id', 'caseid', '用例', '用例编号', '用例 id', '编号'],
  title: ['title', 'case title', 'name', '名称', '标题', '用例标题'],
  preconditions: ['preconditions', 'precondition', '前提', '前置条件', '前置'],
  steps: ['steps', 'step', '步骤', '操作步骤'],
  expected: ['expected result', 'expected', '预期结果', '期望结果', '预期'],
  assertions: ['assertions', 'assertion', '断言', '校验'],
  tags: [
    'tags',
    'tag',
    'coverage',
    'coverage tags',
    'c01-c14',
    'c01-c14 tags',
    'c01–c14',
    'c01–c14 tags',
    'dimension',
    'dimensions',
    '覆盖标签',
    '覆盖维度',
    '维度'
  ],
  priority: ['priority', '优先级'],
  functionPoint: ['function point', 'feature', 'function', 'module', '功能点', '模块'],
  type: ['type', 'case type', '类型'],
  testData: ['test data', 'data', '测试数据', '数据'],
  cleanup: ['cleanup', 'teardown', '清理', '清理步骤'],
  owner: ['owner', '负责人'],
  httpStatus: ['http status', 'http status code', 'http', '状态码', 'http状态码'],
  businessCode: ['business code', 'code', '业务码', '业务code', '业务 code'],
  keyFields: ['key fields', 'key field', '关键字段', '字段']
};

function normalizeHeader(value: string): string {
  return value
    .replace(/[`*_]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[：:]\s*$/, '')
    .trim()
    .toLowerCase();
}

function canonicalFor(header: string): Column | null {
  const normalized = normalizeHeader(header);
  for (const column of Object.keys(ALIASES) as Column[]) {
    if (ALIASES[column].includes(normalized)) return column;
  }
  return null;
}

function tableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(line) && line.includes('|');
}

function parseTags(value: string): string[] {
  const found = value.match(/C\d{2}/gi) ?? [];
  const valid = found
    .map((tag) => tag.toUpperCase())
    .filter((tag) => Number(tag.slice(1)) >= 1 && Number(tag.slice(1)) <= 14);
  return [...new Set(valid)].sort();
}

function recordFromCells(
  cells: readonly string[],
  columns: ReadonlyMap<Column, number>,
  line: number
): TestCaseRecord {
  const field = (column: Column): string => {
    const index = columns.get(column);
    return index === undefined ? '' : (cells[index] ?? '');
  };
  return {
    id: field('id'),
    title: field('title'),
    functionPoint: field('functionPoint') || 'all',
    preconditions: field('preconditions'),
    steps: field('steps'),
    expected: field('expected'),
    assertions: field('assertions'),
    tags: parseTags(field('tags')),
    priority: field('priority'),
    type: field('type'),
    testData: field('testData'),
    cleanup: field('cleanup'),
    owner: field('owner'),
    httpStatus: field('httpStatus'),
    businessCode: field('businessCode'),
    keyFields: field('keyFields'),
    line
  };
}

function headerColumns(headers: readonly string[]): Map<Column, number> {
  const columns = new Map<Column, number>();
  headers.forEach((header, index) => {
    const column = canonicalFor(header);
    if (column !== null) columns.set(column, index);
  });
  return columns;
}

function missingRequired(columns: ReadonlyMap<Column, number>): Column[] {
  return REQUIRED.filter((column) => !columns.has(column));
}

function tableRecords(
  lines: readonly string[],
  headerIndex: number,
  columns: ReadonlyMap<Column, number>
): TestCaseRecord[] {
  const records: TestCaseRecord[] = [];
  for (let index = headerIndex + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (line.trim().length === 0) continue;
    if (isTableSeparator(line)) continue;
    if (!line.trim().startsWith('|')) break;
    const cells = tableRow(line);
    if (cells.every((cell) => cell.length === 0)) continue;
    records.push(recordFromCells(cells, columns, index + 1));
  }
  return records;
}

function parseTable(lines: readonly string[]): TestCaseRecord[] {
  const headerIndex = lines.findIndex((line) => line.trim().startsWith('|'));
  const headerLine = lines[headerIndex] ?? '';
  const headers = tableRow(headerLine);
  const columns = headerColumns(headers);
  const missing = missingRequired(columns);
  if (missing.length > 0) {
    throw new QualityInputError(
      'QUALITY_TESTCASES_HEADER_MISSING',
      `missing required column(s): ${missing.join(', ')}; found: ${headers.join(', ') || '(none)'}`
    );
  }
  const records = tableRecords(lines, headerIndex, columns);
  if (records.length === 0) {
    throw new QualityInputError('QUALITY_TESTCASES_EMPTY', 'the table has no case rows');
  }
  return records;
}

function parseSections(lines: readonly string[]): TestCaseRecord[] {
  const records: TestCaseRecord[] = [];
  const missingFields = new Set<Column>();
  let start = -1;
  let fields = new Map<Column, string>();
  const flush = (): void => {
    if (start === -1) return;
    for (const column of REQUIRED) {
      if (!fields.has(column)) missingFields.add(column);
    }
    const values = [...fields.values()];
    const columns = new Map<Column, number>();
    [...fields.keys()].forEach((column, index) => columns.set(column, index));
    records.push(recordFromCells(values, columns, start));
  };
  for (const [index, text] of lines.entries()) {
    if (/^#{2,3}\s+/.test(text)) {
      flush();
      start = index + 1;
      fields = new Map<Column, string>();
      continue;
    }
    const match = /^\s*[-*]?\s*([^:]+):\s*(.*)$/.exec(text);
    if (start === -1 || match === null) continue;
    const column = canonicalFor(match[1] ?? '');
    if (column !== null) fields.set(column, (match[2] ?? '').trim());
  }
  flush();
  if (records.length === 0) return [];
  if (missingFields.size > 0) {
    throw new QualityInputError(
      'QUALITY_TESTCASES_HEADER_MISSING',
      `missing required field(s): ${[...missingFields].join(', ')}`
    );
  }
  return records;
}

/** Parse a Markdown test-case document; a refusal is a not-run, never a score. */
export function parseTestCaseInput(file: string, text: string): TestCaseRecord[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (text.trim().length === 0) {
    throw new QualityInputError('QUALITY_TESTCASES_EMPTY', `${file} is empty`);
  }
  const hasTable = lines.some((line) => line.trim().startsWith('|'));
  if (hasTable) return parseTable(lines);
  const sections = parseSections(lines);
  if (sections.length === 0) {
    throw new QualityInputError(
      'QUALITY_TESTCASES_FORMAT_UNSUPPORTED',
      `${file}: no Markdown table and no case sections with labelled fields`
    );
  }
  return sections;
}
