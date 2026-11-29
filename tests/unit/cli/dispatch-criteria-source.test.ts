// tests/unit/cli/dispatch-criteria-source.test.ts
//
// rid-524 (INJ-criteria-source): `loadDispatchCriteria` is the bridge between a
// DAG dispatch's lane and the project criterion store. The store is the only
// source of truth here — the loader must not re-walk directories or re-sort;
// it maps the lane and delegates.
//
// The fail-soft rule is the point of the second scenario: a dispatch must never
// break because the criterion store is empty, absent or damaged. An empty list
// means "nothing in force", which is exactly the pre-slice behaviour.
//
// Dimensions covered:
//   - behavior:    the lane mapping on a store seeded by `writeCriterion`.
//   - integration: an absent store on a real temp tree resolves to `[]`.
// Dimensions omitted:
//   - render: the loader returns data, not a rendered output surface.
//   - a11y:   no human-visible text or exit code.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { loadDispatchCriteria } from '../../../src/cli/commands/dispatch-criteria-source.js';
import { writeCriterion } from '../../../src/services/control/criterion-store.js';
import type { Criterion } from '../../../src/services/control/criterion.js';

declareDimensions(
  'tests/unit/cli/dispatch-criteria-source.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the loader returns data, not a rendered output surface' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

let projectRoot: string;

beforeEach(() => {
  projectRoot = mkdtempSync(join(tmpdir(), 'rid-524-criteria-'));
});

afterEach(() => {
  rmSync(projectRoot, { recursive: true, force: true });
});

function criterion(id: string): Criterion {
  return {
    id,
    statement: `statement ${id}`,
    layer: 'method',
    status: 'active',
    predicate: { kind: 'gate-fail-at-least', gateId: 'verify-pipeline', count: 2 },
    supportingTickets: ['rid-1'],
    promotedAt: null,
    signature: null
  };
}

describe('Scenario: behavior — the dispatch lane selects its own store lane', () => {
  it('when a criterion sits in the peaks-code lane, should return it for the undefined lane', () => {
    // given: one criterion written to the peaks-code store lane
    // when:  the loader runs for a plain DAG dispatch (lane undefined)
    // then:  that criterion is returned
    writeCriterion(projectRoot, 'peaks-code', criterion('c-code'));

    expect(loadDispatchCriteria(projectRoot, undefined)).toEqual([criterion('c-code')]);
  });

  it('when both store lanes hold a criterion, should return only the fast lane for lane fast', () => {
    // given: a criterion in each store lane
    // when:  the loader runs for the fast lane
    // then:  only the peaks-race-code criterion is returned
    writeCriterion(projectRoot, 'peaks-code', criterion('c-code'));
    writeCriterion(projectRoot, 'peaks-race-code', criterion('c-fast'));

    expect(loadDispatchCriteria(projectRoot, 'fast')).toEqual([criterion('c-fast')]);
  });
});

describe('Scenario: integration — an empty store fails soft', () => {
  it('when the project root has no criterion store, should return an empty list without throwing', () => {
    // given: a project root with no .peaks/control/criteria tree
    // when:  the loader runs
    // then:  it returns [] instead of throwing
    expect(() => loadDispatchCriteria(projectRoot, undefined)).not.toThrow();
    expect(loadDispatchCriteria(projectRoot, undefined)).toEqual([]);
  });
});
