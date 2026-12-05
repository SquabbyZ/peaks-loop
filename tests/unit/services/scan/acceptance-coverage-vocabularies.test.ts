// tests/unit/services/scan/acceptance-coverage-vocabularies.test.ts
//
// F14: the coverage gate numbered criteria positionally (`A1..`) while PRDs
// spell them `AC-1..`, so a QA case that wrote the PRD's own label was recorded
// as an INVALID reference and blocked Gate E. Both vocabularies must link the
// same criterion; a reference to a criterion that does not exist stays invalid.
//
// Dimensions covered:
//   - behavior:    A-n, AC-n and an explicit AC-n-m label all resolve
//   - integration: real PRD + test-cases files on disk
//   - render:      OMITTED (the report shape is asserted inside behavior)
//   - a11y:        OMITTED (no human-visible surface of its own)

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  getAcceptanceCoverage,
  type AcceptanceCoverageReport
} from '../../../../src/services/scan/acceptance-coverage-service.js';

declareDimensions(
  'tests/unit/services/scan/acceptance-coverage-vocabularies.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the report shape is asserted inside behavior' },
    { dim: 'a11y', reason: 'no human-visible surface beyond the assertion messages' }
  ]
);

const SESSION_ID = '2026-12-06-session-f14';
const RID = '2026-12-06-acceptance-vocabularies';

const ws = withTmpWorkspacePerTest('peaks-acceptance-vocab-');

function prdBody(criteria: readonly string[]): string {
  return [
    `- session: ${SESSION_ID}`,
    '- type: feature',
    '',
    '# PRD',
    '',
    '## Acceptance criteria',
    '',
    ...criteria.map((criterion) => `- ${criterion}`),
    ''
  ].join('\n');
}

function write(relativePath: string, body: string): void {
  const absolute = join(ws().path, '.peaks', '_runtime', SESSION_ID, relativePath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, body, 'utf8');
}

function seedPrd(criteria: readonly string[]): void {
  write(join('prd', 'requests', `${RID}.md`), prdBody(criteria));
}

function seedTestCases(acceptanceRefs: string): void {
  write(
    join('qa', 'test-cases', `${RID}.md`),
    [
      '## Test cases',
      '',
      '## Test Case: covers a criterion',
      `- **Acceptance:** ${acceptanceRefs}`,
      ''
    ].join('\n')
  );
}

async function coverage(): Promise<AcceptanceCoverageReport> {
  const result = await getAcceptanceCoverage({ projectRoot: ws().path, requestId: RID });
  return result as AcceptanceCoverageReport;
}

describe('Scenario: behavior — both id vocabularies link the same criterion', () => {
  it('when a case references AC-1, should link the first criterion', async () => {
    // given: a PRD whose first criterion is spelled A1 only positionally
    // when: a QA case references it as AC-1
    // then: AC-1 links A1, A2 is the only uncovered item, nothing is invalid
    seedPrd(['first criterion', 'second criterion']);
    seedTestCases('AC-1');

    const report = await coverage();

    expect(report.invalidReferences).toEqual([]);
    expect(report.coverage.find((entry) => entry.acceptanceId === 'A1')?.testCases).toEqual([
      'covers a criterion'
    ]);
    expect(report.uncovered.map((item) => item.id)).toEqual(['A2']);
    expect(report.ok).toBe(false);
  });

  it('when a case references A1, should keep the positional behavior', async () => {
    // given: the same two criteria with the original A1 spelling
    // when: a QA case references A1
    // then: the result is exactly the pre-F14 result
    seedPrd(['first criterion', 'second criterion']);
    seedTestCases('A1');

    const report = await coverage();

    expect(report.invalidReferences).toEqual([]);
    expect(report.uncovered.map((item) => item.id)).toEqual(['A2']);
  });

  it('when a case references A-1, should accept the dashed spelling', async () => {
    // given: QA wrote the positional id with a dash
    // when: the coverage is computed
    // then: it links the first criterion and leaves the second uncovered
    seedPrd(['first criterion', 'second criterion']);
    seedTestCases('A-1');

    const report = await coverage();

    expect(report.invalidReferences).toEqual([]);
    expect(report.uncovered.map((item) => item.id)).toEqual(['A2']);
  });

  it('when a criterion carries its own AC-41-1 label, should link that label', async () => {
    // given: a PRD whose criterion declares the explicit multi-part label
    // when: a QA case references AC-41-1
    // then: the explicit label resolves to its criterion, not to invalid
    seedPrd(['AC-41-1：deployment form is single-machine', 'second criterion']);
    seedTestCases('AC-41-1');

    const report = await coverage();

    expect(report.invalidReferences).toEqual([]);
    expect(report.coverage.find((entry) => entry.acceptanceId === 'A1')?.testCases).toEqual([
      'covers a criterion'
    ]);
  });

  it('when a criterion carries an alphanumeric AC-G42-1 label, should link it too', async () => {
    // given: a PRD whose criterion declares a release-goal label
    // when: a QA case references AC-G42-1
    // then: the explicit label resolves to its criterion
    seedPrd(['AC-G42-1：the release follows QA', 'second criterion']);
    seedTestCases('AC-G42-1');

    const report = await coverage();

    expect(report.invalidReferences).toEqual([]);
    expect(report.coverage.find((entry) => entry.acceptanceId === 'A1')?.testCases).toEqual([
      'covers a criterion'
    ]);
  });

  it('when a case references AC-99, should keep the invalid judgment', async () => {
    // given: a reference to a criterion the PRD does not have
    // when: the coverage is computed
    // then: it is still invalid, and both criteria remain uncovered
    seedPrd(['first criterion', 'second criterion']);
    seedTestCases('AC-99');

    const report = await coverage();

    expect(report.invalidReferences).toEqual([
      { testCaseTitle: 'covers a criterion', reference: 'AC-99' }
    ]);
    expect(report.uncovered.map((item) => item.id)).toEqual(['A1', 'A2']);
    expect(report.ok).toBe(false);
  });
});

describe('Scenario: integration — both spellings in one case', () => {
  it('when one case lists AC-1 and another lists A2, should cover both', async () => {
    // given: two cases, one per vocabulary
    // when: the coverage is computed
    // then: the two vocabularies compose without an invalid reference
    seedPrd(['first criterion', 'second criterion']);
    write(
      join('qa', 'test-cases', `${RID}.md`),
      [
        '## Test cases',
        '',
        '## Test Case: first',
        '- **Acceptance:** AC-1',
        '',
        '## Test Case: second',
        '- **Acceptance:** A2',
        ''
      ].join('\n')
    );

    const report = await coverage();

    expect(report.invalidReferences).toEqual([]);
    expect(report.uncovered).toEqual([]);
    expect(report.ok).toBe(true);
  });
});
