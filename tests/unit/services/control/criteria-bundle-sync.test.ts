// tests/unit/services/control/criteria-bundle-sync.test.ts
//
// Unit tests for rebuilding a lane's ref-only criteria bundle from the
// full-criterion store. A sync crosses the filesystem boundary twice: it reads
// the store and it writes the registry.
//
// Dimensions covered:
//   - behavior: the ref mapping, the in-force status filter and version
//     determinism
//   - integration: the bundle round-trips through the real registry on a temp tree
// Dimensions omitted:
//   - render: the persisted JSON is asserted through the registry read-back, not
//     as a separate byte-level output surface.
//   - a11y: no human-visible text or exit code.

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { syncCriteriaBundle } from '~/src/services/control/criteria-bundle-sync.js';
import {
  hashCriteriaBundle,
  readCriteriaBundle
} from '~/src/services/control/criteria-registry.js';
import { writeCriterion } from '~/src/services/control/criterion-store.js';
import type { Criterion } from '~/src/services/control/criterion.js';

declareDimensions(
  'tests/unit/services/control/criteria-bundle-sync.test.ts',
  ['behavior', 'integration'],
  [
    {
      dim: 'render',
      reason:
        'the persisted JSON is asserted through the registry read-back, not as an output surface'
    },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

function criterionAt(
  id: string,
  status: Criterion['status'],
  layer: Criterion['layer'] = 'method'
): Criterion {
  return {
    id,
    statement: `criterion ${id}`,
    layer,
    status,
    predicate: { kind: 'gate-fail-at-least', gateId: 'verify-pipeline', count: 2 },
    supportingTickets: [`rid-${id}`],
    promotedAt: '2026-11-29T00:00:00Z',
    signature: {
      decidedBy: 'SquabbyZ',
      decidedAt: '2026-11-29T00:00:00Z',
      verbatimChoice: 'promote it'
    }
  };
}

describe('Scenario: behavior — rebuild the bundle from the store', () => {
  it('when three criteria are stored, should map them to refs in id order and read back equal', () => {
    // given: a store holding three in-force criteria written out of id order
    // when: syncCriteriaBundle runs
    // then: the three refs are in id order and the registry reads back the same bundle
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeCriterion(root, 'peaks-code', criterionAt('c-3', 'active'));
    writeCriterion(root, 'peaks-code', criterionAt('c-1', 'active'));
    writeCriterion(root, 'peaks-code', criterionAt('c-2', 'suspect'));

    const bundle = syncCriteriaBundle(root, 'peaks-code');

    expect(bundle.lane).toBe('peaks-code');
    expect(bundle.criteria).toEqual([
      { id: 'c-1', layer: 'method', status: 'active' },
      { id: 'c-2', layer: 'method', status: 'suspect' },
      { id: 'c-3', layer: 'method', status: 'active' }
    ]);
    expect(bundle.version).toMatch(/^[0-9a-f]{16}$/);
    expect(readCriteriaBundle(root, 'peaks-code')).toEqual(bundle);
  });

  it('when the same store is synced twice, should produce the same version', () => {
    // given: a store holding two in-force criteria
    // when: syncCriteriaBundle runs twice over the unchanged store
    // then: both versions are identical and the second bundle equals the first
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeCriterion(root, 'peaks-code', criterionAt('c-1', 'active'));
    writeCriterion(root, 'peaks-code', criterionAt('c-2', 'suspect'));

    const first = syncCriteriaBundle(root, 'peaks-code');
    const second = syncCriteriaBundle(root, 'peaks-code');

    expect(second.version).toBe(first.version);
    expect(second).toEqual(first);
  });

  it('when the store is empty, should write an empty bundle rather than fail', () => {
    // given: a project root with no criteria for the lane
    // when: syncCriteriaBundle runs
    // then: the bundle carries no criteria and the registry still holds it
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    const bundle = syncCriteriaBundle(root, 'peaks-code');

    expect(bundle.criteria).toEqual([]);
    expect(readCriteriaBundle(root, 'peaks-code')).toEqual(bundle);
  });

  it('when the store holds an unapproved or retired criterion, should leave it out', () => {
    // given: a store holding one active criterion beside a candidate and a retired one
    // when: syncCriteriaBundle runs
    // then: only the in-force criterion reaches the bundle
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeCriterion(root, 'peaks-code', criterionAt('c-active', 'active'));
    writeCriterion(root, 'peaks-code', criterionAt('c-candidate', 'candidate'));
    writeCriterion(root, 'peaks-code', criterionAt('c-retired', 'retired'));

    const bundle = syncCriteriaBundle(root, 'peaks-code');

    expect(bundle.criteria).toEqual([{ id: 'c-active', layer: 'method', status: 'active' }]);
  });

  it('when only a candidate is stored, should still write an empty bundle', () => {
    // given: a store whose only criterion is a candidate
    // when: syncCriteriaBundle runs
    // then: the bundle carries no refs and the registry holds the empty bundle
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeCriterion(root, 'peaks-code', criterionAt('c-candidate', 'candidate'));

    const bundle = syncCriteriaBundle(root, 'peaks-code');

    expect(bundle.criteria).toEqual([]);
    expect(readCriteriaBundle(root, 'peaks-code')).toEqual(bundle);
  });

  it('when an implementation-layer criterion is stored, should preserve its layer in the ref', () => {
    // given: a store holding one implementation-layer criterion
    // when: syncCriteriaBundle runs
    // then: the ref carries layer implementation
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeCriterion(root, 'peaks-code', criterionAt('c-impl', 'active', 'implementation'));

    const bundle = syncCriteriaBundle(root, 'peaks-code');

    expect(bundle.criteria).toEqual([{ id: 'c-impl', layer: 'implementation', status: 'active' }]);
  });

  it('when a bundle is rebuilt, should stamp it with the hash of its own lane and refs', () => {
    // given: a store holding two in-force criteria
    // when: syncCriteriaBundle runs
    // then: the version equals the bundle's own hash, re-derived from lane and refs
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeCriterion(root, 'peaks-code', criterionAt('c-1', 'active'));
    writeCriterion(root, 'peaks-code', criterionAt('c-2', 'suspect'));

    const bundle = syncCriteriaBundle(root, 'peaks-code');

    expect(bundle.version).toBe(hashCriteriaBundle(bundle));
  });

  it('when a criterion is added between syncs, should change the version and replace the refs', () => {
    // given: a synced store that then gains a third criterion
    // when: syncCriteriaBundle runs again
    // then: the version changes and the registry holds all three refs, not an appended copy
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeCriterion(root, 'peaks-code', criterionAt('c-1', 'active'));
    writeCriterion(root, 'peaks-code', criterionAt('c-2', 'active'));
    const first = syncCriteriaBundle(root, 'peaks-code');

    writeCriterion(root, 'peaks-code', criterionAt('c-3', 'suspect'));
    const second = syncCriteriaBundle(root, 'peaks-code');

    expect(second.version).not.toBe(first.version);
    expect(second.criteria).toHaveLength(3);
    expect(readCriteriaBundle(root, 'peaks-code')?.criteria).toEqual([
      { id: 'c-1', layer: 'method', status: 'active' },
      { id: 'c-2', layer: 'method', status: 'active' },
      { id: 'c-3', layer: 'method', status: 'suspect' }
    ]);
  });
});
