// tests/unit/services/control/criterion-store.test.ts
//
// Unit tests for the project-scoped full-criterion store: one JSON document per
// criterion under `.peaks/control/criteria/<lane>/`. Writing and reading cross
// the filesystem boundary; reading is fail-closed.
//
// Dimensions covered:
//   - behavior: an invalid criterion is refused and nothing is written
//   - integration: round-trip, missing, corrupt and unsafe paths on a real temp tree
// Dimensions omitted:
//   - render: the persisted JSON is asserted through the read round-trip, not as
//     a separate byte-level output surface.
//   - a11y: no human-visible text or exit code.

import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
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
  'tests/unit/services/control/criterion-store.test.ts',
  ['behavior', 'integration'],
  [
    {
      dim: 'render',
      reason: 'the persisted JSON is asserted through the read round-trip, not as an output surface'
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

describe('Scenario: integration — the criterion store on disk', () => {
  it('when a criterion is written and read back, should equal the written criterion', () => {
    // given: a project root and one valid criterion
    // when: writeCriterion is called and readCriterion reads it back
    // then: the read criterion equals the written one and the directory is lane-scoped
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    writeCriterion(root, 'peaks-code', criterion);

    expect(readCriterion(root, 'peaks-code', 'c-1')).toEqual(criterion);
    expect(criterionDir(root, 'peaks-code')).toBe(
      join(root, '.peaks', 'control', 'criteria', 'peaks-code')
    );
  });

  it('when no criterion file exists, should return null', () => {
    // given: a project root with no criteria store
    // when: readCriterion is called
    // then: it returns null instead of throwing
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    expect(readCriterion(root, 'peaks-code', 'c-1')).toBeNull();
  });

  it('when a corrupt file sits beside a valid one, should list only the valid criterion', () => {
    // given: a lane directory holding a malformed file and a wrongly shaped file
    // when: listCriteria is called
    // then: only the valid criterion is returned
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeCriterion(root, 'peaks-code', criterion);
    const dir = criterionDir(root, 'peaks-code');
    writeFileSync(join(dir, 'broken.json'), '{not json');
    writeFileSync(join(dir, 'shapeless.json'), JSON.stringify({ ...criterion, statement: '' }));

    expect(listCriteria(root, 'peaks-code')).toEqual([criterion]);
  });

  it('when a lane escapes the store, should read null, refuse the write, and list nothing', () => {
    // given: a lane that is not a single path segment
    // when: readCriterion, writeCriterion and listCriteria are called
    // then: the read is null, the write throws before any path is built, and the list is empty
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    expect(readCriterion(root, '../../x', 'c-1')).toBeNull();
    expect(() => writeCriterion(root, '../../x', criterion)).toThrow(/safe path segment/);
    expect(listCriteria(root, '../../x')).toEqual([]);
    expect(existsSync(join(root, '.peaks'))).toBe(false);
  });
});

describe('Scenario: behavior — writeCriterion validation', () => {
  it('when the criterion statement is empty, should refuse and write nothing', () => {
    // given: a criterion whose statement is empty
    // when: writeCriterion is called
    // then: it throws and no directory or file is created
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    expect(() => writeCriterion(root, 'peaks-code', { ...criterion, statement: '' })).toThrow(
      /invalid criterion/
    );
    expect(existsSync(criterionDir(root, 'peaks-code'))).toBe(false);
    expect(listCriteria(root, 'peaks-code')).toEqual([]);
  });
});
