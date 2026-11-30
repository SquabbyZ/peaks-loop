// tests/unit/services/control/criteria-registry.test.ts
//
// Unit tests for the project-scoped criteria registry: a hashable bundle per
// lane and a fail-closed reader. Hashing is pure; reading and writing cross the
// filesystem boundary.
//
// Dimensions covered:
//   - behavior: equal bundles hash identically whatever their key order
//   - integration: missing, corrupt and round-tripped bundles on a real temp tree
// Dimensions omitted:
//   - render: the persisted JSON is asserted through the read round-trip, not as
//     a separate byte-level output surface.
//   - a11y: no human-visible text or exit code.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  emptyCriteriaBundle,
  hashCriteriaBundle,
  readCriteriaBundle,
  writeCriteriaBundle
} from '~/src/services/control/criteria-registry.js';

declareDimensions(
  'tests/unit/services/control/criteria-registry.test.ts',
  ['behavior', 'integration'],
  [
    {
      dim: 'render',
      reason: 'the persisted JSON is asserted through the read round-trip, not as an output surface'
    },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

describe('Scenario: behavior — hashCriteriaBundle', () => {
  it('when two equal bundles differ only in key order, should hash to the same 16 characters', () => {
    // given: the same bundle built twice with its keys inserted in a different order
    // when: hashCriteriaBundle is called for each
    // then: both digests are identical and 16 characters long
    const a = {
      version: '1',
      lane: 'peaks-code',
      criteria: [{ id: 'c1', layer: 'method' as const, status: 'active' as const }]
    };
    const b = {
      criteria: [{ status: 'active' as const, layer: 'method' as const, id: 'c1' }],
      lane: 'peaks-code',
      version: '1'
    };

    expect(hashCriteriaBundle(a)).toBe(hashCriteriaBundle(b));
    expect(hashCriteriaBundle(a)).toHaveLength(16);
  });

  it('when two bundles differ only in version, should hash to the same digest', () => {
    // given: the same lane and criteria under two different version stamps
    // when: hashCriteriaBundle is called for each
    // then: the version is not part of the digest
    const lane = 'peaks-code';
    const criteria = [{ id: 'c1', layer: 'method' as const, status: 'active' as const }];

    expect(hashCriteriaBundle({ version: '1', lane, criteria })).toBe(
      hashCriteriaBundle({ version: '9', lane, criteria })
    );
  });

  it('when a criterion is added, should change the digest', () => {
    // given: a one-criterion bundle and the same bundle with a second criterion
    // when: hashCriteriaBundle is called for each
    // then: the criteria are part of the digest and the two differ
    const one = {
      version: '1',
      lane: 'peaks-code',
      criteria: [{ id: 'c1', layer: 'method' as const, status: 'active' as const }]
    };
    const two = {
      ...one,
      criteria: [
        ...one.criteria,
        { id: 'c2', layer: 'implementation' as const, status: 'suspect' as const }
      ]
    };

    expect(hashCriteriaBundle(one)).not.toBe(hashCriteriaBundle(two));
  });
});

describe('Scenario: integration — the registry on disk', () => {
  it('when no bundle file exists, should return null', () => {
    // given: a project root with no criteria registry
    // when: readCriteriaBundle is called
    // then: it returns null instead of throwing
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    expect(readCriteriaBundle(root, 'peaks-code')).toBeNull();
  });

  it('when the bundle file holds corrupt JSON, should return null', () => {
    // given: a criteria file that is not valid JSON
    // when: readCriteriaBundle is called
    // then: it returns null instead of throwing
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    mkdirSync(join(root, '.peaks', 'control', 'criteria'), { recursive: true });
    writeFileSync(join(root, '.peaks', 'control', 'criteria', 'peaks-code.json'), '{not json');

    expect(readCriteriaBundle(root, 'peaks-code')).toBeNull();
  });

  it('when a bundle is written and read back, should equal the written bundle', () => {
    // given: an empty bundle for a lane
    // when: it is written and then read through the registry
    // then: the read bundle equals the written one
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    const bundle = emptyCriteriaBundle('peaks-code');

    writeCriteriaBundle(root, 'peaks-code', bundle);

    expect(readCriteriaBundle(root, 'peaks-code')).toEqual(bundle);
  });

  it('when a stamped bundle is read back, should satisfy version === hashCriteriaBundle(readback)', () => {
    // given: a bundle whose version is the hash of its own content
    // when: it is written, read back, and re-hashed
    // then: the read-back version equals the hash of the read-back bundle
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    const draft = emptyCriteriaBundle('peaks-code');
    const bundle = { ...draft, version: hashCriteriaBundle(draft) };

    writeCriteriaBundle(root, 'peaks-code', bundle);
    const readback = readCriteriaBundle(root, 'peaks-code');
    if (readback === null) throw new Error('written bundle did not read back');

    expect(readback.version).toBe(hashCriteriaBundle(readback));
  });
});
