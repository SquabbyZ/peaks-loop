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
  criteriaRegistryPath,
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

function writeRawBundle(root: string, raw: unknown): void {
  const dir = join(root, '.peaks', 'control', 'criteria');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'peaks-code.json'), JSON.stringify(raw));
}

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

  it('when the empty bundle is built, should carry version one and no criteria', () => {
    // given: a lane
    // when: emptyCriteriaBundle is called
    // then: the bundle is version one with an empty criteria list
    expect(emptyCriteriaBundle('peaks-code')).toEqual({
      version: '1',
      lane: 'peaks-code',
      criteria: []
    });
  });

  it('when the empty bundle for a known lane is hashed, should return the pinned digest', () => {
    // given: the empty bundle for the peaks-code lane
    // when: hashCriteriaBundle is called
    // then: the pinned 16-character digest is returned
    expect(hashCriteriaBundle(emptyCriteriaBundle('peaks-code'))).toBe('352b65ea7afd8061');
  });

  it('when a one-criterion bundle is hashed, should return the pinned digest', () => {
    // given: one active method criterion on the peaks-code lane
    // when: hashCriteriaBundle is called
    // then: the pinned 16-character digest is returned
    const bundle = {
      version: '1',
      lane: 'peaks-code',
      criteria: [{ id: 'c1', layer: 'method' as const, status: 'active' as const }]
    };

    expect(hashCriteriaBundle(bundle)).toBe('e8dff0ee4414fec4');
  });

  it('when a bundle is hashed, should return 16 lowercase hex characters', () => {
    // given: the empty bundle
    // when: hashCriteriaBundle is called
    // then: the digest is a 16-character lowercase hex string
    expect(hashCriteriaBundle(emptyCriteriaBundle('peaks-code'))).toMatch(/^[0-9a-f]{16}$/);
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

  it('when a two-criterion bundle is hashed, should return the pinned digest', () => {
    // given: one method and one implementation criterion in a fixed order
    // when: hashCriteriaBundle is called
    // then: the pinned digest covers both criteria as a JSON array
    const bundle = {
      version: '1',
      lane: 'peaks-code',
      criteria: [
        { id: 'c1', layer: 'method' as const, status: 'active' as const },
        { id: 'c2', layer: 'implementation' as const, status: 'suspect' as const }
      ]
    };

    expect(hashCriteriaBundle(bundle)).toBe('8e34e6878e03f226');
  });

  it('when two criteria swap order, should change the digest', () => {
    // given: the same two criteria written in opposite array order
    // when: hashCriteriaBundle is called for each
    // then: array order is part of the digest even though object keys are not
    const method = { id: 'c1', layer: 'method' as const, status: 'active' as const };
    const implementation = {
      id: 'c2',
      layer: 'implementation' as const,
      status: 'suspect' as const
    };

    expect(
      hashCriteriaBundle({ version: '1', lane: 'peaks-code', criteria: [method, implementation] })
    ).not.toBe(
      hashCriteriaBundle({ version: '1', lane: 'peaks-code', criteria: [implementation, method] })
    );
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

  it('when a bundle file carries a non-string version, should return null', () => {
    // given: a criteria file whose version is a number
    // when: readCriteriaBundle is called
    // then: it returns null instead of the malformed bundle
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeRawBundle(root, { version: 1, lane: 'peaks-code', criteria: [] });

    expect(readCriteriaBundle(root, 'peaks-code')).toBeNull();
  });

  it('when a bundle file carries a non-string lane, should return null', () => {
    // given: a criteria file whose lane is null
    // when: readCriteriaBundle is called
    // then: it returns null instead of the malformed bundle
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeRawBundle(root, { version: '1', lane: null, criteria: [] });

    expect(readCriteriaBundle(root, 'peaks-code')).toBeNull();
  });

  it('when a bundle file carries a non-array criteria field, should return null', () => {
    // given: a criteria file whose criteria is an object
    // when: readCriteriaBundle is called
    // then: it returns null instead of the malformed bundle
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeRawBundle(root, { version: '1', lane: 'peaks-code', criteria: {} });

    expect(readCriteriaBundle(root, 'peaks-code')).toBeNull();
  });

  it('when a bundle file is a JSON array, should return null', () => {
    // given: a criteria file whose top-level value is an array
    // when: readCriteriaBundle is called
    // then: it returns null instead of the malformed bundle
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeRawBundle(root, []);

    expect(readCriteriaBundle(root, 'peaks-code')).toBeNull();
  });

  it('when a bundle file is a JSON string, should return null', () => {
    // given: a criteria file whose top-level value is a string
    // when: readCriteriaBundle is called
    // then: it returns null instead of the non-object value
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeRawBundle(root, 'peaks-code');

    expect(readCriteriaBundle(root, 'peaks-code')).toBeNull();
  });

  it('when a bundle file carries no version, should return null', () => {
    // given: a criteria file without the required version key
    // when: readCriteriaBundle is called
    // then: it returns null because every readable bundle carries a version
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeRawBundle(root, { lane: 'peaks-code', criteria: [] });

    expect(readCriteriaBundle(root, 'peaks-code')).toBeNull();
  });

  it('when a criterion is null, should return null', () => {
    // given: a criteria file whose only criterion is null
    // when: readCriteriaBundle is called
    // then: it returns null instead of throwing
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeRawBundle(root, { version: '1', lane: 'peaks-code', criteria: [null] });

    expect(readCriteriaBundle(root, 'peaks-code')).toBeNull();
  });

  it('when a criterion is an array, should return null', () => {
    // given: a criteria file whose only criterion is an array
    // when: readCriteriaBundle is called
    // then: it returns null instead of throwing
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeRawBundle(root, { version: '1', lane: 'peaks-code', criteria: [[]] });

    expect(readCriteriaBundle(root, 'peaks-code')).toBeNull();
  });

  it('when a criterion has a non-string id, should return null', () => {
    // given: a criteria file whose criterion id is a number
    // when: readCriteriaBundle is called
    // then: it returns null instead of the malformed bundle
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeRawBundle(root, {
      version: '1',
      lane: 'peaks-code',
      criteria: [{ id: 1, layer: 'method', status: 'active' }]
    });

    expect(readCriteriaBundle(root, 'peaks-code')).toBeNull();
  });

  it('when a criterion has an unknown layer, should return null', () => {
    // given: a criteria file whose criterion layer is not method or implementation
    // when: readCriteriaBundle is called
    // then: it returns null instead of the malformed bundle
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeRawBundle(root, {
      version: '1',
      lane: 'peaks-code',
      criteria: [{ id: 'c1', layer: 'other', status: 'active' }]
    });

    expect(readCriteriaBundle(root, 'peaks-code')).toBeNull();
  });

  it('when a criterion has an unknown status, should return null', () => {
    // given: a criteria file whose criterion status is not active or suspect
    // when: readCriteriaBundle is called
    // then: it returns null instead of the malformed bundle
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    writeRawBundle(root, {
      version: '1',
      lane: 'peaks-code',
      criteria: [{ id: 'c1', layer: 'method', status: 'done' }]
    });

    expect(readCriteriaBundle(root, 'peaks-code')).toBeNull();
  });

  it('when the lane is not a safe path segment, should return null', () => {
    // given: a project root and an unsafe lane
    // when: readCriteriaBundle is called
    // then: it returns null instead of escaping the registry
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    expect(readCriteriaBundle(root, '../escape')).toBeNull();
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

  it('when a bundle holds an implementation/suspect criterion, should read it back unchanged', () => {
    // given: a bundle with the other valid layer and status pair
    // when: it is written and read through the registry
    // then: the read bundle equals the written one
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    const bundle = {
      version: '1',
      lane: 'peaks-code',
      criteria: [{ id: 'c2', layer: 'implementation' as const, status: 'suspect' as const }]
    };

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

describe('Scenario: integration — the registry path', () => {
  it('when the lane is safe, should build the path under .peaks/control/criteria', () => {
    // given: a project root and a safe lane with dots, underscores and a hyphen
    // when: criteriaRegistryPath is called
    // then: the path is that lane's bundle under the registry directory
    expect(criteriaRegistryPath('/root', 'a.b_c-d')).toBe(
      join('/root', '.peaks', 'control', 'criteria', 'a.b_c-d.json')
    );
  });

  it('when a two-character safe lane is given, should build its path', () => {
    // given: a safe lane made of two letters
    // when: criteriaRegistryPath is called
    // then: the lane is accepted and its path is returned
    expect(criteriaRegistryPath('/root', 'ab')).toBe(
      join('/root', '.peaks', 'control', 'criteria', 'ab.json')
    );
  });

  it('when the lane has a leading unsafe character, should refuse it', () => {
    // given: a lane with a leading space
    // when: criteriaRegistryPath is called
    // then: it throws before any filesystem call
    expect(() => criteriaRegistryPath('/root', ' a')).toThrow(/safe path segment/);
  });

  it('when the lane has a trailing unsafe character, should refuse it', () => {
    // given: a lane with a trailing space
    // when: criteriaRegistryPath is called
    // then: it throws before any filesystem call
    expect(() => criteriaRegistryPath('/root', 'a ')).toThrow(/safe path segment/);
  });

  it('when the lane contains a path separator, should refuse it', () => {
    // given: a lane containing a forward slash
    // when: criteriaRegistryPath is called
    // then: it throws before any filesystem call
    expect(() => criteriaRegistryPath('/root', 'a/b')).toThrow(/safe path segment/);
  });

  it('when the lane is a dot or dot-dot segment, should refuse it', () => {
    // given: the two path traversal segments
    // when: criteriaRegistryPath is called for each
    // then: both throw before any filesystem call
    expect(() => criteriaRegistryPath('/root', '.')).toThrow(/safe path segment/);
    expect(() => criteriaRegistryPath('/root', '..')).toThrow(/safe path segment/);
  });

  it('when the lane is empty, should refuse it', () => {
    // given: an empty lane
    // when: criteriaRegistryPath is called
    // then: it throws before any filesystem call
    expect(() => criteriaRegistryPath('/root', '')).toThrow(/safe path segment/);
  });
});
