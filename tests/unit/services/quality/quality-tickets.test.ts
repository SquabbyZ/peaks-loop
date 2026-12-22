// tests/unit/services/quality/quality-tickets.test.ts
//
// Release-scope ticket parsing: JSON arrays/objects and Markdown tables both
// normalize to the fixed status enums, and every unrecognised status or
// corrupt entry is a refusal with a named error code.
//
// Dimensions covered: render (normalized records + ticket mappers), behavior
// (JSON/Markdown parsing, status validation).
// Companion file `quality-tickets-freshness.test.ts` covers the filesystem
// loading/freshness boundary and refusal-message wording.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  asBugTickets,
  asRequirementTickets,
  loadTickets
} from '../../../../src/services/quality/quality-tickets.js';
import { QualityInputError } from '../../../../src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/quality-tickets.test.ts',
  ['render', 'behavior'],
  [
    {
      dim: 'integration',
      reason:
        'filesystem loading and freshness boundaries live in quality-tickets-freshness.test.ts'
    },
    {
      dim: 'a11y',
      reason: 'refusal message wording is asserted in quality-tickets-freshness.test.ts'
    }
  ]
);

type Kind = 'requirement' | 'bug';

const NOW = new Date('2026-12-22T12:00:00.000Z');
const ws = withTmpWorkspacePerTest('peaks-quality-tickets-');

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

describe('(render) normalized ticket records', () => {
  it('when a JSON array of requirements loads, should normalize status, routes and apis', () => {
    // given: a JSON array with status casing, array/string lists and bad types
    // when: the requirement tickets load
    // then: statuses are lowercased, routes normalized and non-strings dropped
    const root = ws().path;
    write(
      root,
      'scope/requirements.json',
      JSON.stringify([
        {
          id: 'R-1',
          status: 'Accepted',
          routes: ['users', ' /admin ', 7],
          apis: ['GET /u', 9],
          updatedAt: '2026-12-22T00:00:00.000Z'
        },
        { id: 'R-2', status: 'unaccepted', routes: 'a, b;c', api: 'POST /x' },
        { id: 'R-3', status: 'accepted', routes: ['', ' / ', 'users/'], updatedAt: 123 }
      ])
    );

    const records = load(root, 'scope/requirements.json', 'requirement');

    expect(records).toEqual([
      {
        id: 'R-1',
        status: 'accepted',
        routes: ['/users', '/admin'],
        apis: ['GET /u'],
        updatedAt: '2026-12-22T00:00:00.000Z'
      },
      {
        id: 'R-2',
        status: 'unaccepted',
        routes: ['/a', '/b', '/c'],
        apis: ['POST /x'],
        updatedAt: null
      },
      {
        id: 'R-3',
        status: 'accepted',
        routes: ['/', '/', '/users'],
        apis: [],
        updatedAt: null
      }
    ]);
  });

  it('when a JSON object carries a bugs array, should normalize bug statuses', () => {
    // given: a bugs object with whitespace-padded and mixed-case statuses
    // when: the bug tickets load
    // then: statuses normalize to the bug enum and missing fields become empty
    const root = ws().path;
    write(
      root,
      'scope/bugs.json',
      JSON.stringify({
        bugs: [
          { id: 'B-1', status: ' CLOSED ', routes: 'users', apis: 'DELETE /u' },
          { id: 'B-2', status: 'open' },
          { id: 'B-3', status: 'verified' }
        ]
      })
    );

    const records = load(root, 'scope/bugs.json', 'bug');

    expect(records).toEqual([
      {
        id: 'B-1',
        status: 'closed',
        routes: ['/users'],
        apis: ['DELETE /u'],
        updatedAt: null
      },
      { id: 'B-2', status: 'open', routes: [], apis: [], updatedAt: null },
      { id: 'B-3', status: 'verified', routes: [], apis: [], updatedAt: null }
    ]);
  });

  it('when the JSON root uses tickets or items keys, should find the embedded array', () => {
    // given: a requirement file keyed by items and a bug file keyed by tickets
    // when: both ticket files load
    // then: the embedded arrays are parsed
    const root = ws().path;
    write(
      root,
      'scope/items.json',
      JSON.stringify({ items: [{ id: 'R-1', status: 'accepted', routes: [] }] })
    );
    write(root, 'scope/tickets.json', JSON.stringify({ tickets: [{ id: 'B-1', status: 'open' }] }));

    expect(load(root, 'scope/items.json', 'requirement').map((r) => r.id)).toEqual(['R-1']);
    expect(load(root, 'scope/tickets.json', 'bug').map((r) => r.id)).toEqual(['B-1']);
  });

  it('when JSON is a top-level bug array, should parse bug statuses', () => {
    // given: a top-level array of bug tickets
    // when: the bug tickets load
    // then: the array entries are returned
    const root = ws().path;
    write(root, 'scope/bugs-array.json', JSON.stringify([{ id: 'B-9', status: 'open' }]));

    expect(load(root, 'scope/bugs-array.json', 'bug')).toEqual([
      { id: 'B-9', status: 'open', routes: [], apis: [], updatedAt: null }
    ]);
  });

  it('when a Markdown table uses header aliases, should map the alias columns', () => {
    // given: two Markdown tables using the documented header aliases
    // when: each table loads
    // then: routes, apis and updatedAt map from the alias columns
    const root = ws().path;
    write(
      root,
      'scope/alias-a.md',
      [
        '| Id | Status | Page | Interfaces | UpdatedAt |',
        '| --- | --- | --- | --- | --- |',
        '| Q-1 | accepted | home | GET /h | 2026-12-22T00:00:00.000Z |'
      ].join('\n')
    );
    write(
      root,
      'scope/alias-b.md',
      [
        '| ID | Status | Route | API | Updated |',
        '| --- | --- | --- | --- | --- |',
        '| Q-2 | accepted | profile/ | POST /p | 2026-12-22T01:00:00.000Z |'
      ].join('\n')
    );

    expect(load(root, 'scope/alias-a.md', 'requirement')[0]).toEqual({
      id: 'Q-1',
      status: 'accepted',
      routes: ['/home'],
      apis: ['GET /h'],
      updatedAt: '2026-12-22T00:00:00.000Z'
    });
    expect(load(root, 'scope/alias-b.md', 'requirement')[0]).toEqual({
      id: 'Q-2',
      status: 'accepted',
      routes: ['/profile'],
      apis: ['POST /p'],
      updatedAt: '2026-12-22T01:00:00.000Z'
    });
  });

  it('when ticket records are mapped through the typed helpers, should copy fields into new objects', () => {
    // given: normalized ticket records loaded from a JSON file
    // when: the requirement and bug mappers run
    // then: each mapper returns structurally equal new objects
    const root = ws().path;
    write(
      root,
      'scope/map.json',
      JSON.stringify([
        { id: 'R-1', status: 'accepted', routes: ['a'], apis: ['GET /a'], updatedAt: 't' }
      ])
    );
    const records = load(root, 'scope/map.json', 'requirement');

    const requirements = asRequirementTickets(records);
    const bugs = asBugTickets(records);

    expect(requirements).toEqual(records);
    expect(requirements[0]).not.toBe(records[0]);
    expect(bugs).toEqual(records);
    expect(bugs[0]).not.toBe(records[0]);
    expect(asRequirementTickets([])).toEqual([]);
    expect(asBugTickets([])).toEqual([]);
  });
});

describe('(behavior) ticket parsing and validation', () => {
  it('when a JSON string list has blanks and loose whitespace, should drop empty entries', () => {
    // given: comma and semicolon list strings padded with whitespace and blanks
    // when: the ticket loads
    // then: only non-empty trimmed entries remain
    const root = ws().path;
    write(
      root,
      'scope/lists.json',
      JSON.stringify([
        { id: 'R-1', status: 'accepted', routes: ' , users,, ; admin ; ', apis: 'GET /a;;;POST /b' }
      ])
    );

    expect(load(root, 'scope/lists.json', 'requirement')[0]).toEqual({
      id: 'R-1',
      status: 'accepted',
      routes: ['/users', '/admin'],
      apis: ['GET /a', 'POST /b'],
      updatedAt: null
    });
  });

  it('when the JSON carries no ticket array, should refuse with a corrupt-source error', () => {
    // given: four JSON shapes that contain no ticket array
    // when: each file loads
    // then: each raises QUALITY_SCOPE_SOURCE_CORRUPT
    const root = ws().path;
    const cases: ReadonlyArray<{ file: string; text: string }> = [
      { file: 'scope/obj.json', text: '{}' },
      { file: 'scope/null.json', text: 'null' },
      { file: 'scope/string.json', text: '"hello"' },
      { file: 'scope/nonarray.json', text: '{"requirements":{}}' }
    ];
    for (const testCase of cases) {
      write(root, testCase.file, testCase.text);
      const error = captureError(() => load(root, testCase.file, 'requirement'));
      expect(error.code).toBe('QUALITY_SCOPE_SOURCE_CORRUPT');
      expect(error.message).toContain('carries no ticket array');
    }
  });

  it('when a JSON ticket lacks string id or status, should refuse and name the index', () => {
    // given: a file whose second entry is missing a status and one with null entry
    // when: each file loads
    // then: the corrupt-ticket error names the failing index
    const root = ws().path;
    write(
      root,
      'scope/missing-status.json',
      JSON.stringify([{ id: 'R-1', status: 'accepted' }, { id: 'R-2' }])
    );
    write(root, 'scope/null-entry.json', JSON.stringify([null]));
    write(root, 'scope/number-id.json', JSON.stringify([{ id: 1, status: 'accepted' }]));

    const second = captureError(() => load(root, 'scope/missing-status.json', 'requirement'));
    expect(second.code).toBe('QUALITY_SCOPE_SOURCE_CORRUPT');
    expect(second.message).toContain('ticket[1] must carry string id and status');

    const nullEntry = captureError(() => load(root, 'scope/null-entry.json', 'requirement'));
    expect(nullEntry.message).toContain('ticket[0] must carry string id and status');

    const numberId = captureError(() => load(root, 'scope/number-id.json', 'requirement'));
    expect(numberId.message).toContain('ticket[0] must carry string id and status');
  });

  it('when a status is not in the kind enum, should refuse with an unknown-status error', () => {
    // given: a requirement with a bug status and a bug with a requirement status
    // when: each file loads
    // then: the error names the kind and the raw value
    const root = ws().path;
    write(root, 'scope/req-bad.json', JSON.stringify([{ id: 'R-1', status: ' open ' }]));
    write(root, 'scope/bug-bad.json', JSON.stringify([{ id: 'B-1', status: 'accepted' }]));

    const requirement = captureError(() => load(root, 'scope/req-bad.json', 'requirement'));
    expect(requirement.code).toBe('QUALITY_SCOPE_STATUS_UNKNOWN');
    expect(requirement.message).toContain('unrecognised requirement status " open "');

    const bug = captureError(() => load(root, 'scope/bug-bad.json', 'bug'));
    expect(bug.code).toBe('QUALITY_SCOPE_STATUS_UNKNOWN');
    expect(bug.message).toContain('unrecognised bug status "accepted"');
  });

  it('when a Markdown table has no id/status header, should refuse as corrupt', () => {
    // given: prose with pipe rows that never carry both id and status
    // when: the file loads
    // then: the error points at the missing header
    const root = ws().path;
    write(root, 'scope/no-header.md', 'intro\n| id | name |\n| status | name |');

    const error = captureError(() => load(root, 'scope/no-header.md', 'requirement'));
    expect(error.code).toBe('QUALITY_SCOPE_SOURCE_CORRUPT');
    expect(error.message).toContain('has no id/status table header');
  });

  it('when a Markdown row carries an unknown status, should refuse with an unknown-status error', () => {
    // given: a Markdown requirement table whose row says closed
    // when: the file loads
    // then: the unknown-status refusal fires
    const root = ws().path;
    write(
      root,
      'scope/bad-row.md',
      ['| id | status |', '| --- | --- |', '| R-1 | closed |'].join('\n')
    );

    const error = captureError(() => load(root, 'scope/bad-row.md', 'requirement'));
    expect(error.code).toBe('QUALITY_SCOPE_STATUS_UNKNOWN');
    expect(error.message).toContain('unrecognised requirement status "closed"');
  });

  it('when a Markdown table only has id/status columns, should leave routes/api/updated empty', () => {
    // given: a two-column bug table
    // when: the file loads
    // then: routes and apis are empty and updatedAt is null
    const root = ws().path;
    write(
      root,
      'scope/minimal.md',
      ['| id | status |', '| --- | --- |', '| B-1 | open |'].join('\n')
    );

    expect(load(root, 'scope/minimal.md', 'bug')).toEqual([
      { id: 'B-1', status: 'open', routes: [], apis: [], updatedAt: null }
    ]);
  });

  it('when an empty ticket file is provided, should return an empty list', () => {
    // given: a whitespace-only ticket file
    // when: the file loads
    // then: no tickets are returned and no refusal is raised
    const root = ws().path;
    write(root, 'scope/empty.json', '  \n\t\n');

    expect(load(root, 'scope/empty.json', 'requirement')).toEqual([]);
  });

  it('when a ticket file contains malformed non-table text, should refuse as corrupt', () => {
    // given: a file that is neither JSON nor a ticket table
    // when: the file loads
    // then: it falls back to the Markdown reader and refuses the missing header
    const root = ws().path;
    write(root, 'scope/garbage.txt', '{broken');

    const error = captureError(() => load(root, 'scope/garbage.txt', 'requirement'));
    expect(error.code).toBe('QUALITY_SCOPE_SOURCE_CORRUPT');
    expect(error.message).toContain('has no id/status table header');
  });
});
