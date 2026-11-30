// tests/unit/services/control/criterion-store-lanes.test.ts
//
// Unit tests for the lane- and path-safety edges of the project-scoped
// full-criterion store: the single-segment allow-list that keeps a lane or an
// id from escaping the project, the extension filter on a directory listing,
// the id ordering of the listing, and the stored byte shape. Reading and
// writing cross the filesystem boundary.
//
// Dimensions covered:
//   - behavior: an unsafe lane or id is refused before any path is built
//   - integration: listing, sorting, skipping and the stored file on a real temp tree
// Dimensions omitted:
//   - render: the stored bytes are asserted through a raw read, not a renderer surface.
//   - a11y: no human-visible text or exit code.

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  criterionDir,
  listCriteria,
  readCriterion,
  writeCriterion
} from '~/src/services/control/criterion-store.js';
import type { Criterion } from '~/src/services/control/criterion.js';

declareDimensions(
  'tests/unit/services/control/criterion-store-lanes.test.ts',
  ['behavior', 'integration'],
  [
    {
      dim: 'render',
      reason: 'the persisted bytes are asserted through a raw read, not an output surface'
    },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

const criterion: Criterion = {
  id: 'c-1',
  statement: 'record the decision before dispatching',
  layer: 'method',
  status: 'active',
  predicate: { kind: 'gate-fail-at-least', gateId: 'verify-pipeline', count: 2 },
  supportingTickets: ['rid-500', 'rid-501'],
  promotedAt: '2026-11-29T00:00:00Z',
  signature: {
    decidedBy: 'SquabbyZ',
    decidedAt: '2026-11-29T00:00:00Z',
    verbatimChoice: 'promote it'
  }
};

describe('Scenario: behavior — the single-segment allow-list', () => {
  it('when a lane is the current-dir or parent token, should refuse the read and the write', () => {
    // given: a project root and a criterion, with lane '.' and then '..'
    // when: readCriterion and writeCriterion are called with each token
    // then: every read is null, every write throws, and no directory is created
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    expect(readCriterion(root, '.', 'c-1')).toBeNull();
    expect(readCriterion(root, '..', 'c-1')).toBeNull();
    expect(() => writeCriterion(root, '.', criterion)).toThrow(/safe path segment/);
    expect(() => writeCriterion(root, '..', criterion)).toThrow(/safe path segment/);
    expect(existsSync(join(root, '.peaks'))).toBe(false);
  });

  it('when an id is the current-dir or parent token, should refuse the read and the write', () => {
    // given: a safe lane and a criterion whose id is '.' and then '..'
    // when: readCriterion and writeCriterion are called with each id
    // then: the read is null, the write throws, and no lane directory is created
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    expect(readCriterion(root, 'peaks-code', '.')).toBeNull();
    expect(readCriterion(root, 'peaks-code', '..')).toBeNull();
    expect(() => writeCriterion(root, 'peaks-code', { ...criterion, id: '.' })).toThrow(
      /safe path segment/
    );
    expect(() => writeCriterion(root, 'peaks-code', { ...criterion, id: '..' })).toThrow(
      /safe path segment/
    );
    expect(existsSync(join(root, '.peaks'))).toBe(false);
  });

  it('when a lane or id holds a character outside the allow-list, should refuse it', () => {
    // given: lanes with a space and a punctuation, and an id with a path separator
    // when: read, write and list are called with each unsafe name
    // then: the read is null, the write throws, the list is empty and no path is built
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    expect(readCriterion(root, 'peaks code', 'c-1')).toBeNull();
    expect(() => writeCriterion(root, 'peaks code', criterion)).toThrow(/safe path segment/);
    expect(listCriteria(root, 'lane!')).toEqual([]);
    expect(() => writeCriterion(root, 'lane!', criterion)).toThrow(/safe path segment/);
    expect(readCriterion(root, 'peaks-code', 'c/1')).toBeNull();
    expect(() => writeCriterion(root, 'peaks-code', { ...criterion, id: 'c/1' })).toThrow(
      /safe path segment/
    );
    expect(existsSync(join(root, '.peaks'))).toBe(false);
  });
});

describe('Scenario: integration — listing and the stored bytes', () => {
  it('when a non-json file holds a valid criterion, should skip it by extension', () => {
    // given: a lane holding one stored criterion and a .txt file with valid criterion JSON
    // when: listCriteria reads the lane
    // then: only the .json criterion is listed and the .txt is ignored
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeCriterion(root, 'peaks-code', criterion);
    const dir = criterionDir(root, 'peaks-code');
    writeFileSync(join(dir, 'extra.txt'), JSON.stringify({ ...criterion, id: 'c-9' }));

    expect(listCriteria(root, 'peaks-code').map((entry) => entry.id)).toEqual(['c-1']);
  });

  it('when two criteria are stored out of id order, should list them sorted by id', () => {
    // given: a lane where c-2 is written before c-1
    // when: listCriteria reads the lane
    // then: the ids come back ascending regardless of write order
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeCriterion(root, 'peaks-code', { ...criterion, id: 'c-2' });
    writeCriterion(root, 'peaks-code', { ...criterion, id: 'c-1' });

    expect(listCriteria(root, 'peaks-code').map((entry) => entry.id)).toEqual(['c-1', 'c-2']);
  });

  it('when a criterion is stored, should write pretty json with one trailing newline', () => {
    // given: a project root and one valid criterion
    // when: writeCriterion stores it and the raw file is read back
    // then: the file is pretty-printed JSON terminated by exactly one newline
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeCriterion(root, 'peaks-code', criterion);
    const raw = readFileSync(join(criterionDir(root, 'peaks-code'), 'c-1.json'), 'utf8');

    expect(raw.endsWith('\n')).toBe(true);
    expect(raw.endsWith('\n\n')).toBe(false);
    expect(raw).toBe(`${JSON.stringify(criterion, null, 2)}\n`);
  });

  it('when the lane directory does not exist, should list nothing without throwing', () => {
    // given: a project root where the lane directory was never created
    // when: listCriteria reads the lane
    // then: it returns an empty list instead of throwing
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    expect(listCriteria(root, 'peaks-code')).toEqual([]);
  });
});
