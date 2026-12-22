// tests/unit/services/context/spillover-store.test.ts
//
// Direct coverage for the spillover store: safe path segments, spill ids,
// write/read/hydrate round-trips, expiry projection, state filtering and
// pruning. Every record lives in a temp project's runtime tree.

import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  assertNotSymlink,
  createSpillId,
  hydrate,
  listSpills,
  pruneExpiredSpills,
  spill,
  spillDir,
  spillPath
} from '../../../../src/services/context/spillover-store.js';
import {
  SPILL_TTL_MS,
  type SpillRecord
} from '../../../../src/services/context/spillover-types.js';

declareDimensions('tests/unit/services/context/spillover-store.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-spillover-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function oldIso(offsetMs: number): string {
  return new Date(Date.now() - offsetMs).toISOString();
}

function writeRawRecord(root: string, record: SpillRecord): string {
  const dir = spillDir(root, record.sessionId);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${record.spillId}.json`);
  writeFileSync(path, JSON.stringify(record), 'utf8');
  return path;
}

function record(id: string, createdAt: string, state: SpillRecord['state']): SpillRecord {
  return {
    spillId: id,
    sessionId: 'sess-1',
    projectRoot: 'root',
    createdAt,
    state,
    payload: { value: id }
  };
}

describe('behavior — ids, safe segments and spill writing', () => {
  it('when a spill id is created, should embed the date, base36 time and a short uuid', () => {
    // given: a fixed instant
    // when: createSpillId runs
    // then: the id carries the date and matches the documented shape
    const now = new Date('2026-12-22T03:04:05.000Z');
    const id = createSpillId(now);
    expect(id).toMatch(/^spill-2026-12-22-[a-z0-9]+-[0-9a-f]{8}$/);
    expect(id).toContain(now.getTime().toString(36));
    expect(createSpillId()).toMatch(/^spill-\d{4}-\d{2}-\d{2}-/);
  });

  it('when unsafe or empty path segments are supplied, should refuse them', () => {
    // given: traversal, dot and slash segments for session and spill ids
    // when: spillDir or spillPath runs
    // then: each refuses with a safe-segment message
    const root = tempProject();
    for (const bad of ['.', '..', 'a/b', '']) {
      expect(() => spillDir(root, bad)).toThrow('sessionId must be a safe path segment');
      expect(() => spillPath(root, 'sess-1', bad)).toThrow('spillId must be a safe path segment');
    }
    expect(() => spillDir(root, 'sess-1')).not.toThrow();
    expect(spillPath(root, 'sess-1', 'spill-a')).toBe(
      join(spillDir(root, 'sess-1'), 'spill-a.json')
    );
  });

  it('when a payload is spilled, should write a pending record with and without batch id', () => {
    // given: a temp project and two spill options, one with a batch id
    // when: spill runs
    // then: the record is pending and persisted, and batchId only appears when supplied
    const root = tempProject();
    const plain = spill({ projectRoot: root, sessionId: 'sess-1' }, { answer: 42 });
    expect(plain.state).toBe('pending');
    expect(plain.batchId).toBeUndefined();
    expect(JSON.parse(readFileSync(spillPath(root, 'sess-1', plain.spillId), 'utf8'))).toEqual(
      plain
    );
    const batched = spill(
      { projectRoot: root, sessionId: 'sess-1', batchId: 'batch-9' },
      { answer: 43 }
    );
    expect(batched.batchId).toBe('batch-9');
  });

  it('when assertNotSymlink receives a missing path or a regular file, should accept both', () => {
    // given: a missing path and a regular file
    // when: assertNotSymlink runs
    // then: neither throws
    const root = tempProject();
    expect(() => assertNotSymlink(join(root, 'missing'))).not.toThrow();
    const file = join(root, 'regular.txt');
    writeFileSync(file, 'ok', 'utf8');
    expect(() => assertNotSymlink(file)).not.toThrow();
    expect(lstatSync(file).isSymbolicLink()).toBe(false);
  });
});

describe('integration — hydrate, list and prune across the spill directory', () => {
  it('when a pending spill is hydrated, should mark it hydrated and persist the record', () => {
    // given: a spilled record
    // when: hydrate runs twice
    // then: the first call sets state and hydratedAt, and both return a hydrated record
    const root = tempProject();
    const created = spill({ projectRoot: root, sessionId: 'sess-1' }, { v: 1 });
    const hydrated = hydrate(root, 'sess-1', created.spillId);
    expect(hydrated?.state).toBe('hydrated');
    expect(typeof hydrated?.hydratedAt).toBe('string');
    const stored = JSON.parse(
      readFileSync(spillPath(root, 'sess-1', created.spillId), 'utf8')
    ) as SpillRecord;
    expect(stored.state).toBe('hydrated');
    expect(hydrated ? hydrate(root, 'sess-1', created.spillId)?.state : null).toBe('hydrated');
  });

  it('when the spill is missing, corrupt or unreadable, should return null from hydrate', () => {
    // given: an absent id and a corrupt file under a valid spill path
    // when: hydrate runs
    // then: both return null
    const root = tempProject();
    expect(hydrate(root, 'sess-1', 'spill-missing')).toBeNull();
    mkdirSync(spillDir(root, 'sess-1'), { recursive: true });
    writeFileSync(spillPath(root, 'sess-1', 'spill-bad'), '{bad', 'utf8');
    expect(hydrate(root, 'sess-1', 'spill-bad')).toBeNull();
  });

  it('when listing spills, should ignore non-json and corrupt files, project expiry and filter by state', () => {
    // given: fresh and expired pending records, an expired hydrated record and noise files
    // when: listing all and listing only expired records
    // then: corrupt/non-json are skipped, old pending becomes expired and the filter works
    const root = tempProject();
    const freshPending = record('spill-fresh', oldIso(1000), 'pending');
    const expiredPending = record('spill-old', oldIso(SPILL_TTL_MS + 120_000), 'pending');
    const expiredHydrated = record('spill-old-hydrated', oldIso(SPILL_TTL_MS + 60_000), 'hydrated');
    writeRawRecord(root, freshPending);
    writeRawRecord(root, expiredPending);
    writeRawRecord(root, expiredHydrated);
    const dir = spillDir(root, 'sess-1');
    writeFileSync(join(dir, 'notes.txt'), 'ignore me', 'utf8');
    writeFileSync(join(dir, 'spill-corrupt.json'), '{bad', 'utf8');

    const all = listSpills(root, 'sess-1');
    const expired = listSpills(root, 'sess-1', { state: 'expired' });

    expect(all.map((item) => item.spillId)).toEqual([
      'spill-old',
      'spill-old-hydrated',
      'spill-fresh'
    ]);
    expect(all.find((item) => item.spillId === 'spill-old')?.state).toBe('expired');
    expect(all.find((item) => item.spillId === 'spill-old-hydrated')?.state).toBe('hydrated');
    expect(expired.map((item) => item.spillId)).toEqual(['spill-old']);
  });

  it('when no spill directory exists, should list and prune nothing', () => {
    // given: a project with no spills
    // when: listSpills and pruneExpiredSpills run
    // then: both return empty arrays
    const root = tempProject();
    expect(listSpills(root, 'sess-1')).toEqual([]);
    expect(pruneExpiredSpills(root, 'sess-1')).toEqual([]);
  });

  it('when pruning expired spills, should delete only old valid records and keep fresh or corrupt ones', () => {
    // given: fresh and expired records plus a corrupt file
    // when: pruneExpiredSpills runs
    // then: old records are removed and returned while fresh/corrupt files remain
    const root = tempProject();
    const freshPath = writeRawRecord(root, record('spill-fresh', oldIso(1000), 'pending'));
    const oldPath = writeRawRecord(
      root,
      record('spill-old', oldIso(SPILL_TTL_MS + 60_000), 'pending')
    );
    const oldHydratedPath = writeRawRecord(
      root,
      record('spill-old-hydrated', oldIso(SPILL_TTL_MS + 60_000), 'hydrated')
    );
    const dir = spillDir(root, 'sess-1');
    writeFileSync(join(dir, 'notes.txt'), 'keep', 'utf8');
    const corruptPath = join(dir, 'spill-corrupt.json');
    writeFileSync(corruptPath, '{bad', 'utf8');

    const removed = pruneExpiredSpills(root, 'sess-1');
    expect([...removed].sort()).toEqual([oldHydratedPath, oldPath].sort());
    expect(existsSync(freshPath)).toBe(true);
    expect(existsSync(corruptPath)).toBe(true);
    expect(existsSync(oldPath)).toBe(false);
    expect(existsSync(oldHydratedPath)).toBe(false);
  });
});

describe('render — record shape stays stable', () => {
  it('when a spill record is returned, should keep the documented fields', () => {
    // given: a spill call
    // when: the record is written and re-read
    // then: every documented field has the expected type
    const root = tempProject();
    const created = spill({ projectRoot: root, sessionId: 'sess-2' }, { nested: { ok: true } });
    expect(Object.keys(created).sort()).toEqual(
      ['createdAt', 'payload', 'projectRoot', 'sessionId', 'spillId', 'state'].sort()
    );
    expect(created.projectRoot).toBe(root);
    expect(created.sessionId).toBe('sess-2');
    expect(created.payload).toEqual({ nested: { ok: true } });
  });
});

describe('a11y — validation errors name the offending segment kind', () => {
  it('when a segment is unsafe, should say whether sessionId or spillId was rejected', () => {
    // given: unsafe segments for both kinds
    // when: paths are built
    // then: the message names the kind a caller can trace
    const root = tempProject();
    expect(() => spillDir(root, '../sess')).toThrow('sessionId must be a safe path segment');
    expect(() => spillPath(root, 'sess-1', '../spill')).toThrow(
      'spillId must be a safe path segment'
    );
  });
});
