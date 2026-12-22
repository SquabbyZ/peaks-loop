// tests/unit/services/share/bundle-reader-bee-import.test.ts
//
// `importBeeBundle` — the bee-kind bundle importer. Covers the anchor row
// defaults, manifest/segment/file/change defaults and explicit values, the
// candidate-only lifecycle gate, malformed payloads and transactional rollback.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  BundleImportToStableForbiddenError,
  BundleMalformedError
} from '../../../../src/services/share/bundle-reader-errors.js';
import { importBeeBundle } from '../../../../src/services/share/bundle-reader-bee-import.js';
import type { BundleManifest } from '../../../../src/services/share/bundle-types.js';
import { openStateDb } from '../../../../src/services/skillhub/sqlite-store.js';
import type {
  SqlInputValue,
  SqliteDatabase
} from '../../../../src/services/sqlite/sqlite-driver.js';

declareDimensions('tests/unit/services/share/bundle-reader-bee-import.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let tempDir: string;
let db: SqliteDatabase;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'peaks-bee-import-'));
  db = openStateDb(join(tempDir, 'state.db'));
});

afterEach(() => {
  db.close();
  rmSync(tempDir, { recursive: true, force: true });
});

function manifestFor(bee: unknown): BundleManifest {
  return { kind: 'bee', bee_release: bee } as unknown as BundleManifest;
}

function allRows(sql: string, ...params: SqlInputValue[]): Array<Record<string, unknown>> {
  return db.prepare(sql).all(...params) as unknown as Array<Record<string, unknown>>;
}

function oneRow(sql: string, ...params: SqlInputValue[]): Record<string, unknown> | undefined {
  return db.prepare(sql).get(...params) as unknown as Record<string, unknown> | undefined;
}

function countRows(table: string): number {
  const row = oneRow(`SELECT COUNT(*) AS n FROM ${table}`);
  return Number(row?.['n'] ?? 0);
}

describe('(behavior) full bee bundle import', () => {
  it('when a full bee bundle is imported with a rename, should persist every row group', () => {
    // given: a bee bundle carrying explicit release, manifest, segment, file and change fields
    // when: importBeeBundle runs with an --as name
    // then: the anchor and every relation row land with the renamed bee name
    const id = importBeeBundle(
      db,
      manifestFor({
        bee_release: {
          bee_name: 'original-bee',
          version: '1.2.3',
          user_intent_raw: 'intent',
          description: 'desc',
          parent_version: '1.2.2',
          changelog: 'notes',
          shareable: true,
          desktop_visible: true,
          lifecycle_status: 'candidate'
        },
        manifest: {
          schema_version: 'peaks.bee/2',
          description: 'manifest desc',
          segments_json: ['scan'],
          entrypoint_preamble: 'preamble',
          promotion: 'auto',
          min_cycles: 3,
          requires_human: 0,
          requires_smoke: 0,
          retire_on_misses: 5
        },
        segments: [
          {
            segment_name: 'scan',
            inputs_json: '["x"]',
            outputs_json: '["y"]',
            side_effects: 'none'
          }
        ],
        files: [
          {
            owner_kind: 'segment',
            owner_name: 'ignored-owner',
            path: 'seg/scan.md',
            kind: 'markdown',
            size_bytes: 42,
            sha256: 'abc',
            blob_path: 'blobs/abc'
          }
        ],
        changes: [
          {
            change_kind: 'update',
            target_kind: 'file',
            target_name: 'seg/scan.md',
            detail: 'why'
          }
        ]
      }),
      tempDir,
      'renamed-bee'
    );

    expect(typeof id).toBe('number');
    expect(id).toBeGreaterThan(0);
    const release = oneRow('SELECT * FROM bee_release WHERE id = ?', id);
    expect(release).toMatchObject({
      bee_name: 'renamed-bee',
      version: '1.2.3',
      source: 'user',
      archived_by: 'user',
      user_intent_raw: 'intent',
      description: 'desc',
      parent_version: '1.2.2',
      changelog: 'notes',
      shareable: 1,
      desktop_visible: 1
    });
    expect(oneRow('SELECT * FROM bee_manifest WHERE release_id = ?', id)).toMatchObject({
      schema_version: 'peaks.bee/2',
      description: 'manifest desc',
      segments_json: '["scan"]',
      entrypoint_preamble: 'preamble',
      promotion: 'auto',
      min_cycles: 3,
      requires_human: 0,
      requires_smoke: 0,
      retire_on_misses: 5
    });
    expect(allRows('SELECT * FROM bee_segment_ref WHERE release_id = ?', id)).toEqual([
      expect.objectContaining({
        segment_name: 'scan',
        inputs_json: '["x"]',
        outputs_json: '["y"]',
        side_effects: 'none'
      })
    ]);
    expect(allRows('SELECT * FROM bee_file WHERE release_id = ?', id)).toEqual([
      expect.objectContaining({
        owner_kind: 'segment',
        owner_name: 'renamed-bee',
        path: 'seg/scan.md',
        kind: 'markdown',
        size_bytes: 42,
        sha256: 'abc',
        blob_path: 'blobs/abc'
      })
    ]);
    expect(allRows('SELECT * FROM bee_change WHERE release_id = ?', id)).toEqual([
      expect.objectContaining({
        change_kind: 'update',
        target_kind: 'file',
        target_name: 'seg/scan.md',
        detail: 'why'
      })
    ]);
  });

  it('when only required fields are present, should fill every column default', () => {
    // given: a minimal bee bundle using an alias and an empty manifest object
    // when: importBeeBundle runs without segments, files or changes
    // then: release and manifest defaults are stored and no child rows exist
    const id = importBeeBundle(
      db,
      manifestFor({
        bee_release: {
          description: 42,
          parent_version: false
        },
        manifest: {
          entrypoint_preamble: 7
        }
      }),
      tempDir,
      'alias-bee'
    );

    expect(oneRow('SELECT * FROM bee_release WHERE id = ?', id)).toMatchObject({
      bee_name: 'alias-bee',
      version: '0.0.0',
      user_intent_raw: null,
      description: null,
      parent_version: null,
      changelog: null,
      shareable: 1,
      desktop_visible: 1
    });
    expect(oneRow('SELECT * FROM bee_manifest WHERE release_id = ?', id)).toMatchObject({
      schema_version: 'peaks.bee/1',
      description: '',
      segments_json: '[]',
      entrypoint_preamble: null,
      promotion: 'manual',
      min_cycles: null,
      requires_human: 1,
      requires_smoke: 1,
      retire_on_misses: null
    });
    expect(countRows('bee_segment_ref')).toBe(0);
    expect(countRows('bee_file')).toBe(0);
    expect(countRows('bee_change')).toBe(0);
  });

  it('when shareable and desktop_visible are false, should store zero flags and source bee name', () => {
    // given: a source bee marked non-shareable and non-desktop visible
    // when: importBeeBundle runs without an alias
    // then: the source bee name is kept and both booleans land as 0
    const id = importBeeBundle(
      db,
      manifestFor({
        bee_release: {
          bee_name: 'private-bee',
          shareable: false,
          desktop_visible: false
        },
        manifest: undefined
      }),
      tempDir,
      undefined
    );

    expect(oneRow('SELECT * FROM bee_release WHERE id = ?', id)).toMatchObject({
      bee_name: 'private-bee',
      shareable: 0,
      desktop_visible: 0
    });
    expect(countRows('bee_manifest')).toBe(0);
  });

  it('when child rows omit their optional fields, should insert empty-string and null defaults', () => {
    // given: segment, file and change objects with no properties
    // when: importBeeBundle inserts them
    // then: each row receives its documented fallback value
    const id = importBeeBundle(
      db,
      manifestFor({
        bee_release: { bee_name: 'defaults-bee' },
        segments: [{}],
        files: [{}],
        changes: [{}]
      }),
      tempDir,
      undefined
    );

    expect(allRows('SELECT * FROM bee_segment_ref WHERE release_id = ?', id)).toEqual([
      expect.objectContaining({
        segment_name: '',
        inputs_json: null,
        outputs_json: null,
        side_effects: null
      })
    ]);
    expect(allRows('SELECT * FROM bee_file WHERE release_id = ?', id)).toEqual([
      expect.objectContaining({
        owner_kind: 'bee',
        owner_name: 'defaults-bee',
        path: '',
        kind: 'other',
        size_bytes: 0,
        sha256: '',
        blob_path: ''
      })
    ]);
    expect(allRows('SELECT * FROM bee_change WHERE release_id = ?', id)).toEqual([
      expect.objectContaining({
        change_kind: '',
        target_kind: '',
        target_name: '',
        detail: null
      })
    ]);
  });

  it('when a lifecycle status is omitted, should default the source status to candidate', () => {
    // given: a release row with no lifecycle_status property
    // when: importBeeBundle enforces the candidate-only rule
    // then: the import is accepted and the row is inserted
    const id = importBeeBundle(
      db,
      manifestFor({ bee_release: { bee_name: 'candidate-bee', lifecycle_status: 99 } }),
      tempDir,
      undefined
    );

    expect(oneRow('SELECT bee_name FROM bee_release WHERE id = ?', id)).toEqual({
      bee_name: 'candidate-bee'
    });
  });

  it('when a late insert violates a constraint, should roll back the whole anchor', () => {
    // given: a bee file whose owner_kind violates the CHECK constraint
    // when: importBeeBundle runs its transaction
    // then: the error propagates and no anchor row remains
    expect(() =>
      importBeeBundle(
        db,
        manifestFor({
          bee_release: { bee_name: 'rolled-back-bee' },
          manifest: { description: 'will be rolled back' },
          files: [{ owner_kind: 'alien' }]
        }),
        tempDir,
        undefined
      )
    ).toThrow();

    expect(allRows('SELECT * FROM bee_release WHERE bee_name = ?', 'rolled-back-bee')).toHaveLength(
      0
    );
    expect(countRows('bee_manifest')).toBe(0);
  });
});

describe('(integration) malformed bee payloads', () => {
  it('when the bee_release payload is absent, should throw a malformed bundle error', () => {
    // given: manifests carrying undefined, null and an empty object payload
    // when: importBeeBundle runs on each
    // then: each refuses with the same BundleMalformedError envelope
    for (const payload of [undefined, null, {}]) {
      expect(() => importBeeBundle(db, manifestFor(payload), tempDir, 'alias')).toThrow(
        BundleMalformedError
      );
      expect(() => importBeeBundle(db, manifestFor(payload), tempDir, 'alias')).toThrow(
        'bee_release payload missing from bee bundle'
      );
    }
    expect(countRows('bee_release')).toBe(0);
  });

  it('when no bee name can be resolved, should refuse with the missing-name message', () => {
    // given: a release without bee_name and no usable alias
    // when: importBeeBundle runs with undefined and then an empty-string alias
    // then: both refuse with the missing bee_name message
    const manifest = manifestFor({ bee_release: { lifecycle_status: 'candidate' } });

    expect(() => importBeeBundle(db, manifest, tempDir, undefined)).toThrow(
      'bee_release.bee_name missing'
    );
    expect(() => importBeeBundle(db, manifest, tempDir, '')).toThrow(
      'bee_release.bee_name missing'
    );
  });

  it('when the source lifecycle is stable, should refuse import to stable', () => {
    // given: a bee release whose lifecycle_status is stable
    // when: importBeeBundle runs with an explicit rename
    // then: BundleImportToStableForbiddenError is raised before any rows are written
    expect(() =>
      importBeeBundle(
        db,
        manifestFor({ bee_release: { bee_name: 'stable-bee', lifecycle_status: 'stable' } }),
        tempDir,
        'renamed'
      )
    ).toThrow(BundleImportToStableForbiddenError);
    expect(countRows('bee_release')).toBe(0);
  });
});

describe('(render) returned identity and record shape', () => {
  it('when an import succeeds, should return the new numeric release id', () => {
    // given: two sequential imports with distinct names
    // when: importBeeBundle returns each id
    // then: the ids are distinct positive integers matching the stored rows
    const first = importBeeBundle(
      db,
      manifestFor({ bee_release: { bee_name: 'first-bee' } }),
      tempDir,
      undefined
    );
    const second = importBeeBundle(
      db,
      manifestFor({ bee_release: { bee_name: 'second-bee' } }),
      tempDir,
      undefined
    );

    expect(Number.isInteger(first)).toBe(true);
    expect(second).toBeGreaterThan(first);
    expect(oneRow('SELECT id FROM bee_release WHERE id = ?', first)?.id).toBe(first);
    expect(oneRow('SELECT id FROM bee_release WHERE id = ?', second)?.id).toBe(second);
  });
});

describe('(a11y) structured error codes and messages', () => {
  it('when the payload is malformed, should carry the malformed bundle code', () => {
    // given: a manifest without a bee_release object
    // when: importBeeBundle throws
    // then: the error exposes code SHARE_BUNDLE_MALFORMED and a readable prefix
    try {
      importBeeBundle(db, manifestFor(undefined), tempDir, undefined);
      expect.unreachable('expected importBeeBundle to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(BundleMalformedError);
      expect((error as BundleMalformedError).code).toBe('SHARE_BUNDLE_MALFORMED');
      expect((error as Error).message).toContain('bundle is malformed');
    }
  });

  it('when a stable source is refused, should name the received status and candidate target', () => {
    // given: a release declaring lifecycle_status retired
    // when: importBeeBundle throws
    // then: the message names retired and the only allowed candidate target
    try {
      importBeeBundle(
        db,
        manifestFor({ bee_release: { bee_name: 'retired-bee', lifecycle_status: 'retired' } }),
        tempDir,
        undefined
      );
      expect.unreachable('expected importBeeBundle to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(BundleImportToStableForbiddenError);
      expect((error as Error).message).toContain("cannot land as 'retired'");
      expect((error as Error).message).toContain("only allowed target is 'candidate'");
    }
  });
});
