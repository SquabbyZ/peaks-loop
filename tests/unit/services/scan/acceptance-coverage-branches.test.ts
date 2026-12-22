// tests/unit/services/scan/acceptance-coverage-branches.test.ts
//
// Branch coverage for the PRD acceptance-criteria extraction (declared list,
// section bullets and criteria tables), the handoff capsule fallback, the QA
// test-case parser and the error / ok report shapes.
//
// Dimensions covered:
//   - behavior:    extraction rules, dedupe and error kinds
//   - integration: real PRD, capsule and test-cases files in a temp project
//   - render:      OMITTED (the report shape is asserted inside behavior)
//   - a11y:        OMITTED (no human-visible surface beyond message assertions)

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  getAcceptanceCoverage,
  isAcceptanceCoverageError,
  type AcceptanceCoverageError,
  type AcceptanceCoverageReport
} from '../../../../src/services/scan/acceptance-coverage-service.js';

declareDimensions(
  'tests/unit/services/scan/acceptance-coverage-branches.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the report shape is asserted inside behavior' },
    { dim: 'a11y', reason: 'no human-visible surface beyond assertion messages' }
  ]
);

const ws = withTmpWorkspacePerTest('peaks-acceptance-branches-');

const RID = '2026-12-20-acceptance-branches';

function writeRuntime(sessionId: string, relativePath: string, body: string): string {
  const absolute = join(ws().path, '.peaks', '_runtime', sessionId, relativePath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, body, 'utf8');
  return absolute;
}

function seedCarrier(body: string, sessionId = 'sid-main'): string {
  return writeRuntime(sessionId, join('prd', 'requests', `${RID}.md`), body);
}

function seedCapsule(body: string, sessionId = 'sid-main'): string {
  return writeRuntime(sessionId, join('prd', `handoff-${RID}.md`), body);
}

function seedTestCases(body: string, sessionId = 'sid-main'): string {
  return writeRuntime(sessionId, join('qa', 'test-cases', `${RID}.md`), body);
}

async function reportFor(sessionId?: string): Promise<AcceptanceCoverageReport> {
  const result = await getAcceptanceCoverage({
    projectRoot: ws().path,
    requestId: RID,
    ...(sessionId === undefined ? {} : { sessionId })
  });
  expect(isAcceptanceCoverageError(result)).toBe(false);
  return result as AcceptanceCoverageReport;
}

describe('(behavior) acceptance criteria extraction', () => {
  it('when frontmatter declares criteria and a table has no named column, should fall back to column one', async () => {
    // given: a declared list with quotes, placeholders and a stray stop line, plus an unnamed table
    // when: the coverage report is computed
    // then: the declared criteria are kept, placeholders skipped, and table duplicates merged
    seedCarrier(
      [
        '---',
        'acceptanceCriteria:',
        '  - "Alpha"',
        '',
        "  - 'Beta'",
        '  - ""',
        '  - "..."',
        '  - "<placeholder>"',
        '  - Alpha',
        'stray line stops the list',
        '  - Gamma',
        '---',
        '',
        '# PRD',
        '',
        '## Acceptance criteria',
        '',
        '| # | Notes |',
        '|---|---|',
        '| 1 | alpha |',
        '| 2 | beta extra |',
        '| 3 |  |',
        ''
      ].join('\n')
    );
    seedTestCases('## Test Case: covers\n- **Acceptance:** A1 A2 A3\n');

    const report = await reportFor();

    expect(report.acceptanceItems.map((item) => item.text)).toEqual([
      'Alpha',
      'Beta',
      'beta extra'
    ]);
    expect(report.acceptanceItems.map((item) => item.id)).toEqual(['A1', 'A2', 'A3']);
    expect(report.acceptanceItems.map((item) => item.source)).toEqual([
      'both',
      'declared',
      'section'
    ]);
    expect(report.uncovered).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('when a criterion repeats inside one source, should not duplicate it and keep the first source', async () => {
    // given: frontmatter quoting a criterion that the section repeats with different spacing
    // when: the coverage report is computed
    // then: the item appears once and is marked as coming from both sources
    seedCarrier(
      [
        '---',
        'acceptanceCriteria:',
        "  - 'Same  text'",
        '---',
        '',
        '## Acceptance criteria',
        '',
        '- Same Text',
        '- Same Text',
        ''
      ].join('\n')
    );
    seedTestCases('## Test Case: covers\n- **Acceptance:** A1\n');

    const report = await reportFor();

    expect(report.acceptanceItems).toHaveLength(1);
    expect(report.acceptanceItems[0]?.text).toBe('Same  text');
    expect(report.acceptanceItems[0]?.source).toBe('both');
    expect(report.ok).toBe(true);
  });

  it('when a PRD has no frontmatter and a Chinese acceptance heading, should read only its bullets', async () => {
    // given: a PRD with no frontmatter, a Chinese acceptance heading and a later heading
    // when: the coverage report is computed
    // then: only the bullet under the acceptance heading is extracted
    seedCarrier(
      [
        '# PRD',
        '',
        '## 验收标准',
        '',
        '- 第一条',
        '- ...',
        '',
        '## 其他章节',
        '',
        '- 不应读取',
        ''
      ].join('\n')
    );
    seedTestCases('## Test Case: covers\n- **Acceptance:** A1\n');

    const report = await reportFor();

    expect(report.acceptanceItems.map((item) => item.text)).toEqual(['第一条']);
    expect(report.acceptanceItems[0]?.source).toBe('section');
    expect(report.ok).toBe(true);
  });

  it('when a criteria table names a 判据 column first, should read column zero', async () => {
    // given: a PRD table whose first header cell names the criterion column
    // when: the coverage report is computed
    // then: the first cell of every body row is the criterion text
    seedCarrier(
      [
        '# PRD',
        '',
        '## Acceptance criteria',
        '',
        '| 判据 | 结果 |',
        '|---|---|',
        '| first row | PASS |',
        '| second row | FAIL |',
        ''
      ].join('\n')
    );
    seedTestCases('## Test Case: covers\n- **Acceptance:** A1 A2\n');

    const report = await reportFor();

    expect(report.acceptanceItems.map((item) => item.text)).toEqual(['first row', 'second row']);
    expect(report.ok).toBe(true);
  });

  it('when the acceptance section is empty, should report zero items and not ok', async () => {
    // given: a PRD whose acceptance section has no criteria lines
    // when: the coverage report is computed
    // then: the report is not ok even though nothing is uncovered or invalid
    seedCarrier('# PRD\n\n## Acceptance criteria\n\nJust prose.\n');
    seedTestCases('## Test Case: free\n');

    const report = await reportFor();

    expect(report.acceptanceItems).toEqual([]);
    expect(report.uncovered).toEqual([]);
    expect(report.invalidReferences).toEqual([]);
    expect(report.unlinkedTestCases.map((testCase) => testCase.title)).toEqual(['free']);
    expect(report.ok).toBe(false);
  });

  it('when a table row has fewer cells than the criterion column, should skip the short row', async () => {
    // given: a criteria table whose column is one, with a row carrying only one cell
    // when: the coverage report is computed
    // then: the short row contributes no criterion and the full row is kept
    seedCarrier(
      [
        '# PRD',
        '',
        '## Acceptance criteria',
        '',
        '| # | Criterion |',
        '|---|---|',
        '| only-one-cell |',
        '| 1 | kept row |',
        ''
      ].join('\n')
    );
    seedTestCases('## Test Case: covers\n- **Acceptance:** A1\n');

    const report = await reportFor();

    expect(report.acceptanceItems.map((item) => item.text)).toEqual(['kept row']);
    expect(report.ok).toBe(true);
  });

  it('when a criteria table ends the file without a trailing newline, should read its last row', async () => {
    // given: a PRD whose final line is a table row with no line after it
    // when: the coverage report is computed
    // then: the last row is read as a criterion without a next-line separator
    seedCarrier(
      [
        '# PRD',
        '',
        '## Acceptance criteria',
        '',
        '| # | Criterion |',
        '|---|---|',
        '| 1 | final row |'
      ].join('\n')
    );
    seedTestCases('## Test Case: covers\n- **Acceptance:** A1\n');

    const report = await reportFor();

    expect(report.acceptanceItems.map((item) => item.text)).toEqual(['final row']);
    expect(report.ok).toBe(true);
  });
});

describe('(integration) test-case parsing and resolution', () => {
  it('when cases span headers and refs use mixed spacing, should parse refs and flag unlinked cases', async () => {
    // given: a QA file with an acceptance line before the first header, two headers and one unlinked
    // when: the coverage report is computed
    // then: refs are split on commas and whitespace and the unlinked case is listed
    seedCarrier('## Acceptance criteria\n\n- one\n- two\n- three\n');
    seedTestCases(
      [
        '- **Acceptance:** A1',
        '## Test Case: first case',
        '- **acceptance:** A1, a2   A3',
        '## Test Case: second case',
        '- **Acceptance:** A2',
        '## Test Case: no acceptance field',
        ''
      ].join('\n')
    );

    const report = await reportFor();

    expect(report.testCases.map((testCase) => testCase.title)).toEqual([
      'first case',
      'second case',
      'no acceptance field'
    ]);
    expect(report.testCases[0]?.acceptanceIds).toEqual(['A1', 'a2', 'A3']);
    expect(report.testCases[1]?.acceptanceIds).toEqual(['A2']);
    expect(report.unlinkedTestCases.map((testCase) => testCase.title)).toEqual([
      'no acceptance field'
    ]);
    expect(report.ok).toBe(true);
  });

  it('when a case references an unknown criterion, should record the invalid reference', async () => {
    // given: a PRD with two criteria and a case referencing A99
    // when: the coverage report is computed
    // then: A99 is invalid and the report is not ok
    seedCarrier('## Acceptance criteria\n\n- first\n- second\n');
    seedTestCases('## Test Case: bad ref\n- **Acceptance:** A1 A99\n');

    const report = await reportFor();

    expect(report.invalidReferences).toEqual([{ testCaseTitle: 'bad ref', reference: 'A99' }]);
    expect(report.uncovered.map((item) => item.id)).toEqual(['A2']);
    expect(report.ok).toBe(false);
  });

  it('when all criteria are covered by clean refs, should report ok', async () => {
    // given: a PRD with two criteria and cases covering each
    // when: the coverage report is computed
    // then: there is no uncovered item, no invalid reference, and ok is true
    seedCarrier('## Acceptance criteria\n\n- first\n- second\n');
    seedTestCases(
      [
        '## Test Case: one',
        '- **Acceptance:** A1',
        '## Test Case: two',
        '- **Acceptance:** A2',
        ''
      ].join('\n')
    );

    const report = await reportFor();

    expect(report.uncovered).toEqual([]);
    expect(report.invalidReferences).toEqual([]);
    expect(report.unlinkedTestCases).toEqual([]);
    expect(report.ok).toBe(true);
  });
});

describe('(integration) PRD resolution and error kinds', () => {
  it('when the runtime tree is absent, should return prd-not-found with both paths named', async () => {
    // given: a project with no .peaks runtime directory
    // when: the coverage report is requested
    // then: prd-not-found is returned with the request id and both candidate paths
    const result = await getAcceptanceCoverage({ projectRoot: ws().path, requestId: RID });

    expect(isAcceptanceCoverageError(result)).toBe(true);
    const error = result as AcceptanceCoverageError;
    expect(error.kind).toBe('prd-not-found');
    if (error.kind === 'prd-not-found') {
      expect(error.message).toContain(RID);
      expect(error.message).toContain(`prd/requests/${RID}.md`);
      expect(error.message).toContain(`prd/handoff-${RID}.md`);
    }
  });

  it('when the PRD exists but test cases are missing, should return test-cases-not-found', async () => {
    // given: a role carrier with no matching test-cases file
    // when: the coverage report is requested
    // then: the error names the expected test-cases path
    seedCarrier('## Acceptance criteria\n\n- one\n');
    const result = await getAcceptanceCoverage({ projectRoot: ws().path, requestId: RID });

    expect(isAcceptanceCoverageError(result)).toBe(true);
    const error = result as AcceptanceCoverageError;
    expect(error.kind).toBe('test-cases-not-found');
    if (error.kind === 'test-cases-not-found') {
      expect(error.expectedPath).toContain(join('qa', 'test-cases', `${RID}.md`));
    }
  });

  it('when earlier session dirs lack the capsule, should continue to the session holding it', async () => {
    // given: an empty session dir sorting before the session that holds the capsule
    // when: the coverage report is computed without a pinned session
    // then: the lookup skips the empty dir and reads the capsule and its test cases
    seedCapsule(
      ['---', `sessionId: "b-holder"`, '---', '', '## Acceptance criteria', '', '- one', ''].join(
        '\n'
      ),
      'b-holder'
    );
    seedTestCases('## Test Case: covers\n- **Acceptance:** A1\n', 'b-holder');
    mkdirSync(join(ws().path, '.peaks', '_runtime', 'aaa-empty', 'prd'), { recursive: true });

    const report = await reportFor();

    expect(report.prdPath).toContain(`handoff-${RID}.md`);
    expect(report.testCasesPath).toContain(join('b-holder', 'qa', 'test-cases'));
    expect(report.ok).toBe(true);
  });

  it('when a pinned session lacks the capsule, should report prd-not-found', async () => {
    // given: a capsule in one session and a request pinned to another session
    // when: the coverage report is requested for the pinned session
    // then: the lookup reports prd-not-found rather than reading the other session
    seedCapsule('## Acceptance criteria\n\n- one\n', 'sid-other');
    const result = await getAcceptanceCoverage({
      projectRoot: ws().path,
      requestId: RID,
      sessionId: 'sid-pinned'
    });

    expect(isAcceptanceCoverageError(result)).toBe(true);
    expect((result as AcceptanceCoverageError).kind).toBe('prd-not-found');
  });

  it('when a capsule declares an unsafe session id, should fall back to the session dir it was found in', async () => {
    // given: a capsule whose frontmatter names a traversal path and test cases in its own dir
    // when: the coverage report is computed without a pinned session
    // then: the unsafe declaration is refused and the containing session dir is used
    seedCapsule(
      ['---', 'sessionId: "../escape"', '---', '', '## Acceptance criteria', '', '- one', ''].join(
        '\n'
      ),
      'sid-safe'
    );
    seedTestCases('## Test Case: covers\n- **Acceptance:** A1\n', 'sid-safe');

    const report = await reportFor();

    expect(report.testCasesPath).toContain(join('sid-safe', 'qa', 'test-cases'));
    expect(report.ok).toBe(true);
  });

  it('when a capsule is found without a declared session id, should use the directory session id', async () => {
    // given: a frontmatter-less capsule with no session id option
    // when: the coverage report is computed using a pinned session that holds it
    // then: the pinned session's test-cases path is used
    seedCapsule(
      ['---', 'sessionId: ""', '---', '', '## Acceptance criteria', '', '- one', ''].join('\n'),
      'sid-declared-empty'
    );
    seedTestCases('## Test Case: covers\n- **Acceptance:** A1\n', 'sid-declared-empty');

    const report = await reportFor('sid-declared-empty');

    expect(report.testCasesPath).toContain(join('sid-declared-empty', 'qa', 'test-cases'));
    expect(report.ok).toBe(true);
  });

  it('when the capsule has no frontmatter and no session option, should use the declaring directory id', async () => {
    // given: a capsule with no frontmatter declaration and test cases in the same session dir
    // when: the coverage report is computed without a pinned session
    // then: the containing session dir supplies the session id
    seedCapsule(['## Acceptance criteria', '', '- one', ''].join('\n'), 'sid-from-dir');
    seedTestCases('## Test Case: covers\n- **Acceptance:** A1\n', 'sid-from-dir');

    const report = await reportFor();

    expect(report.testCasesPath).toContain(join('sid-from-dir', 'qa', 'test-cases'));
    expect(report.ok).toBe(true);
  });

  it('when capsule frontmatter omits sessionId, should fall back to the containing session dir', async () => {
    // given: a capsule with frontmatter that names other fields but no sessionId line
    // when: the coverage report is computed without a pinned session
    // then: the directory session id is used for the test-cases path
    seedCapsule(
      [
        '---',
        `requestId: "${RID}"`,
        'schemaVersion: 2',
        '---',
        '',
        '# PRD handoff',
        '',
        '## Acceptance criteria',
        '',
        '- one',
        ''
      ].join('\n'),
      'sid-no-declared'
    );
    seedTestCases('## Test Case: covers\n- **Acceptance:** A1\n', 'sid-no-declared');

    const report = await reportFor();

    expect(report.testCasesPath).toContain(join('sid-no-declared', 'qa', 'test-cases'));
    expect(report.ok).toBe(true);
  });
});
