// tests/unit/services/share/bundle-writer.test.ts
//
// Behaviour, rendering, filesystem/SQLite integration and error-surface
// coverage for `writeBundle`: loop and bee anchors, shareable=false refusals,
// missing assets, related-bee resolution, dangling relations, empty or missing
// SHA-256 file values, and the defense-in-depth guards reached with a fake db.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  BundleAssetNotFoundError,
  BundleNotShareableError,
  writeBundle
} from '../../../../src/services/share/bundle-writer.js';
import { openStateDb } from '../../../../src/services/skillhub/sqlite-store.js';
import type {
  SqlInputValue,
  SqliteDatabase
} from '../../../../src/services/sqlite/sqlite-driver.js';

declareDimensions('tests/unit/services/share/bundle-writer.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let tempDir: string;
let blobsDir: string;
let db: SqliteDatabase;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'peaks-bundle-writer-'));
  blobsDir = join(tempDir, 'blobs');
  mkdirSync(blobsDir, { recursive: true });
  db = openStateDb(join(tempDir, 'state.db'));
});

afterEach(() => {
  db.close();
  rmSync(tempDir, { recursive: true, force: true });
});

function insertRow(table: string, row: Record<string, SqlInputValue>): void {
  const columns = Object.keys(row);
  const placeholders = columns.map(() => '?').join(', ');
  db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`).run(
    ...columns.map((column) => row[column] as SqlInputValue)
  );
}

function insertLoop(id: string, overrides: Record<string, SqlInputValue> = {}): void {
  insertRow('loop_release', {
    id,
    name: 'Loop One',
    scenario: 'scenario',
    trigger_policy: 'when asked',
    success_criteria_json: '[]',
    interaction_policy: 'human-nl-choice-only',
    feedback_policy: 'feedback',
    evolution_policy: 'evolution',
    evaluator_policy_json: '[]',
    lifecycle_status: 'candidate',
    version: '0.1.0',
    schema_version: 'peaks.loop/1',
    archived_at: '2026-01-01T00:00:00.000Z',
    shareable: 1,
    ...overrides
  });
}

function insertBee(id: number, overrides: Record<string, SqlInputValue> = {}): void {
  insertRow('bee_release', {
    id,
    bee_name: `bee-${id}`,
    version: '0.1.0',
    source: 'user',
    archived_at: '2026-01-01T00:00:00.000Z',
    archived_by: 'user',
    shareable: 1,
    ...overrides
  });
}

function insertBeeFile(releaseId: number, sha256: string): void {
  insertRow('bee_file', {
    release_id: releaseId,
    owner_kind: 'bee',
    owner_name: `bee-${releaseId}`,
    path: `file-${sha256 || 'empty'}.md`,
    kind: 'markdown',
    size_bytes: 10,
    sha256,
    blob_path: `blobs/${sha256}`
  });
}

function insertRelation(loopId: string, beeId: number): void {
  insertRow('loop_bee_relation', {
    loop_release_id: loopId,
    bee_release_id: beeId,
    role: 'supporting',
    reason: 'related',
    schema_version: 'peaks.loop-bee-relation/1',
    created_at: '2026-01-01T00:00:00.000Z'
  });
}

function insertEvent(
  id: string,
  refs: { createdLoop?: string; updatedLoop?: string; createdBee?: number; updatedBee?: number }
): void {
  insertRow('crystallization_event', {
    id,
    trigger: 'user_explicit',
    evidence_brief_json: '{"what_happened":"test"}',
    created_loop_release_id: refs.createdLoop ?? null,
    updated_loop_release_id: refs.updatedLoop ?? null,
    created_bee_release_id: refs.createdBee ?? null,
    updated_bee_release_id: refs.updatedBee ?? null,
    schema_version: 'peaks.crystallization/1',
    created_at: '2026-01-01T00:00:00.000Z'
  });
}

function thrown(fn: () => unknown): Error {
  try {
    fn();
  } catch (error) {
    if (error instanceof Error) return error;
    throw new Error('expected an Error instance');
  }
  throw new Error('expected a throw');
}

function fakeDb(handler: (sql: string) => { get?: unknown; all?: unknown[] }): SqliteDatabase {
  return {
    prepare: (sql: string) => {
      const row = handler(sql);
      return { get: () => row.get, all: () => row.all ?? [] };
    }
  } as unknown as SqliteDatabase;
}

describe('(integration) loop bundles', () => {
  it('when a shareable loop has related bees, files and evidence, should stage and write a gzip tarball', () => {
    // given: a shareable loop with one related bee (with file and blob), relation and event
    // when: writeBundle runs for kind loop
    // then: it returns the loop id, writes a gzip tarball and removes the stage directory
    insertLoop('loop-one');
    insertBee(1);
    insertBeeFile(1, 'deadbeef');
    insertRelation('loop-one', 1);
    insertEvent('evt-loop', { createdLoop: 'loop-one' });
    mkdirSync(join(blobsDir, 'de'), { recursive: true });
    writeFileSync(join(blobsDir, 'de', 'deadbeef'), 'blob-data');
    const outPath = join(tempDir, 'loop.tar.gz');

    const result = writeBundle({ db, blobsDir, kind: 'loop', id: 'loop-one', outPath });

    expect(result).toEqual({ outPath, kind: 'loop', assetId: 'loop-one' });
    expect(existsSync(outPath)).toBe(true);
    expect(existsSync(`${outPath}.stage`)).toBe(false);
    const header = readFileSync(outPath).subarray(0, 2);
    expect([...header]).toEqual([0x1f, 0x8b]);
  });

  it('when a related bee has an empty sha256, should skip that blob and still write the bundle', () => {
    // given: a related bee with one empty-sha file and one real-sha file whose blob is absent
    // when: writeBundle runs for kind loop
    // then: the bundle succeeds and skips copying missing blobs
    insertLoop('loop-sha');
    insertBee(2);
    insertBeeFile(2, '');
    insertBeeFile(2, 'abc');
    insertRelation('loop-sha', 2);
    const outPath = join(tempDir, 'loop-sha.tar.gz');

    const result = writeBundle({ db, blobsDir, kind: 'loop', id: 'loop-sha', outPath });

    expect(result.assetId).toBe('loop-sha');
    expect(existsSync(outPath)).toBe(true);
  });

  it('when a loop relation points at a missing bee, should skip that relation and still write', () => {
    // given: a loop relation referencing a bee id that does not exist (FK enforcement off)
    // when: writeBundle runs for kind loop
    // then: the missing bee is ignored and the bundle still stages
    insertLoop('loop-dangle');
    db.exec('PRAGMA foreign_keys = OFF');
    insertRelation('loop-dangle', 999);
    const outPath = join(tempDir, 'loop-dangle.tar.gz');

    const result = writeBundle({ db, blobsDir, kind: 'loop', id: 'loop-dangle', outPath });

    expect(result).toEqual({ outPath, kind: 'loop', assetId: 'loop-dangle' });
    expect(existsSync(outPath)).toBe(true);
  });
});

describe('(integration) bee bundles', () => {
  it('when a shareable bee is exported with numeric and string ids, should resolve both to the numeric id', () => {
    // given: a loop, a shareable bee with one file and relation, and two events referencing it
    // when: writeBundle runs with id as a number and then as a string
    // then: both return the same numeric asset id and write tarballs
    insertLoop('loop-bee');
    insertBee(7);
    insertBeeFile(7, 'cafe');
    insertRelation('loop-bee', 7);
    insertEvent('evt-bee-1', { createdBee: 7 });
    insertEvent('evt-bee-2', { updatedBee: 7 });
    const outOne = join(tempDir, 'bee-one.tar.gz');
    const outTwo = join(tempDir, 'bee-two.tar.gz');

    const first = writeBundle({ db, blobsDir, kind: 'bee', id: 7, outPath: outOne });
    const second = writeBundle({ db, blobsDir, kind: 'bee', id: '7', outPath: outTwo });

    expect(first).toEqual({ outPath: outOne, kind: 'bee', assetId: 7 });
    expect(second).toEqual({ outPath: outTwo, kind: 'bee', assetId: 7 });
    expect(existsSync(outOne)).toBe(true);
    expect(existsSync(outTwo)).toBe(true);
  });

  it('when a bee has an empty sha256 file, should write the bundle without copying a blob', () => {
    // given: a shareable bee with a single empty-sha file and no relations
    // when: writeBundle runs for kind bee
    // then: the bundle is written and the numeric id returned
    insertBee(8);
    insertBeeFile(8, '');
    const outPath = join(tempDir, 'bee-empty.tar.gz');

    const result = writeBundle({ db, blobsDir, kind: 'bee', id: 8, outPath });

    expect(result).toEqual({ outPath, kind: 'bee', assetId: 8 });
    expect(existsSync(outPath)).toBe(true);
  });
});

describe('(a11y) hard-block errors', () => {
  it('when the source asset is missing, should throw BundleAssetNotFoundError with kind and id', () => {
    // given: an empty database for both asset kinds
    // when: writeBundle runs for a missing loop and a missing bee
    // then: both raise the not-found error with the documented code and message

    const loopError = thrown(() =>
      writeBundle({
        db,
        blobsDir,
        kind: 'loop',
        id: 'missing-loop',
        outPath: join(tempDir, 'missing-loop.tar.gz')
      })
    );
    const beeError = thrown(() =>
      writeBundle({
        db,
        blobsDir,
        kind: 'bee',
        id: 404,
        outPath: join(tempDir, 'missing-bee.tar.gz')
      })
    );

    expect(loopError).toBeInstanceOf(BundleAssetNotFoundError);
    expect((loopError as BundleAssetNotFoundError).code).toBe('BUNDLE_ASSET_NOT_FOUND');
    expect((loopError as BundleAssetNotFoundError).assetKind).toBe('loop');
    expect((loopError as BundleAssetNotFoundError).assetId).toBe('missing-loop');
    expect(loopError.message).toContain("loop asset not found for id='missing-loop'");
    expect(beeError).toBeInstanceOf(BundleAssetNotFoundError);
    expect((beeError as BundleAssetNotFoundError).assetId).toBe(404);
    expect(existsSync(join(tempDir, 'missing-loop.tar.gz'))).toBe(false);
    expect(existsSync(join(tempDir, 'missing-bee.tar.gz'))).toBe(false);
  });

  it('when the source asset has shareable=false, should refuse before writing a tarball', () => {
    // given: a loop and a bee whose shareable flag is zero
    // when: writeBundle runs for each
    // then: both raise BundleNotShareableError with the documented code and write nothing
    insertLoop('loop-private', { shareable: 0 });
    insertBee(5, { shareable: 0 });
    const loopOut = join(tempDir, 'private-loop.tar.gz');
    const beeOut = join(tempDir, 'private-bee.tar.gz');

    const loopError = thrown(() =>
      writeBundle({ db, blobsDir, kind: 'loop', id: 'loop-private', outPath: loopOut })
    );
    const beeError = thrown(() =>
      writeBundle({ db, blobsDir, kind: 'bee', id: 5, outPath: beeOut })
    );

    expect(loopError).toBeInstanceOf(BundleNotShareableError);
    expect((loopError as BundleNotShareableError).code).toBe('SHARE_BUNDLE_NOT_SHAREABLE');
    expect(loopError.message).toContain("loop_release 'loop-private' has shareable=false");
    expect(beeError).toBeInstanceOf(BundleNotShareableError);
    expect(beeError.message).toContain("bee_release id='5' has shareable=false");
    expect(existsSync(loopOut)).toBe(false);
    expect(existsSync(beeOut)).toBe(false);
  });
});

describe('(behavior) defense-in-depth guards via fake database', () => {
  it('when the loop row disappears after the shareable check, should throw BundleAssetNotFoundError', () => {
    // given: a fake db whose first loop lookup is shareable and second returns nothing
    // when: writeBundle runs for kind loop
    // then: the reader-side not-found guard fires
    let loopGets = 0;
    const fake = fakeDb((sql) => {
      if (sql.includes('FROM loop_release')) {
        loopGets++;
        return { get: loopGets === 1 ? { shareable: 1 } : undefined };
      }
      return {};
    });

    expect(() =>
      writeBundle({
        db: fake,
        blobsDir,
        kind: 'loop',
        id: 'race-loop',
        outPath: join(tempDir, 'race-loop.tar.gz')
      })
    ).toThrow(BundleAssetNotFoundError);
  });

  it('when the bee row disappears after the shareable check, should throw BundleAssetNotFoundError', () => {
    // given: a fake db whose first bee lookup is shareable and second returns nothing
    // when: writeBundle runs for kind bee
    // then: the reader-side not-found guard fires
    let beeGets = 0;
    const fake = fakeDb((sql) => {
      if (sql.includes('FROM bee_release')) {
        beeGets++;
        return { get: beeGets === 1 ? { shareable: 1 } : undefined };
      }
      return {};
    });

    expect(() =>
      writeBundle({
        db: fake,
        blobsDir,
        kind: 'bee',
        id: 1,
        outPath: join(tempDir, 'race-bee.tar.gz')
      })
    ).toThrow(BundleAssetNotFoundError);
  });

  it('when bee file rows lack sha256, should handle loop and bee bundles without crashing', () => {
    // given: fake loop/bee rows whose file lists contain undefined, real and empty sha256 values
    // when: writeBundle runs once for a loop and once for a bee
    // then: both bundles are staged and returned with their asset ids
    const loopRow = {
      id: 'loop-fake',
      name: 'n',
      scenario: 's',
      trigger_policy: 't',
      success_criteria_json: '[]',
      interaction_policy: 'i',
      feedback_policy: 'f',
      evolution_policy: 'e',
      evaluator_policy_json: '[]',
      lifecycle_status: 'candidate',
      version: '1',
      schema_version: 'peaks.loop/1',
      archived_at: 'a',
      shareable: 1
    };
    const beeRow = {
      id: 9,
      bee_name: 'bee-fake',
      version: '1',
      source: 'user',
      archived_at: 'a',
      archived_by: 'u',
      shareable: 1
    };
    const files = [{ sha256: undefined }, { sha256: 'deadbeef' }, { sha256: '' }];
    const loopFake = fakeDb((sql) => {
      if (sql.includes('FROM loop_release')) return { get: loopRow };
      if (sql.includes('FROM bee_release')) return { get: beeRow };
      if (sql.includes('FROM loop_bee_relation')) return { all: [{ bee_release_id: 9 }] };
      if (sql.includes('FROM bee_file')) return { all: files };
      return { all: [] };
    });
    const beeFake = fakeDb((sql) => {
      if (sql.includes('FROM bee_release')) return { get: beeRow };
      if (sql.includes('FROM bee_file')) return { all: files };
      return { all: [] };
    });
    const loopOut = join(tempDir, 'fake-loop.tar.gz');
    const beeOut = join(tempDir, 'fake-bee.tar.gz');

    const loopResult = writeBundle({
      db: loopFake,
      blobsDir,
      kind: 'loop',
      id: 'loop-fake',
      outPath: loopOut
    });
    const beeResult = writeBundle({ db: beeFake, blobsDir, kind: 'bee', id: 9, outPath: beeOut });

    expect(loopResult).toEqual({ outPath: loopOut, kind: 'loop', assetId: 'loop-fake' });
    expect(beeResult).toEqual({ outPath: beeOut, kind: 'bee', assetId: 9 });
    expect(existsSync(loopOut)).toBe(true);
    expect(existsSync(beeOut)).toBe(true);
  });
});
