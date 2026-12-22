// tests/unit/services/capability-guard-runner/j12-contract-probes.test.ts
//
// Branch coverage for J12 probe failures that the healthy lease lifecycle never
// reaches: missing/empty persisted store listings, degraded TTL lookup, release
// and renewal transitions, duplicate consumption and a broken round-trip.
//
// Dimensions covered: behavior, render, a11y.
// Omitted: integration (the lease runtime package boundary is selectively
// degraded; the real path is asserted in j12-contract.test.ts).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  LeaseListResult,
  WorktreeLease,
  WorktreeLeaseDraft
} from 'peaks-loop-workspace-runtime';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { writeBaselineFile } from '../../../../src/services/capability-baseline/store.js';
import type {
  CapabilityBaselineFile,
  CapabilityBaselineRow
} from '../../../../src/services/capability-baseline/types.js';
import type {
  GuardContract,
  GuardContext
} from '../../../../src/services/capability-guard-runner/types.js';

const overrides = vi.hoisted(() => ({
  listLeasesSync: null as null | ((storeDir: string) => LeaseListResult),
  ttlForRole: null as null | ((role: string) => number),
  markReleased: null as null | ((lease: WorktreeLease) => WorktreeLease),
  recordConsumption: null as null | ((lease: WorktreeLease, id: string) => WorktreeLease),
  renewLease: null as null | ((lease: WorktreeLease, expiresAt: number) => WorktreeLease),
  deserializeLease: null as null | ((raw: string) => WorktreeLease),
  finalizeLease: null as null | ((draft: WorktreeLeaseDraft) => WorktreeLease)
}));

const fsHooks = vi.hoisted(() => ({
  existsSync: null as null | ((path: string, real: (p: string) => boolean) => boolean),
  readdirSync: null as
    null | ((path: string, real: (p: string) => ReadonlyArray<string>) => ReadonlyArray<string>),
  readFileSync: null as
    | null
    | ((
        path: string,
        encoding: BufferEncoding,
        real: (p: string, e: BufferEncoding) => string
      ) => string)
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    existsSync: ((path: string) =>
      fsHooks.existsSync
        ? fsHooks.existsSync(path, actual.existsSync)
        : actual.existsSync(path)) as typeof actual.existsSync,
    readdirSync: ((path: string) =>
      fsHooks.readdirSync
        ? fsHooks.readdirSync(path, (p) => actual.readdirSync(p) as string[])
        : (actual.readdirSync(path) as string[])) as typeof actual.readdirSync,
    readFileSync: ((path: string, encoding: BufferEncoding) =>
      fsHooks.readFileSync
        ? fsHooks.readFileSync(path, encoding, (p, e) => actual.readFileSync(p, e) as string)
        : (actual.readFileSync(path, encoding) as string)) as typeof actual.readFileSync
  };
});

vi.mock('peaks-loop-workspace-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('peaks-loop-workspace-runtime')>();
  return {
    ...actual,
    listLeasesSync: (storeDir: string, fs: Parameters<typeof actual.listLeasesSync>[1]) =>
      overrides.listLeasesSync
        ? overrides.listLeasesSync(storeDir)
        : actual.listLeasesSync(storeDir, fs),
    ttlForRole: (role: string) =>
      overrides.ttlForRole ? overrides.ttlForRole(role) : actual.ttlForRole(role),
    markReleased: (lease: WorktreeLease) =>
      overrides.markReleased ? overrides.markReleased(lease) : actual.markReleased(lease),
    recordConsumption: (lease: WorktreeLease, id: string) =>
      overrides.recordConsumption
        ? overrides.recordConsumption(lease, id)
        : actual.recordConsumption(lease, id),
    renewLease: (lease: WorktreeLease, expiresAt: number) =>
      overrides.renewLease
        ? overrides.renewLease(lease, expiresAt)
        : actual.renewLease(lease, expiresAt),
    deserializeLease: (raw: string) =>
      overrides.deserializeLease ? overrides.deserializeLease(raw) : actual.deserializeLease(raw),
    finalizeLease: (draft: WorktreeLeaseDraft) =>
      overrides.finalizeLease ? overrides.finalizeLease(draft) : actual.finalizeLease(draft)
  };
});

import { runJ12Contract } from '../../../../src/services/capability-guard-runner/contracts/J12.js';

declareDimensions(
  'tests/unit/services/capability-guard-runner/j12-contract-probes.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason:
        'lease runtime functions are selectively overridden; real paths live in j12-contract.test.ts'
    }
  ]
);

const SOURCE_FILE = 'src/services/dispatch/dispatch-record-lease.ts';
const FALLBACK_ARTIFACT = 'packages/peaks-loop-workspace-runtime/src/lease/store.ts';
const INVARIANT =
  'the lease lifecycle is complete: release is idempotent and gc never touches an in-flight lease';

const roots: string[] = [];

beforeEach(() => {
  overrides.listLeasesSync = null;
  overrides.ttlForRole = null;
  overrides.markReleased = null;
  overrides.recordConsumption = null;
  overrides.renewLease = null;
  overrides.deserializeLease = null;
  overrides.finalizeLease = null;
  fsHooks.existsSync = null;
  fsHooks.readdirSync = null;
  fsHooks.readFileSync = null;
});

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // Windows open-handle race; the temp dir is reapable either way.
    }
  }
});

function writeFile(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function makeProject(sourceFiles: ReadonlyArray<string> = [SOURCE_FILE]): GuardContext {
  const root = mkdtempSync(join(tmpdir(), 'peaks-j12-probe-'));
  roots.push(root);
  for (const rel of sourceFiles) writeFile(root, rel, 'export {};\n');
  const row: CapabilityBaselineRow = {
    journeyId: 'J12',
    intent: 'worktree lease release lifecycle and gc guard hold',
    observable: { inputs: [], outputs: [], errors: [] },
    invariants: [],
    forbiddenChanges: [],
    sourceFiles
  };
  const file: CapabilityBaselineFile = {
    schemaVersion: '2026-08-03',
    version: 'test',
    signedBy: 'SquabbyZ',
    signedAt: '2026-12-22T00:00:00.000Z',
    rows: [row]
  };
  writeBaselineFile({ projectRoot: root, file });
  const contract: GuardContract = {
    journeyId: 'J12',
    kind: 'concurrency-lease',
    source: { baselineRow: 'J12', invariant: INVARIANT },
    execute: runJ12Contract,
    evidence: {
      kind: 'concurrency-lease',
      artifact: 'tests/integration/capability-guard/J12.test.ts'
    }
  };
  return {
    projectRoot: root,
    sessionId: '2026-12-22-j12-probe',
    contract,
    baselineInvariant: INVARIANT
  };
}

describe('behavior — degraded lease store and TTL probes', () => {
  it('when the missing-store listing sees a seeded lease file, should read it and fail the absent-store probe', async () => {
    // given: node:fs reports the store dir exists once and serves one seed lease on the first listing
    // when: the J12 contract runs
    // then: the absent-store probe fails while the persisted listing passes and the readFile seam runs
    let storeDir = '';
    let seeded = false;
    fsHooks.existsSync = (path, real) => {
      if (path.endsWith('worktree-leases') && !seeded) {
        storeDir = path;
        return true;
      }
      return real(path);
    };
    fsHooks.readdirSync = (path, real) => {
      if (!seeded && path === storeDir) {
        seeded = true;
        return ['seed.json'];
      }
      return real(path);
    };
    fsHooks.readFileSync = (path, encoding, real) => {
      if (path.endsWith('/seed.json')) {
        return JSON.stringify({
          leaseId: 'seedseedseedseed',
          rid: 'rid-seed',
          role: 'rd',
          path: '/tmp/wt',
          branch: 'peaks/seed',
          createdAt: 1,
          expiresAt: 2,
          purpose: 'seed',
          status: 'active',
          consumedBySubAgents: []
        });
      }
      return real(path, encoding);
    };

    const result = await runJ12Contract(makeProject());

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe('an absent lease store is reported, not invented');
  });

  it('when the persisted lookup reports a missing store, should fail the listing probe with its kind and fall back for the artifact', async () => {
    // given: listLeasesSync reports store-missing for both store probes
    // when: the J12 contract runs with an empty sourceFiles baseline row
    // then: only the persisted-lease probe fails and the fallback artifact is returned
    overrides.listLeasesSync = (storeDir) => ({ kind: 'store-missing', storeDir });

    const result = await runJ12Contract(makeProject([]));

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
    expect(result.diff?.after).toBe('a persisted lease is listed back (store-missing)');
    expect(result.diff?.before).toBe(INVARIANT);
  });

  it('when the persisted lookup returns an empty ok list, should report zero leases listed', async () => {
    // given: the first list call reports store-missing and the second reports ok with no leases
    // when: the J12 contract runs
    // then: the absent-store probe passes while the listing probe names zero leases
    let calls = 0;
    overrides.listLeasesSync = (storeDir) => {
      calls += 1;
      return calls === 1
        ? { kind: 'store-missing', storeDir }
        : { kind: 'ok', leases: [], errors: [] };
    };

    const result = await runJ12Contract(makeProject());

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe('a persisted lease is listed back (0)');
  });

  it('when the first lookup reports ok instead of missing, should fail the absent-store probe', async () => {
    // given: listLeasesSync reports an ok empty store first and store-missing second
    // when: the J12 contract runs
    // then: the absent-store probe fails and the listing probe also fails
    let calls = 0;
    overrides.listLeasesSync = (storeDir) => {
      calls += 1;
      return calls === 1
        ? { kind: 'ok', leases: [], errors: [] }
        : { kind: 'store-missing', storeDir };
    };

    const result = await runJ12Contract(makeProject());

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain('an absent lease store is reported, not invented');
  });

  it('when the role TTL lookup yields zero or a mismatched fallback, should fail the role fallback probe', async () => {
    // given: ttlForRole returns 0, then returns mismatched rd and unknown-role values
    // when: the J12 contract runs twice
    // then: the role-fallback probe fails with the same message on both sides of the conjunction
    overrides.ttlForRole = () => 0;
    const zero = await runJ12Contract(makeProject());
    expect(zero.status).toBe('fail');
    expect(zero.diff?.after).toBe('unknown roles fall back to the rd TTL');

    overrides.ttlForRole = (role) => (role === 'rd' ? 100 : 50);
    const mismatch = await runJ12Contract(makeProject());
    expect(mismatch.status).toBe('fail');
    expect(mismatch.diff?.after).toBe('unknown roles fall back to the rd TTL');
  });
});

describe('behavior — degraded lease lifecycle transitions', () => {
  it('when a release leaves the lease active and a duplicate release changes it, should fail both release probes', async () => {
    // given: markReleased returns the lease unchanged first and a changed released lease second
    // when: the J12 contract runs
    // then: both the release-status and duplicate-release probes fail
    let calls = 0;
    overrides.markReleased = (lease) => {
      calls += 1;
      return calls === 1
        ? { ...lease, status: 'active' }
        : { ...lease, status: 'released', purpose: 'changed' };
    };

    const result = await runJ12Contract(makeProject());

    expect(result.status).toBe('fail');
    const after = result.diff?.after ?? '';
    expect(after).toContain('release moves the lease to released');
    expect(after).toContain('a duplicate release is a no-op');
  });

  it('when a fresh lease already carries a consumer, should fail the fresh-lease and duplicate-consumption probes', async () => {
    // given: finalizeLease returns an active lease that already lists one consumer
    // when: the J12 contract runs
    // then: the fresh-lease probe and the consumed-count half of the duplicate probe fail
    overrides.finalizeLease = (draft) => ({
      ...draft,
      status: 'active',
      consumedBySubAgents: ['pre-existing']
    });

    const result = await runJ12Contract(makeProject());

    expect(result.status).toBe('fail');
    const after = result.diff?.after ?? '';
    expect(after).toContain('a fresh lease is active with no consumers');
    expect(after).toContain('a duplicate consumption is not appended twice');
  });

  it('when recordConsumption appends duplicate ids, should fail the duplicate-consumption equality branch', async () => {
    // given: recordConsumption always appends its id, even when already present
    // when: the J12 contract runs
    // then: the second consumption differs from the first and the probe fails
    overrides.recordConsumption = (lease, id) => ({
      ...lease,
      consumedBySubAgents: [...lease.consumedBySubAgents, id]
    });

    const result = await runJ12Contract(makeProject());

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe('a duplicate consumption is not appended twice');
  });

  it('when renewal returns a non-active lease or the wrong expiry, should fail the renew probe', async () => {
    // given: renewLease returns status released, then status active with a shifted expiry
    // when: the J12 contract runs twice
    // then: the renew probe fails on both sides of its conjunction
    overrides.renewLease = (lease, expiresAt) => ({ ...lease, status: 'released', expiresAt });
    const released = await runJ12Contract(makeProject());
    expect(released.status).toBe('fail');
    expect(released.diff?.after).toBe('renew extends expiry and returns the lease to active');

    overrides.renewLease = (lease, expiresAt) => ({
      ...lease,
      status: 'active',
      expiresAt: expiresAt + 1
    });
    const shifted = await runJ12Contract(makeProject());
    expect(shifted.status).toBe('fail');
    expect(shifted.diff?.after).toBe('renew extends expiry and returns the lease to active');
  });

  it('when finalizeLease returns a released lease, should fail the fresh-lease and gc probes', async () => {
    // given: finalizeLease returns status released for every draft
    // when: the J12 contract runs
    // then: the fresh-lease probe, the in-flight probe and the non-gc-eligible probe fail
    overrides.finalizeLease = (draft) => ({
      ...draft,
      status: 'released',
      consumedBySubAgents: []
    });

    const result = await runJ12Contract(makeProject());

    expect(result.status).toBe('fail');
    const after = result.diff?.after ?? '';
    expect(after).toContain('a fresh lease is active with no consumers');
    expect(after).toContain('an unexpired active lease is in flight');
    expect(after).toContain('gc is NOT eligible for an in-flight lease');
  });

  it('when deserialize alters the lease, should fail only the round-trip probe', async () => {
    // given: deserializeLease returns a tampered lease id
    // when: the J12 contract runs
    // then: only the serialize/deserialize round-trip probe fails
    overrides.deserializeLease = (raw) => ({
      ...(JSON.parse(raw) as WorktreeLease),
      leaseId: 'tampered00000000'
    });

    const result = await runJ12Contract(makeProject());

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe('serialize/deserialize round-trips the lease');
  });
});
