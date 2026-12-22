// tests/unit/services/share/bundle-reader-loop-import.test.ts
//
// Coverage for `importLoopBundle`: missing-id refusal, candidate-only gate,
// `asName` re-stamping, related-bee materialisation and relation FK remapping,
// JSON/boolean/ISO coercion of every loop_release column, transactional
// rollback on relation failure and the re-import replace path.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  BundleMalformedError,
  BundleImportToStableForbiddenError
} from '../../../../src/services/share/bundle-reader-errors.js';
import { importLoopBundle } from '../../../../src/services/share/bundle-reader-loop-import.js';
import type { BundleManifest } from '../../../../src/services/share/bundle-types.js';
import { openStateDb } from '../../../../src/services/skillhub/sqlite-store.js';
import type {
  SqlInputValue,
  SqliteDatabase
} from '../../../../src/services/sqlite/sqlite-driver.js';

declareDimensions('tests/unit/services/share/bundle-reader-loop-import.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let tempDir: string;
let db: SqliteDatabase;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'peaks-loop-import-'));
  db = openStateDb(join(tempDir, 'state.db'));
});

afterEach(() => {
  db.close();
  rmSync(tempDir, { recursive: true, force: true });
});

function row(sql: string, ...params: SqlInputValue[]): Record<string, unknown> | undefined {
  return db.prepare(sql).get(...params) as unknown as Record<string, unknown> | undefined;
}

function count(table: string, where = '1 = 1', ...params: SqlInputValue[]): number {
  return Number(row(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, ...params)?.['n'] ?? 0);
}

function manifest(
  loop: Record<string, unknown> | undefined,
  extra: Record<string, unknown> = {}
): BundleManifest {
  return {
    format_constant: 'peaks.bundle/1',
    format_version_major: 1,
    format_version_minor: 0,
    schema_versions: {
      loop: 'peaks.loop/1',
      bee: 'peaks.bee/1',
      loop_bee_relation: 'peaks.loop-bee-relation/1',
      crystallization: 'peaks.crystallization/1'
    },
    kind: 'loop',
    related_bee_releases: [],
    loop_bee_relations: [],
    evidence_briefs: [],
    exclusion_manifest: {
      private_run_state: 'excluded',
      personal_memory: 'excluded',
      state_db_rows: 'excluded'
    },
    ...(loop === undefined ? {} : { loop_release: loop }),
    ...extra
  } as unknown as BundleManifest;
}

function fullLoop(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'loop-src',
    name: 'Loop One',
    scenario: 'scenario text',
    trigger_policy: 'when asked',
    success_criteria: ['criterion'],
    interaction_policy: 'human-nl-choice-only',
    feedback_policy: 'feedback',
    evolution_policy: 'evolution',
    evaluator_policy: ['independent scorer'],
    linked_bees: ['bee-a'],
    run_history: [{ run: 1 }],
    crystallization_evidence: ['brief-1'],
    lifecycle_status: 'candidate',
    version: '1.0.0',
    schema_version: 'peaks.loop/1',
    archived_at: '2026-01-01T00:00:00.000Z',
    shareable: 1,
    share_excluded_paths: ['private/'],
    desktop_visible: 1,
    export_bundle_format: 'peaks.bundle/1',
    ...overrides
  };
}

describe('(behavior) identity and lifecycle guard', () => {
  it('when loop_release has no usable id, should throw BundleMalformedError', () => {
    // given: loop payloads with missing, empty and null ids
    // when: importLoopBundle runs on each
    // then: every one is refused as malformed before any insert
    for (const loop of [{}, { id: '' }, { id: null }]) {
      expect(() => importLoopBundle(db, manifest(loop), undefined)).toThrow(BundleMalformedError);
      expect(() => importLoopBundle(db, manifest(loop), undefined)).toThrow(
        /loop_release is missing id/
      );
    }
    expect(count('loop_release')).toBe(0);
  });

  it('when loop_release itself is absent or null, should still throw BundleMalformedError', () => {
    // given: a manifest without a loop_release object
    // when: importLoopBundle runs
    // then: it reports the malformed bundle instead of dereferencing null
    expect(() => importLoopBundle(db, manifest(undefined), undefined)).toThrow(
      BundleMalformedError
    );
    expect(() =>
      importLoopBundle(db, manifest(null as unknown as Record<string, unknown>), undefined)
    ).toThrow(/loop_release is missing id/);
  });

  it('when the source lifecycle is not candidate, should throw before any write', () => {
    // given: a loop release declared stable and one declared retired
    // when: importLoopBundle runs
    // then: both are refused by the candidate-only gate and no row lands
    expect(() =>
      importLoopBundle(db, manifest(fullLoop({ lifecycle_status: 'stable' })), undefined)
    ).toThrow(BundleImportToStableForbiddenError);
    expect(() =>
      importLoopBundle(db, manifest(fullLoop({ lifecycle_status: 'retired' })), undefined)
    ).toThrow(/cannot land as 'retired'/);
    expect(count('loop_release')).toBe(0);
  });

  it('when asName is supplied, should re-stamp the loop id and relations', () => {
    // given: a loop payload with a relation to a pre-existing receiver bee
    // when: importLoopBundle imports with asName
    // then: the returned id and stored rows use the new loop id and original bee id
    db.prepare(
      `INSERT INTO bee_release (id, bee_name, version, source, archived_at, archived_by)
       VALUES (77, 'existing-bee', '1.0.0', 'user', '2026-01-01T00:00:00.000Z', 'user')`
    ).run();
    const m = manifest(fullLoop(), {
      loop_bee_relations: [
        {
          bee_release_id: '77',
          role: 'supporting',
          reason: 'helper',
          schema_version: 'peaks.loop-bee-relation/1',
          created_at: '2026-02-02T00:00:00.000Z'
        }
      ]
    });
    const targetId = importLoopBundle(db, m, 'loop-renamed');
    expect(targetId).toBe('loop-renamed');
    expect(row('SELECT id FROM loop_release WHERE id = ?', 'loop-renamed')?.id).toBe(
      'loop-renamed'
    );
    expect(row('SELECT id FROM loop_release WHERE id = ?', 'loop-src')).toBeUndefined();
    expect(
      row('SELECT * FROM loop_bee_relation WHERE loop_release_id = ?', 'loop-renamed')
    ).toEqual({
      id: 1,
      loop_release_id: 'loop-renamed',
      bee_release_id: 77,
      role: 'supporting',
      reason: 'helper',
      schema_version: 'peaks.loop-bee-relation/1',
      created_at: '2026-02-02T00:00:00.000Z'
    });
  });

  it('when asName is omitted, should keep the source loop id', () => {
    // given: a minimal loop payload with source id
    // when: importLoopBundle runs with asName undefined
    // then: the source id is returned and stored
    expect(importLoopBundle(db, manifest(fullLoop()), undefined)).toBe('loop-src');
    expect(row('SELECT name FROM loop_release WHERE id = ?', 'loop-src')?.name).toBe('Loop One');
  });
});

describe('(behavior) relation remapping and defaults', () => {
  it('when related bees are materialised, should remap relation bee ids to new receiver ids', () => {
    // given: a bundle carrying one related bee and a relation to it
    // when: importLoopBundle imports the bundle
    // then: the relation points at the newly inserted bee and uses the default schema/created_at
    const m = manifest(fullLoop(), {
      related_bee_releases: [{ bee_release: { id: 10, bee_name: 'bee-a' } }],
      loop_bee_relations: [{ bee_release_id: 10, role: 'main', reason: 'anchor' }]
    });
    importLoopBundle(db, m, undefined);
    const newBeeId = Number(row('SELECT id FROM bee_release WHERE bee_name = ?', 'bee-a')?.id);
    const relation = row('SELECT * FROM loop_bee_relation WHERE loop_release_id = ?', 'loop-src');
    expect(relation?.['bee_release_id']).toBe(newBeeId);
    expect(relation?.['role']).toBe('main');
    expect(relation?.['reason']).toBe('anchor');
    expect(relation?.['schema_version']).toBe('peaks.loop-bee-relation/1');
    expect(Number.isNaN(Date.parse(String(relation?.['created_at'])))).toBe(false);
  });

  it('when an unmapped relation has missing optional fields, should fall back to original id and defaults', () => {
    // given: a pre-existing bee and a relation with no schema_version or created_at
    // when: importLoopBundle imports the loop
    // then: the unremapped bee id is kept and defaults are filled
    db.prepare(
      `INSERT INTO bee_release (id, bee_name, version, source, archived_at, archived_by)
       VALUES (77, 'existing-bee', '1.0.0', 'user', '2026-01-01T00:00:00.000Z', 'user')`
    ).run();
    const m = manifest(fullLoop(), {
      loop_bee_relations: [{ bee_release_id: 77, role: 'candidate', reason: '' }]
    });
    importLoopBundle(db, m, undefined);
    const relation = row('SELECT * FROM loop_bee_relation WHERE loop_release_id = ?', 'loop-src');
    expect(relation).toMatchObject({
      bee_release_id: 77,
      role: 'candidate',
      reason: '',
      schema_version: 'peaks.loop-bee-relation/1'
    });
    expect(Number.isNaN(Date.parse(String(relation?.['created_at'])))).toBe(false);
  });
});

describe('(integration) release row coercion and persistence', () => {
  it('when every optional field is explicit, should persist all columns verbatim', () => {
    // given: a fully populated loop release
    // when: importLoopBundle runs
    // then: every JSON, policy, boolean, timestamp and version column is stored
    importLoopBundle(db, manifest(fullLoop()), undefined);
    expect(row('SELECT * FROM loop_release WHERE id = ?', 'loop-src')).toEqual({
      id: 'loop-src',
      name: 'Loop One',
      scenario: 'scenario text',
      trigger_policy: 'when asked',
      success_criteria_json: '["criterion"]',
      interaction_policy: 'human-nl-choice-only',
      feedback_policy: 'feedback',
      evolution_policy: 'evolution',
      evaluator_policy_json: '["independent scorer"]',
      linked_bees_json: '["bee-a"]',
      run_history_json: '[{"run":1}]',
      crystallization_evidence_json: '["brief-1"]',
      lifecycle_status: 'candidate',
      version: '1.0.0',
      schema_version: 'peaks.loop/1',
      archived_at: '2026-01-01T00:00:00.000Z',
      shareable: 1,
      share_excluded_paths: '["private/"]',
      desktop_visible: 1,
      export_bundle_format: 'peaks.bundle/1'
    });
    expect(count('loop_bee_relation')).toBe(0);
  });

  it('when optional fields are missing or wrong-typed, should apply documented defaults', () => {
    // given: a loop payload with only required policy fields and malformed optional values
    // when: importLoopBundle runs
    // then: defaults are applied and false booleans become zero
    const nowBefore = Date.now();
    const m = manifest({
      id: 'loop-min',
      name: 'Minimal',
      scenario: 's',
      trigger_policy: 't',
      interaction_policy: 'i',
      feedback_policy: 'f',
      evolution_policy: 'e',
      version: '0.0.1',
      lifecycle_status: 123,
      schema_version: '',
      archived_at: 123,
      shareable: undefined,
      desktop_visible: false,
      export_bundle_format: 42,
      share_excluded_paths: undefined
    });
    importLoopBundle(db, m, undefined);
    const stored = row('SELECT * FROM loop_release WHERE id = ?', 'loop-min');
    expect(stored).toMatchObject({
      lifecycle_status: 'candidate',
      schema_version: 'peaks.loop/1',
      shareable: 1,
      desktop_visible: 0,
      export_bundle_format: 'peaks.bundle/1',
      success_criteria_json: '[]',
      evaluator_policy_json: '[]',
      linked_bees_json: '[]',
      run_history_json: '[]',
      crystallization_evidence_json: '[]',
      share_excluded_paths: '[]'
    });
    const archivedAt = String(stored?.['archived_at']);
    expect(Number.isNaN(Date.parse(archivedAt))).toBe(false);
    expect(Date.parse(archivedAt)).toBeGreaterThanOrEqual(nowBefore - 1000);
  });

  it('when booleans are explicit false, should persist zero values', () => {
    // given: a loop with shareable false and desktop_visible false
    // when: importLoopBundle runs
    // then: both boolean columns read back as zero
    importLoopBundle(
      db,
      manifest(fullLoop({ shareable: false, desktop_visible: false })),
      undefined
    );
    expect(
      row('SELECT shareable, desktop_visible FROM loop_release WHERE id = ?', 'loop-src')
    ).toEqual({ shareable: 0, desktop_visible: 0 });
  });

  it('when a relation violates the bee foreign key, should roll back the loop row', () => {
    // given: a bundle whose relation references a nonexistent bee id
    // when: importLoopBundle runs inside the transaction
    // then: the loop row inserted in the same transaction is rolled back
    const m = manifest(fullLoop(), {
      loop_bee_relations: [{ bee_release_id: 999, role: 'supporting', reason: 'missing' }]
    });
    expect(() => importLoopBundle(db, m, undefined)).toThrow();
    expect(count('loop_release')).toBe(0);
    expect(count('loop_bee_relation')).toBe(0);
  });

  it('when the same loop id is imported twice, should replace the row and relation', () => {
    // given: a first successful import followed by an updated import of the same loop
    // when: the second import runs
    // then: the loop row reflects the new content and one relation exists
    importLoopBundle(db, manifest(fullLoop({ name: 'First' })), undefined);
    const second = manifest(fullLoop({ name: 'Second' }), {
      loop_bee_relations: [{ bee_release_id: 77, role: 'main', reason: 'r' }]
    });
    db.prepare(
      `INSERT INTO bee_release (id, bee_name, version, source, archived_at, archived_by)
       VALUES (77, 'existing-bee', '1.0.0', 'user', '2026-01-01T00:00:00.000Z', 'user')`
    ).run();
    importLoopBundle(db, second, undefined);
    expect(row('SELECT name FROM loop_release WHERE id = ?', 'loop-src')?.name).toBe('Second');
    expect(count('loop_release')).toBe(1);
    expect(count('loop_bee_relation')).toBe(1);
  });
});

describe('(render) returned identifier', () => {
  it('when import succeeds, should return the target loop id string', () => {
    // given: a valid loop bundle
    // when: importLoopBundle returns
    // then: the returned value is the string target id
    const id = importLoopBundle(db, manifest(fullLoop()), undefined);
    expect(typeof id).toBe('string');
    expect(id).toBe('loop-src');
  });
});

describe('(a11y) refusal messages and codes', () => {
  it('when lifecycle or payload is refused, should expose a stable error code and message', () => {
    // given: a stable loop and a loop with no id
    // when: each import is attempted
    // then: the error code and human-readable message name the refusal reason
    try {
      importLoopBundle(db, manifest(fullLoop({ lifecycle_status: 'stable' })), undefined);
      expect.unreachable('expected lifecycle refusal');
    } catch (error) {
      expect(error).toBeInstanceOf(BundleImportToStableForbiddenError);
      expect((error as BundleImportToStableForbiddenError).code).toBe(
        'SHARE_BUNDLE_IMPORT_TO_STABLE_FORBIDDEN'
      );
      expect((error as Error).message).toContain("only allowed target is 'candidate'");
    }
    try {
      importLoopBundle(db, manifest({}), undefined);
      expect.unreachable('expected malformed refusal');
    } catch (error) {
      expect(error).toBeInstanceOf(BundleMalformedError);
      expect((error as BundleMalformedError).code).toBe('SHARE_BUNDLE_MALFORMED');
      expect((error as Error).message).toContain('loop_release is missing id');
    }
  });
});
