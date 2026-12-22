// tests/unit/services/openspec/openspec-archive-evidence.test.ts
//
// Behaviour of the archive evidence parser and gates: missing-file/heading
// fallbacks, markdown table row rules (header, separator, fenced headings,
// status normalization, optional anchors), malformed-block errors, spec-file
// detection and the coverage gate verdicts. All files live under os.tmpdir().
//
// Dimensions covered: behavior, integration.
// Omitted: render (returns structured evidence/gate objects, no renderer) and
// a11y (no terminal or UI surface; error text is asserted as data).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  changeHasSpecs,
  evaluateGate,
  parseCoverageEvidence
} from '../../../../src/services/openspec/openspec-archive-evidence.js';
import {
  OpenSpecArchiveError,
  type CoverageEvidence,
  type CoverageRequirementRow
} from '../../../../src/services/openspec/openspec-archive-types.js';

declareDimensions(
  'tests/unit/services/openspec/openspec-archive-evidence.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'returns structured evidence and verdict objects, no renderer' },
    { dim: 'a11y', reason: 'no terminal or UI surface; messages are asserted as structured data' }
  ]
);

const roots: string[] = [];

function tempDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-openspec-evidence-'));
  roots.push(root);
  return root;
}

function writeFile(filePath: string, body: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, body, 'utf8');
}

function emptyEvidence(): CoverageEvidence {
  return {
    rows: [],
    present: false,
    capabilityRows: [],
    summaryStatus: 'unavailable',
    capabilityValidation: 'not-enforced',
    staleFiles: [],
    mismatches: []
  };
}

function evidenceWith(rows: CoverageRequirementRow[]): CoverageEvidence {
  return { ...emptyEvidence(), rows, present: true };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — Coverage Evidence parsing', () => {
  it('when the proposal file is missing, should return an empty unavailable evidence object', async () => {
    // given: a proposal path that does not exist on disk
    // when: parseCoverageEvidence reads it
    // then: the empty unavailable evidence shape is returned
    const root = tempDir();
    expect(await parseCoverageEvidence(join(root, 'missing-proposal.md'))).toEqual(emptyEvidence());
  });

  it('when the proposal has no Coverage Evidence heading, should report present false', async () => {
    // given: a proposal with unrelated headings only
    // when: parseCoverageEvidence scans it
    // then: present is false and rows are empty
    const root = tempDir();
    const proposal = join(root, 'proposal.md');
    writeFile(proposal, ['# Change', '', '## Why', '', 'Because tests are good.', ''].join('\n'));
    expect(await parseCoverageEvidence(proposal)).toEqual(emptyEvidence());
  });

  it('when a Coverage Evidence table has valid rows, should parse valid entries with line numbers and anchors', async () => {
    // given: a proposal whose table mixes valid rows, headers, separators, bad rows and a fenced heading
    // when: parseCoverageEvidence scans the block
    // then: only valid data rows survive with correct line numbers and optional anchors
    const root = tempDir();
    const proposal = join(root, 'proposal.md');
    writeFile(
      proposal,
      [
        '# Change',
        '',
        '## Coverage Evidence',
        '',
        '| capability | requirement | status | testAnchor |',
        '| --- | --- | --- | --- |',
        '| quality-gates | 100% coverage | covered | tests/q.test.ts |',
        '| quality-gates | partial req | partial |  |',
        '| quality-gates | no anchor | uncovered |',
        '| quality-gates | bad status | done | tests/x.test.ts |',
        '| quality-gates | short |',
        'not a row',
        '| - - - | --- | --- |',
        '```md',
        '## Fake heading inside fence',
        '```',
        '| Capability | Requirement | Status |',
        '| quality-gates | after fence | covered | tests/after.test.ts |',
        '',
        '## Next',
        '| quality-gates | rejected | covered | tests/no.test.ts |',
        ''
      ].join('\n')
    );
    const parsed = await parseCoverageEvidence(proposal);
    expect(parsed).toEqual({
      ...emptyEvidence(),
      present: true,
      rows: [
        {
          capability: 'quality-gates',
          requirement: '100% coverage',
          status: 'covered',
          testAnchor: 'tests/q.test.ts',
          line: 7
        },
        {
          capability: 'quality-gates',
          requirement: 'partial req',
          status: 'partial',
          line: 8
        },
        {
          capability: 'quality-gates',
          requirement: 'no anchor',
          status: 'uncovered',
          line: 9
        },
        {
          capability: 'quality-gates',
          requirement: 'after fence',
          status: 'covered',
          testAnchor: 'tests/after.test.ts',
          line: 18
        }
      ]
    });
  });

  it('when a heading exists without parsable rows, should throw the malformed evidence error', async () => {
    // given: a proposal with the heading followed by prose, and one with only a table header
    // when: parseCoverageEvidence parses each
    // then: both reject with OPENSPEC_COVERAGE_EVIDENCE_MALFORMED carrying the path
    const root = tempDir();
    const prose = join(root, 'prose.md');
    writeFile(prose, ['## Coverage Evidence', '', 'No table here.', ''].join('\n'));
    const headerOnly = join(root, 'header-only.md');
    writeFile(
      headerOnly,
      [
        '## Coverage Evidence',
        '',
        '| capability | requirement | status |',
        '| --- | --- | --- |',
        ''
      ].join('\n')
    );
    for (const proposalPath of [prose, headerOnly]) {
      const caught = await parseCoverageEvidence(proposalPath).catch((error: unknown) => error);
      expect(caught).toBeInstanceOf(OpenSpecArchiveError);
      const error = caught as OpenSpecArchiveError;
      expect(error.name).toBe('OpenSpecArchiveError');
      expect(error.code).toBe('OPENSPEC_COVERAGE_EVIDENCE_MALFORMED');
      expect(error.message).toContain('no parsable requirement rows');
      expect(error.detail).toEqual({ proposalPath });
    }
  });
});

describe('integration — spec detection and coverage gate verdicts', () => {
  it('when a change has no specs directory, should report false', async () => {
    // given: a change root without a specs directory
    // when: changeHasSpecs inspects it
    // then: the result is false
    const root = tempDir();
    expect(await changeHasSpecs(root)).toBe(false);
  });

  it('when specs contains non-directories and an empty directory before a real spec, should return true', async () => {
    // given: a specs root with a file, a folder without spec.md and a folder with spec.md
    // when: changeHasSpecs scans it
    // then: it skips the non-spec entries, survives the missing spec.md and returns true
    const root = tempDir();
    const specs = join(root, 'specs');
    writeFile(join(specs, 'notes.txt'), 'not a dir');
    mkdirSync(join(specs, 'empty-folder'), { recursive: true });
    writeFile(join(specs, 'quality-gates', 'spec.md'), '# Spec\n');
    expect(await changeHasSpecs(root)).toBe(true);
  });

  it('when a specs directory has no readable spec.md, should return false', async () => {
    // given: an empty specs directory and a specs directory with only unrelated entries
    // when: changeHasSpecs scans each
    // then: both return false
    const emptyRoot = tempDir();
    mkdirSync(join(emptyRoot, 'specs'), { recursive: true });
    expect(await changeHasSpecs(emptyRoot)).toBe(false);
    const unrelatedRoot = tempDir();
    writeFile(join(unrelatedRoot, 'specs', 'notes.txt'), 'x');
    mkdirSync(join(unrelatedRoot, 'specs', 'empty-folder'), { recursive: true });
    expect(await changeHasSpecs(unrelatedRoot)).toBe(false);
  });

  it('when every evidence row is covered, should pass the gate', () => {
    // given: two covered requirement rows
    // when: evaluateGate checks the evidence
    // then: the gate returns ok true
    const rows: CoverageRequirementRow[] = [
      { capability: 'caps', requirement: 'one', status: 'covered', line: 3 },
      { capability: 'caps', requirement: 'two', status: 'covered', line: 4 }
    ];
    expect(evaluateGate(evidenceWith(rows))).toEqual({ ok: true });
  });

  it('when rows include partial or uncovered entries, should fail naming only those rows', () => {
    // given: one covered row, one partial row and one uncovered row
    // when: evaluateGate checks the evidence
    // then: the gate fails with requirement-not-fully-covered and the two failing rows
    const partial: CoverageRequirementRow = {
      capability: 'caps',
      requirement: 'partial one',
      status: 'partial',
      line: 5
    };
    const uncovered: CoverageRequirementRow = {
      capability: 'caps',
      requirement: 'uncovered one',
      status: 'uncovered',
      line: 6
    };
    const covered: CoverageRequirementRow = {
      capability: 'caps',
      requirement: 'covered one',
      status: 'covered',
      line: 4
    };
    const verdict = evaluateGate(evidenceWith([covered, partial, uncovered]));
    expect(verdict).toEqual({
      ok: false,
      reason: 'requirement-not-fully-covered',
      failing: [partial, uncovered]
    });
  });

  it('when evidence carries no rows at all, should fail with no-coverage-evidence-block', () => {
    // given: evidence with an empty row list
    // when: evaluateGate checks it
    // then: the gate fails with no-coverage-evidence-block and no failing rows
    expect(evaluateGate(evidenceWith([]))).toEqual({
      ok: false,
      reason: 'no-coverage-evidence-block',
      failing: []
    });
  });
});
