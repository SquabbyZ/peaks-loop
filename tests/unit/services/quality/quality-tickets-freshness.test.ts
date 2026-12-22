// tests/unit/services/quality/quality-tickets-freshness.test.ts
//
// Filesystem boundary for the release-scope ticket readers: missing sources,
// Markdown table streaming, the max-age freshness rules and the readable
// refusal wording (error name, code, relative path, ticket id and limit).
//
// Dimensions covered: integration (real temp files + clock boundary),
// a11y (error code/name and human-readable message wording).
// Companion file `quality-tickets.test.ts` covers render and parsing behavior.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadTickets } from '../../../../src/services/quality/quality-tickets.js';
import { QualityInputError } from '../../../../src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/quality-tickets-freshness.test.ts',
  ['integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'normalized record shapes are covered in quality-tickets.test.ts'
    },
    {
      dim: 'behavior',
      reason: 'JSON/Markdown parsing rules are covered in quality-tickets.test.ts'
    }
  ]
);

type Kind = 'requirement' | 'bug';

const NOW = new Date('2026-12-22T12:00:00.000Z');
const ws = withTmpWorkspacePerTest('peaks-quality-tickets-freshness-');

function write(root: string, rel: string, content: string): string {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
  return file;
}

function load(
  root: string,
  rel: string,
  kind: Kind,
  maxAgeHours = 0,
  now: Date = NOW
): ReturnType<typeof loadTickets> {
  return loadTickets({ projectRoot: root, relativePath: rel, kind, maxAgeHours, now });
}

function captureError(fn: () => unknown): QualityInputError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(QualityInputError);
    return error as QualityInputError;
  }
  throw new Error('expected QualityInputError but the call returned');
}

describe('(integration) filesystem loading and freshness', () => {
  it('when the ticket source file is missing, should refuse as unavailable for both kinds', () => {
    // given: a project root with no ticket files
    // when: requirement and bug loads run
    // then: each raises QUALITY_SCOPE_SOURCE_UNAVAILABLE naming the relative path
    const root = ws().path;

    const requirement = captureError(() => load(root, 'scope/requirements.json', 'requirement'));
    expect(requirement.code).toBe('QUALITY_SCOPE_SOURCE_UNAVAILABLE');
    expect(requirement.message).toContain('requirement source not found: scope/requirements.json');

    const bug = captureError(() => load(root, 'scope/bugs.json', 'bug'));
    expect(bug.code).toBe('QUALITY_SCOPE_SOURCE_UNAVAILABLE');
    expect(bug.message).toContain('bug source not found: scope/bugs.json');
  });

  it('when a Markdown table parses rows, should skip separators, empty rows and stop at prose', () => {
    // given: a table with separator row, short rows, a data separator and trailing prose
    // when: the requirement table loads
    // then: four records are returned and rows after the prose are ignored
    const root = ws().path;
    write(
      root,
      'scope/table.md',
      [
        '# Release scope',
        'Some intro | not a header',
        '| ID | Status | Routes | APIS | Updated At |',
        '| :--- | :---: | ---: | --- | --- |',
        '| R-1 | accepted | users, /admin | GET /u; POST /u | 2026-12-22T00:00:00.000Z |',
        '| R-2 | unaccepted |',
        '| | accepted | | | |',
        '| --- | --- | --- | --- | --- |',
        '| R-4 | accepted | a |',
        'not a table row',
        '| R-5 | accepted | b |'
      ].join('\n')
    );

    expect(load(root, 'scope/table.md', 'requirement')).toEqual([
      {
        id: 'R-1',
        status: 'accepted',
        routes: ['/users', '/admin'],
        apis: ['GET /u', 'POST /u'],
        updatedAt: '2026-12-22T00:00:00.000Z'
      },
      { id: 'R-2', status: 'unaccepted', routes: [], apis: [], updatedAt: '' },
      { id: '', status: 'accepted', routes: [], apis: [], updatedAt: '' },
      { id: 'R-4', status: 'accepted', routes: ['/a'], apis: [], updatedAt: '' }
    ]);
  });

  it('when a Markdown row is shorter than the header columns, should fall back to empty cells', () => {
    // given: a table with a leading Seq column and a short trailing row
    // when: the requirement table loads
    // then: the short row is treated as having no id/status and skipped
    const root = ws().path;
    write(
      root,
      'scope/short.md',
      ['| Seq | ID | Status |', '| --- | --- | --- |', '| 1 | R-7 | accepted |', '| 2 |'].join('\n')
    );

    expect(load(root, 'scope/short.md', 'requirement')).toEqual([
      { id: 'R-7', status: 'accepted', routes: [], apis: [], updatedAt: null }
    ]);
  });

  it('when a ticket is updated exactly at the max-age boundary, should accept it', () => {
    // given: a ticket updated exactly 24 hours before now
    // when: it loads with maxAgeHours 24
    // then: it is not considered stale
    const root = ws().path;
    write(
      root,
      'scope/fresh.json',
      JSON.stringify([{ id: 'R-1', status: 'accepted', updatedAt: '2026-12-21T12:00:00.000Z' }])
    );

    const records = load(root, 'scope/fresh.json', 'requirement', 24);

    expect(records).toHaveLength(1);
    expect(records[0]?.id).toBe('R-1');
  });

  it('when a ticket is updated in the future, should accept it', () => {
    // given: a ticket whose updatedAt is after now
    // when: it loads with a positive maxAgeHours
    // then: it is not considered stale
    const root = ws().path;
    write(
      root,
      'scope/future.json',
      JSON.stringify([{ id: 'R-1', status: 'accepted', updatedAt: '2026-12-23T00:00:00.000Z' }])
    );

    expect(load(root, 'scope/future.json', 'requirement', 24)).toHaveLength(1);
  });

  it('when a ticket is older than maxAgeHours, should refuse as stale', () => {
    // given: a ticket updated 25 hours before now
    // when: it loads with maxAgeHours 24
    // then: the stale refusal names the ticket, timestamp and limit
    const root = ws().path;
    write(
      root,
      'scope/stale.json',
      JSON.stringify([{ id: 'R-1', status: 'accepted', updatedAt: '2026-12-21T11:00:00.000Z' }])
    );

    const error = captureError(() => load(root, 'scope/stale.json', 'requirement', 24));
    expect(error.code).toBe('QUALITY_SCOPE_STALE');
    expect(error.message).toContain('ticket R-1');
    expect(error.message).toContain('2026-12-21T11:00:00.000Z');
    expect(error.message).toContain('older than 24h');
  });

  it('when a ticket has a missing or unreadable updatedAt, should refuse as stale with a positive max age', () => {
    // given: one ticket with a null updatedAt and one with unparseable text
    // when: both load with maxAgeHours 24
    // then: each raises QUALITY_SCOPE_STALE saying updatedAt is unreadable
    const root = ws().path;
    write(root, 'scope/no-updated.json', JSON.stringify([{ id: 'R-1', status: 'accepted' }]));
    write(
      root,
      'scope/bad-updated.json',
      JSON.stringify([{ id: 'R-2', status: 'accepted', updatedAt: 'not-a-date' }])
    );

    for (const file of ['scope/no-updated.json', 'scope/bad-updated.json']) {
      const error = captureError(() => load(root, file, 'requirement', 24));
      expect(error.code).toBe('QUALITY_SCOPE_STALE');
      expect(error.message).toContain('has no readable updatedAt');
    }
  });

  it('when maxAgeHours is zero or negative, should skip freshness checks entirely', () => {
    // given: a ticket with no updatedAt
    // when: it loads with zero and negative maxAgeHours
    // then: both calls succeed without a stale refusal
    const root = ws().path;
    write(root, 'scope/no-updated.json', JSON.stringify([{ id: 'R-1', status: 'accepted' }]));

    expect(load(root, 'scope/no-updated.json', 'requirement', 0)).toHaveLength(1);
    expect(load(root, 'scope/no-updated.json', 'requirement', -1)).toHaveLength(1);
  });

  it('when a Markdown table has no updated column, should treat updatedAt as stale under a positive max age', () => {
    // given: a minimal two-column Markdown table loaded with maxAgeHours 24
    // when: it loads
    // then: the null updatedAt triggers the stale refusal
    const root = ws().path;
    write(
      root,
      'scope/minimal.md',
      ['| id | status |', '| --- | --- |', '| R-1 | accepted |'].join('\n')
    );

    const error = captureError(() => load(root, 'scope/minimal.md', 'requirement', 24));
    expect(error.code).toBe('QUALITY_SCOPE_STALE');
    expect(error.message).toContain('ticket R-1 has no readable updatedAt');
  });
});

describe('(a11y) refusals carry readable codes and relative paths', () => {
  it('when a refusal is raised, should use QualityInputError with a relative path in the message', () => {
    // given: a missing file inside a real temp project root
    // when: the load fails
    // then: the error name is QualityInputError and the message omits the absolute root
    const root = ws().path;
    const error = captureError(() => load(root, 'scope/requirements.json', 'requirement'));

    expect(error.name).toBe('QualityInputError');
    expect(error.message).toContain('scope/requirements.json');
    expect(error.message).not.toContain(root);
  });

  it('when a corrupt ticket is refused, should name the relative file and ticket index', () => {
    // given: a JSON file whose second ticket lacks a status
    // when: the load fails
    // then: the message is written against the relative path and readable index
    const root = ws().path;
    write(
      root,
      'scope/corrupt.json',
      JSON.stringify([{ id: 'R-1', status: 'accepted' }, { id: 'R-2' }])
    );

    const error = captureError(() => load(root, 'scope/corrupt.json', 'requirement'));

    expect(error.message).toBe('scope/corrupt.json ticket[1] must carry string id and status');
    expect(error.message).not.toContain(root);
  });
});
