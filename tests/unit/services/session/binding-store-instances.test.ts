// tests/unit/services/session/binding-store-instances.test.ts
//
// Behaviour, rendering and filesystem integration coverage for the instance
// registry operations: heartbeat, dropInstance, dropStale and findSidByCaller,
// including missing bindings, unknown sids, kept-vs-dropped partitions and
// persistence of the rewritten binding.
//
// Dimensions covered: behavior, integration, render.
// Dimensions omitted:
//   - a11y: these helpers return structured binding data or null with no
//     user-facing message, CLI envelope or error text surface.

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  dropInstance,
  dropStale,
  findSidByCaller,
  heartbeat
} from '../../../../src/services/session/binding-store-instances.js';
import {
  getCanonicalPath,
  readBinding,
  writeBinding
} from '../../../../src/services/session/binding-store-io.js';
import type {
  Binding,
  InstanceRecord
} from '../../../../src/services/session/binding-store-schema.js';

declareDimensions(
  'tests/unit/services/session/binding-store-instances.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason:
        'instance registry helpers return structured data or null without user-facing messages'
    }
  ]
);

const OLD_ISO = '2020-01-01T00:00:00.000Z';
const FUTURE_ISO = '2999-01-01T00:00:00.000Z';
const TTL_MS = 60_000;

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-binding-instances-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function instance(callerId: string, lastHeartbeat = OLD_ISO): InstanceRecord {
  return {
    startedAt: OLD_ISO,
    roles: ['rd'],
    callerId,
    lastHeartbeat
  };
}

function seed(instances: Record<string, InstanceRecord>, lastHeartbeat = OLD_ISO): Binding {
  const binding: Binding = {
    ownerHint: 'owner#1',
    pid: 4242,
    lastHeartbeat,
    scope: root,
    instances
  };
  writeBinding(root, binding);
  return binding;
}

describe('(behavior) heartbeat', () => {
  it('when no binding exists, should return null without creating the state file', () => {
    // given: an empty project root with no binding file
    // when: heartbeat touches an instance
    // then: null is returned and no canonical binding file is created
    const result = heartbeat(root, 'sid-a');

    expect(result).toBeNull();
    expect(existsSync(getCanonicalPath(root))).toBe(false);
  });

  it('when the sid is not registered, should return null and leave the binding untouched', () => {
    // given: a binding with one instance under sid-a
    // when: heartbeat targets a missing sid-b
    // then: null is returned and the stored binding is unchanged
    const seeded = seed({ 'sid-a': instance('caller-a') });

    const result = heartbeat(root, 'sid-b');

    expect(result).toBeNull();
    expect(readBinding(root)).toEqual(seeded);
  });

  it('when the sid is registered, should refresh both binding and instance heartbeats and persist', () => {
    // given: a binding with two instances whose heartbeats are old
    // when: heartbeat touches sid-b
    // then: binding and sid-b heartbeats advance while sid-a and other fields stay intact
    const seeded = seed({
      'sid-a': instance('caller-a'),
      'sid-b': instance('caller-b')
    });

    const next = heartbeat(root, 'sid-b');

    expect(next).not.toBeNull();
    if (!next) throw new Error('expected an updated binding');
    expect(next.lastHeartbeat).not.toBe(OLD_ISO);
    expect(Number.isFinite(Date.parse(next.lastHeartbeat))).toBe(true);
    expect(next.instances['sid-b']?.lastHeartbeat).toBe(next.lastHeartbeat);
    expect(next.instances['sid-a']).toEqual(seeded.instances['sid-a']);
    expect(next.ownerHint).toBe('owner#1');
    expect(next.pid).toBe(4242);
    expect(readBinding(root)).toEqual(next);
  });
});

describe('(behavior) dropInstance', () => {
  it('when no binding exists, should return null', () => {
    // given: no binding under the project root
    // when: dropInstance removes any sid
    // then: null is returned
    expect(dropInstance(root, 'sid-a')).toBeNull();
  });

  it('when the sid is absent, should return the existing binding without rewriting it', () => {
    // given: a binding with one instance under sid-a
    // when: dropInstance targets a missing sid-b
    // then: the unchanged binding is returned and the stored heartbeat stays old
    const seeded = seed({ 'sid-a': instance('caller-a') });

    const result = dropInstance(root, 'sid-b');

    expect(result).toEqual(seeded);
    expect(result?.lastHeartbeat).toBe(OLD_ISO);
    expect(readBinding(root)).toEqual(seeded);
  });

  it('when the only instance is dropped, should return null', () => {
    // given: a binding with exactly one instance
    // when: dropInstance removes that sid
    // then: null is returned to signal the caller may delete the binding
    seed({ 'sid-a': instance('caller-a') });

    expect(dropInstance(root, 'sid-a')).toBeNull();
  });

  it('when one of two instances is dropped, should keep the other and persist the new binding', () => {
    // given: a binding with sid-a and sid-b
    // when: dropInstance removes sid-a
    // then: sid-b survives, the heartbeat is refreshed and the rewrite is persisted
    seed({ 'sid-a': instance('caller-a'), 'sid-b': instance('caller-b') });

    const result = dropInstance(root, 'sid-a');

    expect(result).not.toBeNull();
    if (!result) throw new Error('expected a remaining binding');
    expect(Object.keys(result.instances)).toEqual(['sid-b']);
    expect(result.instances['sid-b']?.callerId).toBe('caller-b');
    expect(result.lastHeartbeat).not.toBe(OLD_ISO);
    expect(readBinding(root)).toEqual(result);
  });
});

describe('(behavior) dropStale', () => {
  it('when no binding exists, should return a null binding and no dropped sids', () => {
    // given: no binding under the project root
    // when: dropStale scans with a ttl
    // then: the result has a null binding and an empty dropped list
    expect(dropStale(root, TTL_MS)).toEqual({ binding: null, dropped: [] });
  });

  it('when every instance is fresh, should return the existing binding unchanged', () => {
    // given: a binding with one instance whose heartbeat is in the future
    // when: dropStale scans with a ttl
    // then: nothing is dropped, the same binding is returned and the old heartbeat remains on disk
    const seeded = seed({ 'sid-a': instance('caller-a', FUTURE_ISO) });

    const result = dropStale(root, TTL_MS);

    expect(result.dropped).toEqual([]);
    expect(result.binding).toEqual(seeded);
    expect(readBinding(root)).toEqual(seeded);
  });

  it('when every instance is stale, should return a null binding and list every dropped sid', () => {
    // given: a binding whose instances all have heartbeats older than the ttl
    // when: dropStale scans with a ttl
    // then: both sids are reported dropped and the binding is null
    seed({ 'sid-a': instance('caller-a'), 'sid-b': instance('caller-b') });

    const result = dropStale(root, TTL_MS);

    expect(result.binding).toBeNull();
    expect(result.dropped.sort()).toEqual(['sid-a', 'sid-b']);
  });

  it('when only some instances are stale, should keep fresh records and persist the partition', () => {
    // given: a binding with one stale and one future instance
    // when: dropStale scans with a ttl
    // then: only the stale sid is dropped, the fresh one is persisted with a refreshed heartbeat
    seed({
      'sid-old': instance('caller-old'),
      'sid-fresh': instance('caller-fresh', FUTURE_ISO)
    });

    const result = dropStale(root, TTL_MS);

    expect(result.dropped).toEqual(['sid-old']);
    expect(result.binding).not.toBeNull();
    if (!result.binding) throw new Error('expected a kept binding');
    expect(Object.keys(result.binding.instances)).toEqual(['sid-fresh']);
    expect(result.binding.lastHeartbeat).not.toBe(OLD_ISO);
    expect(readBinding(root)).toEqual(result.binding);
  });
});

describe('(render) findSidByCaller', () => {
  it('when no binding exists, should return null', () => {
    // given: no binding under the project root
    // when: findSidByCaller looks up a caller
    // then: null is returned
    expect(findSidByCaller(root, 'caller-a')).toBeNull();
  });

  it('when a caller matches an instance, should return its sid', () => {
    // given: a binding with two instances keyed by distinct callers
    // when: findSidByCaller looks up the second caller
    // then: the sid owning that caller is returned
    seed({ 'sid-a': instance('caller-a'), 'sid-b': instance('caller-b') });

    expect(findSidByCaller(root, 'caller-b')).toBe('sid-b');
    expect(findSidByCaller(root, 'caller-unknown')).toBeNull();
  });
});
