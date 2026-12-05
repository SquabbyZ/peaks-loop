// tests/unit/prd/library-breaking-changes-doc.test.ts
//
// F15: the hand-curated breaking-changes table sat 184 days old (policy: 180)
// and was missing React 19, Tailwind 4 and React Router 7 entirely, so RD on a
// current major got no row to cross-check. This doc test pins the three new
// entries, the refresh date, the declared threshold, and the row counts of the
// libraries this slice did NOT touch.
//
// Dimensions covered:
//   - render:      the data/meta JSON shapes and counts
//   - behavior:    the three new entries exist for the current majors
//   - integration: the files on disk under schemas/
//   - a11y:        OMITTED (no human-visible surface beyond the assertions)

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/prd/library-breaking-changes-doc.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'no human-visible surface beyond the assertion messages' }]
);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const DATA_PATH = join(REPO_ROOT, 'schemas', 'library-breaking-changes.data.json');
const META_PATH = join(REPO_ROOT, 'schemas', 'library-breaking-changes.meta.json');

type BreakingChange = {
  readonly api: string;
  readonly replacement: string;
  readonly since: string;
};
type LibraryEntry = {
  readonly library: string;
  readonly fromMajor: number;
  readonly toMajor: number;
  readonly breakingChanges: readonly BreakingChange[];
};

const DATA = JSON.parse(readFileSync(DATA_PATH, 'utf8')) as LibraryEntry[];
const META = JSON.parse(readFileSync(META_PATH, 'utf8')) as {
  lastUpdated: string;
  freshnessPolicyDays: number;
  libraryCount: number;
  rowCount: number;
};

/** The three current-major entries F15 added. */
const NEW_ENTRIES = [
  { library: 'react', fromMajor: 18, toMajor: 19 },
  { library: 'tailwindcss', fromMajor: 3, toMajor: 4 },
  { library: 'react-router-dom', fromMajor: 6, toMajor: 7 }
] as const;

/** The libraries this slice must not have touched, with their pre-F15 row counts. */
const PRESERVED_ROWS = [
  { library: 'antd', fromMajor: 4, toMajor: 5, rows: 7 },
  { library: '@antv/g6', fromMajor: 4, toMajor: 5, rows: 4 },
  { library: '@mui/material', fromMajor: 4, toMajor: 5, rows: 4 },
  { library: 'react-router-dom', fromMajor: 5, toMajor: 6, rows: 7 },
  { library: 'tailwindcss', fromMajor: 2, toMajor: 3, rows: 4 },
  { library: '@reduxjs/toolkit', fromMajor: 1, toMajor: 2, rows: 3 },
  { library: 'next', fromMajor: 14, toMajor: 15, rows: 5 },
  { library: 'react', fromMajor: 17, toMajor: 18, rows: 5 },
  { library: 'typescript', fromMajor: 4, toMajor: 5, rows: 4 },
  { library: 'prisma', fromMajor: 4, toMajor: 5, rows: 4 },
  { library: 'eslint', fromMajor: 8, toMajor: 9, rows: 4 },
  { library: 'react-hook-form', fromMajor: 6, toMajor: 7, rows: 4 }
] as const;

function entry(library: string, fromMajor: number, toMajor: number): LibraryEntry | undefined {
  return DATA.find(
    (candidate) =>
      candidate.library === library &&
      candidate.fromMajor === fromMajor &&
      candidate.toMajor === toMajor
  );
}

describe('Scenario: render — the three current-major entries exist', () => {
  it('when the data file is read, should carry React 19, Tailwind 4 and React Router 7', () => {
    // given: the refreshed breaking-changes data
    // when: each current-major entry is looked up
    // then: it exists and carries at least one concrete breaking change
    for (const expected of NEW_ENTRIES) {
      const found = entry(expected.library, expected.fromMajor, expected.toMajor);
      expect(found, `${expected.library} ${expected.fromMajor}->${expected.toMajor}`).toBeDefined();
      expect(found?.breakingChanges.length).toBeGreaterThan(0);
    }
  });

  it('when the new entries are inspected, should date each change to the new major', () => {
    // given: the three new entries
    // when: their `since` strings are read
    // then: every change belongs to the toMajor line
    for (const expected of NEW_ENTRIES) {
      const found = entry(expected.library, expected.fromMajor, expected.toMajor);
      for (const change of found?.breakingChanges ?? []) {
        expect(change.since.startsWith(`${expected.toMajor}.`)).toBe(true);
      }
    }
  });
});

describe('Scenario: behavior — the metadata matches the data', () => {
  it('when the meta is read, should record the refresh date and the explicit threshold', () => {
    // given: the refreshed meta file
    // when: its date and policy are read
    // then: the date is 2026-12-06 and the threshold is an explicit positive number
    expect(META.lastUpdated).toBe('2026-12-06');
    expect(META.freshnessPolicyDays).toBe(180);
    expect(META.freshnessPolicyDays).toBeGreaterThan(0);
  });

  it('when the counts are compared, should match the actual rows', () => {
    // given: the data and the meta counts
    // when: the totals are recomputed
    // then: libraryCount and rowCount describe the real file
    const rows = DATA.reduce((sum, item) => sum + item.breakingChanges.length, 0);
    expect(META.libraryCount).toBe(DATA.length);
    expect(META.rowCount).toBe(rows);
  });
});

describe('Scenario: integration — untouched libraries keep their rows', () => {
  it('when the pre-existing entries are read, should keep their row counts', () => {
    // given: the twelve entries present before F15
    // when: each is looked up by library + major pair
    // then: its row count is unchanged, so the refresh appended only
    for (const expected of PRESERVED_ROWS) {
      const found = entry(expected.library, expected.fromMajor, expected.toMajor);
      expect(found, `${expected.library} ${expected.fromMajor}->${expected.toMajor}`).toBeDefined();
      expect(found?.breakingChanges.length).toBe(expected.rows);
    }
  });
});
