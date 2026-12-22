// tests/unit/services/container/container-lease.test.ts
//
// Behaviour, rendering and refusal coverage for the pure container-lease
// store: role TTL lookup, id generation, lifecycle transitions, consumption
// deduplication, activity window, serialization round-trip, path helpers and
// every deserialization validation error.
//
// Dimensions covered: behavior, render, a11y.
// Dimensions omitted:
//   - integration: the module is pure over strings, paths and random bytes with
//     no filesystem, subprocess, network or env boundary.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  DEFAULT_TTL_MS,
  DEFAULT_TTL_BY_ROLE,
  containerLeaseFilePath,
  containerLeaseStoreDir,
  deserializeContainerLease,
  finalizeContainerLease,
  generateContainerLeaseId,
  isContainerLeaseActive,
  markContainerExpired,
  markContainerGc,
  markContainerReleased,
  recordContainerConsumption,
  serializeContainerLease,
  ttlForContainerRole,
  type ContainerLeaseDraft
} from '../../../../src/services/container/container-lease.js';

declareDimensions(
  'tests/unit/services/container/container-lease.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure helpers over strings, paths and random bytes with no fs/env boundary'
    }
  ]
);

const MINUTE = 60_000;

function draft(overrides: Partial<ContainerLeaseDraft> = {}): ContainerLeaseDraft {
  return {
    leaseId: 'lease-1',
    rid: 'rid-1',
    role: 'rd',
    path: '/work',
    image: 'node:22-slim',
    containerId: 'container-1',
    createdAt: 1_000,
    expiresAt: 2_000,
    purpose: 'run tests',
    ...overrides
  };
}

describe('(behavior) role TTL lookup', () => {
  it('when a role is known in any casing, should return its configured TTL', () => {
    // given: the default TTL table and role names in lower, upper and mixed case
    // when: ttlForContainerRole looks up each role
    // then: each known role maps to its table entry and the default stays rd
    expect(DEFAULT_TTL_MS).toBe(30 * MINUTE);
    expect(ttlForContainerRole('rd')).toBe(30 * MINUTE);
    expect(ttlForContainerRole('QA')).toBe(15 * MINUTE);
    expect(ttlForContainerRole('Ui')).toBe(60 * MINUTE);
    expect(ttlForContainerRole('sc')).toBe(30 * MINUTE);
    expect(ttlForContainerRole('prd')).toBe(15 * MINUTE);
    expect(ttlForContainerRole('general')).toBe(30 * MINUTE);
    expect(DEFAULT_TTL_BY_ROLE['ui']).toBe(60 * MINUTE);
  });

  it('when a role is unknown or empty, should fall back to the rd TTL', () => {
    // given: roles that are absent from the TTL table
    // when: ttlForContainerRole looks them up
    // then: the rd TTL is returned as the fallback
    expect(ttlForContainerRole('unknown-role')).toBe(30 * MINUTE);
    expect(ttlForContainerRole('')).toBe(30 * MINUTE);
    expect(ttlForContainerRole('general-purpose')).toBe(30 * MINUTE);
  });
});

describe('(behavior) lifecycle and consumption', () => {
  it('when a draft is finalized, should mark it active with no consumers and keep every field', () => {
    // given: a complete lease draft
    // when: finalizeContainerLease wraps it
    // then: the lease carries active status, an empty consumer list and the draft fields
    const lease = finalizeContainerLease(draft());

    expect(lease).toEqual({ ...draft(), status: 'active', consumedBySubAgents: [] });
  });

  it('when terminal markers are applied, should change only status and not mutate the input', () => {
    // given: an active lease
    // when: released, expired and gc markers are each applied
    // then: each result has its own status while the original lease stays active
    const active = finalizeContainerLease(draft());
    const released = markContainerReleased(active);
    const expired = markContainerExpired(active);
    const gc = markContainerGc(active);

    expect(released.status).toBe('released');
    expect(expired.status).toBe('expired');
    expect(gc.status).toBe('gc');
    expect(active.status).toBe('active');
    expect(released.leaseId).toBe('lease-1');
    expect(gc.expiresAt).toBe(2_000);
  });

  it('when a sub-agent is recorded once and then again, should append once and reuse the lease', () => {
    // given: an active lease with no consumers
    // when: the same sub-agent id is recorded twice and a second id once
    // then: the duplicate call returns the same object and distinct ids are appended in order
    const active = finalizeContainerLease(draft());
    const first = recordContainerConsumption(active, 'sub-1');
    const duplicate = recordContainerConsumption(first, 'sub-1');
    const second = recordContainerConsumption(first, 'sub-2');

    expect(first.consumedBySubAgents).toEqual(['sub-1']);
    expect(duplicate).toBe(first);
    expect(second.consumedBySubAgents).toEqual(['sub-1', 'sub-2']);
    expect(active.consumedBySubAgents).toEqual([]);
  });

  it('when activity is queried, should require active status and a future expiry', () => {
    // given: an active lease expiring at epoch 2000
    // when: activity is checked at explicit and default clocks plus terminal statuses
    // then: only an active lease strictly before its expiresAt is active
    const active = finalizeContainerLease(draft({ expiresAt: 2_000 }));
    const beforeExpiry = isContainerLeaseActive(active, 1_999);
    const atExpiry = isContainerLeaseActive(active, 2_000);
    const afterExpiry = isContainerLeaseActive(active, 2_001);
    const released = isContainerLeaseActive(markContainerReleased(active), 1_000);
    const expiredStatus = isContainerLeaseActive(markContainerExpired(active), 1_000);
    const gcStatus = isContainerLeaseActive(markContainerGc(active), 1_000);
    const futureDefault = isContainerLeaseActive(
      finalizeContainerLease(draft({ expiresAt: Date.now() + 60_000 }))
    );
    const pastDefault = isContainerLeaseActive(
      finalizeContainerLease(draft({ expiresAt: Date.now() - 60_000 }))
    );

    expect(beforeExpiry).toBe(true);
    expect(atExpiry).toBe(false);
    expect(afterExpiry).toBe(false);
    expect(released).toBe(false);
    expect(expiredStatus).toBe(false);
    expect(gcStatus).toBe(false);
    expect(futureDefault).toBe(true);
    expect(pastDefault).toBe(false);
  });
});

describe('(render) identifiers, paths and serialization', () => {
  it('when a new lease id is generated, should be 16 hex characters and distinct per call', () => {
    // given: nothing but the id generator
    // when: two ids are generated
    // then: both are 16 lowercase hex chars and differ from each other
    const first = generateContainerLeaseId();
    const second = generateContainerLeaseId();

    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(second).toMatch(/^[0-9a-f]{16}$/);
    expect(first).not.toBe(second);
  });

  it('when lease store paths are built from mixed separators, should normalize to posix segments', () => {
    // given: a runtime dir with Windows separators
    // when: the store dir and a lease file path are built
    // then: both paths use forward slashes with the container-leases segment
    const dir = containerLeaseStoreDir('C:\\runtime\\session');

    expect(dir).toBe('C:/runtime/session/container-leases');
    expect(containerLeaseFilePath('C:\\runtime\\session', 'abc123')).toBe(
      'C:/runtime/session/container-leases/abc123.json'
    );
  });

  it('when a lease is serialized and deserialized, should round-trip every field as pretty JSON', () => {
    // given: a finalized lease with one consumer
    // when: it is serialized and parsed back
    // then: the text is indented JSON ending in a newline and the result equals the lease
    const lease = recordContainerConsumption(finalizeContainerLease(draft()), 'sub-9');
    const raw = serializeContainerLease(lease);
    const parsed = deserializeContainerLease(raw);

    expect(raw.endsWith('\n')).toBe(true);
    expect(raw).toContain('\n  "leaseId": "lease-1"');
    expect(parsed).toEqual(lease);
  });
});

describe('(a11y) deserialization refusals', () => {
  it('when the raw text is not a JSON object, should reject with the object error', () => {
    // given: JSON primitives, an array and malformed JSON instead of a lease object
    // when: each is deserialized
    // then: primitives throw the object error, the array reports leaseId and bad JSON throws SyntaxError
    for (const raw of ['null', '"text"', '42', 'true']) {
      expect(() => deserializeContainerLease(raw)).toThrow(
        'container lease file must contain a JSON object'
      );
    }
    expect(() => deserializeContainerLease('[]')).toThrow('leaseId missing');
    expect(() => deserializeContainerLease('{not json')).toThrow(SyntaxError);
  });

  it('when any required field is missing or has the wrong type, should name that field', () => {
    // given: a valid serialized lease with each required field individually removed
    // when: each field is dropped and the payload is deserialized
    // then: the error names the missing field
    const valid = finalizeContainerLease(draft()) as unknown as Record<string, unknown>;
    const requiredFields = [
      'leaseId',
      'rid',
      'role',
      'path',
      'image',
      'containerId',
      'createdAt',
      'expiresAt',
      'purpose',
      'status',
      'consumedBySubAgents'
    ];

    for (const field of requiredFields) {
      const copy: Record<string, unknown> = { ...valid };
      delete copy[field];
      expect(() => deserializeContainerLease(JSON.stringify(copy))).toThrow(`${field} missing`);
    }

    expect(() =>
      deserializeContainerLease(JSON.stringify({ ...valid, consumedBySubAgents: 'sub-1' }))
    ).toThrow('consumedBySubAgents missing');
    expect(() =>
      deserializeContainerLease(JSON.stringify({ ...valid, createdAt: '1000' }))
    ).toThrow('createdAt missing');
  });
});
