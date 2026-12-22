// tests/unit/services/quality/quality-testcases-input.test.ts
//
// Behaviour and refusal coverage for the Markdown test-case input parser:
// table + section formats, header aliases, tag extraction, line numbers and
// every QualityInputError code.
//
// Dimensions:
//   - behavior:    parsing rules, aliases, tag filtering, refusal branches
//   - render:      returned record shape and line numbering
//   - a11y:        structured refusal codes and messages
//   - integration: OMITTED — parseTestCaseInput is a pure parser over strings

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { parseTestCaseInput } from '../../../../src/services/quality/quality-testcases-input.js';
import { QualityInputError } from '../../../../src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/quality-testcases-input.test.ts',
  ['behavior', 'render', 'a11y'],
  [{ dim: 'integration', reason: 'parseTestCaseInput is a pure parser over in-memory strings' }]
);

const REQUIRED_HEADER =
  '| id | title | preconditions | steps | expected result | assertions | tags | priority |';
const REQUIRED_SEP = '| --- | --- | --- | --- | --- | --- | --- | --- |';

function table(rows: readonly string[], header = REQUIRED_HEADER, sep = REQUIRED_SEP): string {
  return [header, sep, ...rows].join('\n');
}

function parseFailure(file: string, text: string): QualityInputError {
  try {
    parseTestCaseInput(file, text);
  } catch (error) {
    expect(error).toBeInstanceOf(QualityInputError);
    return error as QualityInputError;
  }
  throw new Error('expected parseTestCaseInput to throw');
}

const FULL_HEADER =
  '| **ID** | Case Title: | 前置条件 | 操作步骤 | 预期结果 | 断言 | 覆盖维度 | 优先级 | ' +
  '功能点 | 类型 | 测试数据 | 清理步骤 | 负责人 | HTTP状态码 | 业务码 | 关键字段 |';
const FULL_SEP =
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';
const FULL_ROW_ONE =
  '| TC-1 | Login works | user exists | open page | home shown | status 200 | ' +
  'C01, c14, C15, C00, c14 | P1 | login | api | u/p | logout | alice | 200 | OK | token |';
const FULL_ROW_TWO = '| TC-2 | Short row | p | s | e | a | C02 |';

describe('behavior — table and section parsing', () => {
  it('when a table uses English and Chinese aliases, should map fields and skip spacer rows', () => {
    // given: a table with aliased headers, blank/empty rows, a pipe-less rule and a trailing row
    // when: the document is parsed
    // then: only the two real rows survive, with values from every column
    const text = [
      'intro prose before the table',
      FULL_HEADER,
      FULL_SEP,
      FULL_ROW_ONE,
      '   ',
      '| | | | | | | |',
      FULL_ROW_TWO,
      '---',
      '| TC-3 | After break | p | s | e | a | C03 | P1 |'
    ].join('\n');

    const records = parseTestCaseInput('cases.md', text);

    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      id: 'TC-1',
      title: 'Login works',
      functionPoint: 'login',
      preconditions: 'user exists',
      steps: 'open page',
      expected: 'home shown',
      assertions: 'status 200',
      tags: ['C01', 'C14'],
      priority: 'P1',
      type: 'api',
      testData: 'u/p',
      cleanup: 'logout',
      owner: 'alice',
      httpStatus: '200',
      businessCode: 'OK',
      keyFields: 'token'
    });
    expect(records[1]).toMatchObject({
      id: 'TC-2',
      priority: '',
      functionPoint: 'all',
      tags: ['C02']
    });
    expect(records.map((record) => record.line)).toEqual([4, 7]);
  });

  it('when a section document has BOM and CRLF lines, should parse each heading block', () => {
    // given: a BOM-prefixed CRLF document with intro prose, two headings, a deep heading and an unknown field
    // when: the document is parsed
    // then: two records come back with trimmed values, parsed tags and heading-based line numbers
    const lines = [
      'intro text',
      '## Case one',
      '- id: SEC-1',
      '* title: First section',
      'preconditions: user logged in',
      '- steps: open http://example.com',
      'expected result: home page',
      'assertions: body contains home',
      'tags: C01, C14',
      'priority: P1',
      'owner: bob',
      'notes: ignored field',
      'just prose without a colon',
      '#### Deep heading',
      '### Case two',
      '- id: SEC-2',
      'title: Second',
      'preconditions: p',
      'steps: s',
      'expected: e',
      'assertions: a',
      'tags: C02',
      'priority: P2'
    ];
    const text = `\uFEFF${lines.join('\r\n')}`;

    const records = parseTestCaseInput('cases.md', text);

    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      id: 'SEC-1',
      title: 'First section',
      preconditions: 'user logged in',
      steps: 'open http://example.com',
      expected: 'home page',
      assertions: 'body contains home',
      tags: ['C01', 'C14'],
      priority: 'P1',
      owner: 'bob',
      functionPoint: 'all',
      line: 2
    });
    expect(records[1]).toMatchObject({
      id: 'SEC-2',
      title: 'Second',
      tags: ['C02'],
      priority: 'P2',
      line: 15
    });
  });

  it('when tag cells carry duplicates, mixed case and out-of-range values, should keep valid tags only', () => {
    // given: rows whose tag cells repeat tags, mix case, exceed C14 or hold no tag
    // when: the table is parsed
    // then: tags are uppercase, unique, sorted and limited to C01-C14
    const records = parseTestCaseInput(
      'cases.md',
      table([
        '| TC-1 | Tags | p | s | e | a | c14 C01 c01 C15 C00 | P1 |',
        '| TC-2 | No tags | p | s | e | a | none | P2 |'
      ])
    );

    expect(records[0]?.tags).toEqual(['C01', 'C14']);
    expect(records[1]?.tags).toEqual([]);
  });

  it('when a table has no trailing pipe or spaces around cells, should still split cells', () => {
    // given: a header and row without trailing pipes
    // when: the document is parsed
    // then: the row is parsed with trimmed values
    const text = [
      '|id|title|preconditions|steps|expected result|assertions|tags|priority',
      '|--|--|--|--|--|--|--|--|',
      '| TC-9 | Spaced |  pre  |  step  |  exp  |  assert  | C09 | P3 |'
    ].join('\n');

    const records = parseTestCaseInput('cases.md', text);

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      id: 'TC-9',
      preconditions: 'pre',
      steps: 'step',
      expected: 'exp',
      assertions: 'assert',
      tags: ['C09'],
      priority: 'P3'
    });
  });
});

describe('render — record shape', () => {
  it('when a full row is parsed, should expose every TestCaseRecord field', () => {
    // given: a table with all sixteen canonical columns and one complete row
    // when: the row is parsed
    // then: the record has exactly the documented keys and values
    const records = parseTestCaseInput(
      'cases.md',
      [FULL_HEADER, FULL_SEP, FULL_ROW_ONE].join('\n')
    );

    const [record] = records;
    expect(record).toBeDefined();
    expect(Object.keys(record ?? {})).toEqual([
      'id',
      'title',
      'functionPoint',
      'preconditions',
      'steps',
      'expected',
      'assertions',
      'tags',
      'priority',
      'type',
      'testData',
      'cleanup',
      'owner',
      'httpStatus',
      'businessCode',
      'keyFields',
      'line'
    ]);
  });

  it('when a section omits optional fields, should render empty defaults for them', () => {
    // given: a section with only the eight required fields
    // when: the section is parsed
    // then: optional fields are empty strings and functionPoint defaults to all
    const records = parseTestCaseInput(
      'cases.md',
      [
        '## Minimal',
        'id: M-1',
        'title: Minimal case',
        'preconditions: none',
        'steps: do it',
        'expected: works',
        'assertions: true',
        'tags: C05',
        'priority: P2'
      ].join('\n')
    );

    expect(records[0]).toEqual({
      id: 'M-1',
      title: 'Minimal case',
      functionPoint: 'all',
      preconditions: 'none',
      steps: 'do it',
      expected: 'works',
      assertions: 'true',
      tags: ['C05'],
      priority: 'P2',
      type: '',
      testData: '',
      cleanup: '',
      owner: '',
      httpStatus: '',
      businessCode: '',
      keyFields: '',
      line: 1
    });
  });
});

describe('a11y — refusal codes and messages', () => {
  it('when the document is empty or whitespace only, should refuse with EMPTY naming the file', () => {
    // given: an empty string and a whitespace-only document
    // when: each is parsed
    // then: both throw EMPTY errors whose message includes the file name
    for (const text of ['', '   \n\t  ']) {
      const error = parseFailure('cases.md', text);
      expect(error.code).toBe('QUALITY_TESTCASES_EMPTY');
      expect(error.message).toBe('cases.md is empty');
      expect(error.name).toBe('QualityInputError');
    }
  });

  it('when required table columns are missing, should refuse with HEADER_MISSING and list found headers', () => {
    // given: a table header that lacks five required columns
    // when: the table is parsed
    // then: the error names every missing column and the headers that were found
    const error = parseFailure('cases.md', '| id | title | steps |\n| --- |\n| TC-1 | x | y |');

    expect(error.code).toBe('QUALITY_TESTCASES_HEADER_MISSING');
    expect(error.message).toBe(
      'missing required column(s): preconditions, expected, assertions, tags, priority; found: id, title, steps'
    );
  });

  it('when no table header is recognisable, should report found as (none)', () => {
    // given: a pipe-only header row
    // when: the table is parsed
    // then: the refusal names all required columns and reports found: (none)
    const error = parseFailure('cases.md', '|\n| --- |\n| TC-1 |');

    expect(error.code).toBe('QUALITY_TESTCASES_HEADER_MISSING');
    expect(error.message).toContain('found: (none)');
  });

  it('when a table has no case rows, should refuse with EMPTY', () => {
    // given: a table with a valid header, separator and only an empty-cells row
    // when: the table is parsed
    // then: the refusal says the table has no case rows
    const error = parseFailure('cases.md', `${REQUIRED_HEADER}\n${REQUIRED_SEP}\n| | | | | | | |`);

    expect(error.code).toBe('QUALITY_TESTCASES_EMPTY');
    expect(error.message).toBe('the table has no case rows');
  });

  it('when a section omits required fields, should refuse with HEADER_MISSING naming them', () => {
    // given: a section missing title and priority
    // when: the document is parsed
    // then: the refusal lists the missing fields in required-column order
    const error = parseFailure(
      'cases.md',
      [
        '## Incomplete',
        'id: X-1',
        'preconditions: p',
        'steps: s',
        'expected: e',
        'assertions: a',
        'tags: C01'
      ].join('\n')
    );

    expect(error.code).toBe('QUALITY_TESTCASES_HEADER_MISSING');
    expect(error.message).toBe('missing required field(s): title, priority');
  });

  it('when a heading exists but declares no fields, should refuse naming all required fields', () => {
    // given: a document with one heading and no labelled lines
    // when: the document is parsed
    // then: all eight required fields are reported missing
    const error = parseFailure('cases.md', '## Empty\nplain prose');

    expect(error.code).toBe('QUALITY_TESTCASES_HEADER_MISSING');
    expect(error.message).toBe(
      'missing required field(s): id, title, preconditions, steps, expected, assertions, tags, priority'
    );
  });

  it('when the document has neither a table nor case sections, should refuse FORMAT_UNSUPPORTED', () => {
    // given: prose with no pipe table and no heading
    // when: the document is parsed
    // then: the refusal explains that neither supported format was found
    const error = parseFailure('notes.md', 'just some prose\nwithout a table');

    expect(error.code).toBe('QUALITY_TESTCASES_FORMAT_UNSUPPORTED');
    expect(error.message).toBe(
      'notes.md: no Markdown table and no case sections with labelled fields'
    );
  });
});
