// tests/unit/services/share/bundle-writer-readers.test.ts
//
// The structured-table readers used by the share-bundle writer:
// readLoopReleaseRow, readBeeReleaseBundle, readLoopBeeRelationsForLoop/ForBee
// and readEvidenceBriefsForAsset.
//
// Dimensions covered: behavior, render, integration.
// Dimensions omitted:
//   - a11y: this module is an internal database reader with no user-facing
//     message, exit code or CLI surface (malformed rows throw parse errors).

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  readBeeReleaseBundle,
  readEvidenceBriefsForAsset,
  readLoopBeeRelationsForBee,
  readLoopBeeRelationsForLoop,
  readLoopReleaseRow
} from '../../../../src/services/share/bundle-writer-readers.js';
import { openStateDb } from '../../../../src/services/skillhub/sqlite-store.js';
import {
  openSqlite,
  type SqlInputValue,
  type SqliteDatabase
} from '../../../../src/services/sqlite/sqlite-driver.js';

declareDimensions(
  'tests/unit/services/share/bundle-writer-readers.test.ts',
  ['behavior', 'render', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'internal SQLite readers expose no user-facing message or exit-code surface'
    }
  ]
);

let tempDir: string;
let db: SqliteDatabase;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'peaks-bundle-readers-'));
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
    version: '0.1.0',
    schema_version: 'peaks.loop/1',
    archived_at: '2026-01-01T00:00:00.000Z',
    shareable: 1,
    share_excluded_paths: '["private/"]',
    desktop_visible: 1,
    export_bundle_format: 'peaks.bundle/1',
    ...overrides
  });
}

function insertBee(id: number, name = `bee-${id}`): void {
  insertRow('bee_release', {
    id,
    bee_name: name,
    version: '0.1.0',
    source: 'user',
    archived_at: '2026-01-01T00:00:00.000Z',
    archived_by: 'user',
    shareable: 1,
    desktop_visible: 1
  });
}

function insertEvent(
  id: string,
  fields: {
    createdAt: string;
    createdLoop?: string;
    updatedLoop?: string;
    createdBee?: number;
    updatedBee?: number;
    brief?: string;
    bullets?: string;
    traces?: string;
  }
): void {
  insertRow('crystallization_event', {
    id,
    trigger: 'user_explicit',
    evidence_brief_json: fields.brief ?? '{"what_happened":"did it"}',
    evidence_bullets_json: fields.bullets ?? '["bullet one"]',
    source_trace_pointers_json: fields.traces ?? '["trace-1"]',
    evaluator_summary: 'summary',
    user_decision_summary: 'decision',
    created_loop_release_id: fields.createdLoop ?? null,
    updated_loop_release_id: fields.updatedLoop ?? null,
    created_bee_release_id: fields.createdBee ?? null,
    updated_bee_release_id: fields.updatedBee ?? null,
    lifecycle_status: 'candidate',
    schema_version: 'peaks.crystallization/1',
    created_at: fields.createdAt
  });
}

describe('(behavior) readLoopReleaseRow', () => {
  it('when the loop id is unknown, should return undefined', () => {
    // given: an empty loop_release table
    // when: readLoopReleaseRow looks up a missing id
    // then: the reader answers undefined
    expect(readLoopReleaseRow(db, 'missing-loop')).toBeUndefined();
  });

  it('when a loop row has data, should parse every JSON column and boolean flag', () => {
    // given: a loop row whose JSON columns carry arrays
    // when: readLoopReleaseRow reads it
    // then: arrays are parsed and 1 flags become true
    insertLoop('loop-shared');

    expect(readLoopReleaseRow(db, 'loop-shared')).toEqual({
      id: 'loop-shared',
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
      version: '0.1.0',
      schema_version: 'peaks.loop/1',
      archived_at: '2026-01-01T00:00:00.000Z',
      shareable: true,
      share_excluded_paths: ['private/'],
      desktop_visible: true,
      export_bundle_format: 'peaks.bundle/1'
    });
  });

  it('when shareable and desktop_visible are zero, should report both as false', () => {
    // given: a loop row with shareable=0 and desktop_visible=0
    // when: readLoopReleaseRow reads it
    // then: both flags are false rather than zero
    insertLoop('loop-private', { shareable: 0, desktop_visible: 0 });

    const row = readLoopReleaseRow(db, 'loop-private');
    expect(row?.['shareable']).toBe(false);
    expect(row?.['desktop_visible']).toBe(false);
  });

  it('when JSON columns are NULL in a legacy row, should fall back to empty arrays', () => {
    // given: a nullable legacy-shape loop_release table holding NULL JSON columns
    // when: readLoopReleaseRow reads the row
    // then: every JSON field defaults to [] and null flags read as false
    const legacy = openSqlite(join(tempDir, 'legacy.db'));
    try {
      legacy.exec(`
        CREATE TABLE loop_release (
          id TEXT, name TEXT, scenario TEXT, trigger_policy TEXT,
          success_criteria_json TEXT, interaction_policy TEXT, feedback_policy TEXT,
          evolution_policy TEXT, evaluator_policy_json TEXT, linked_bees_json TEXT,
          run_history_json TEXT, crystallization_evidence_json TEXT,
          lifecycle_status TEXT, version TEXT, schema_version TEXT, archived_at TEXT,
          shareable INTEGER, share_excluded_paths TEXT, desktop_visible INTEGER,
          export_bundle_format TEXT
        );
      `);
      legacy
        .prepare(
          `INSERT INTO loop_release (id, name, scenario, trigger_policy, success_criteria_json,
             interaction_policy, feedback_policy, evolution_policy, evaluator_policy_json,
             linked_bees_json, run_history_json, crystallization_evidence_json,
             lifecycle_status, version, schema_version, archived_at, shareable,
             share_excluded_paths, desktop_visible, export_bundle_format)
           VALUES (?, 'n', 's', 't', NULL, 'i', 'f', 'e', NULL, NULL, NULL, NULL,
             'candidate', '1', 'peaks.loop/1', 'a', NULL, NULL, NULL, 'peaks.bundle/1')`
        )
        .run('legacy-loop');

      const row = readLoopReleaseRow(legacy, 'legacy-loop');
      expect(row?.['success_criteria']).toEqual([]);
      expect(row?.['evaluator_policy']).toEqual([]);
      expect(row?.['linked_bees']).toEqual([]);
      expect(row?.['run_history']).toEqual([]);
      expect(row?.['crystallization_evidence']).toEqual([]);
      expect(row?.['share_excluded_paths']).toEqual([]);
      expect(row?.['shareable']).toBe(false);
      expect(row?.['desktop_visible']).toBe(false);
    } finally {
      legacy.close();
    }
  });
});

describe('(integration) readBeeReleaseBundle', () => {
  it('when the bee release id is unknown, should return undefined', () => {
    // given: an empty bee_release table
    // when: readBeeReleaseBundle looks up a missing id
    // then: the reader answers undefined
    expect(readBeeReleaseBundle(db, 404)).toBeUndefined();
  });

  it('when relations exist, should include the manifest, segments, files and changes', () => {
    // given: a bee release with one row in each child table
    // when: readBeeReleaseBundle reads the release
    // then: every child row is returned under its manifest key
    insertBee(7);
    insertRow('bee_manifest', {
      release_id: 7,
      schema_version: 'peaks.bee/1',
      description: 'manifest description',
      segments_json: '["scan"]',
      promotion: 'manual',
      requires_human: 1,
      requires_smoke: 1
    });
    insertRow('bee_segment_ref', {
      release_id: 7,
      segment_name: 'scan',
      inputs_json: '[]',
      outputs_json: '[]'
    });
    insertRow('bee_file', {
      release_id: 7,
      owner_kind: 'bee',
      owner_name: 'bee-7',
      path: 'SKILL.md',
      kind: 'markdown',
      size_bytes: 10,
      sha256: 'abc',
      blob_path: 'blobs/abc'
    });
    insertRow('bee_change', {
      release_id: 7,
      change_kind: 'create',
      target_kind: 'file',
      target_name: 'SKILL.md'
    });

    const bundle = readBeeReleaseBundle(db, 7);
    expect(bundle).toMatchObject({
      bee_release: expect.objectContaining({ id: 7, bee_name: 'bee-7' }),
      manifest: expect.objectContaining({ description: 'manifest description' }),
      segments: [expect.objectContaining({ segment_name: 'scan' })],
      files: [expect.objectContaining({ path: 'SKILL.md' })],
      changes: [expect.objectContaining({ target_name: 'SKILL.md' })]
    });
  });

  it('when a bee release has no child rows, should return undefined manifest and empty arrays', () => {
    // given: a bare bee release
    // when: readBeeReleaseBundle reads it
    // then: manifest is undefined and the three lists are empty
    insertBee(8);

    expect(readBeeReleaseBundle(db, 8)).toMatchObject({
      manifest: undefined,
      segments: [],
      files: [],
      changes: []
    });
  });
});

describe('(render) loop_bee_relation readers', () => {
  it('when relations exist for a loop and a bee, should return matching rows ordered by id', () => {
    // given: three relations across two loops and two bees
    // when: each relation reader queries its id
    // then: only matching rows return, in ascending id order
    insertLoop('loop-a');
    insertLoop('loop-b');
    insertBee(1, 'bee-1');
    insertBee(2, 'bee-2');
    insertRow('loop_bee_relation', {
      loop_release_id: 'loop-a',
      bee_release_id: 1,
      role: 'supporting',
      reason: 'first',
      schema_version: 'peaks.loop-bee-relation/1',
      created_at: '2026-01-01'
    });
    insertRow('loop_bee_relation', {
      loop_release_id: 'loop-b',
      bee_release_id: 2,
      role: 'supporting',
      reason: 'second',
      schema_version: 'peaks.loop-bee-relation/1',
      created_at: '2026-01-02'
    });
    insertRow('loop_bee_relation', {
      loop_release_id: 'loop-a',
      bee_release_id: 2,
      role: 'supporting',
      reason: 'third',
      schema_version: 'peaks.loop-bee-relation/1',
      created_at: '2026-01-03'
    });

    const forLoop = readLoopBeeRelationsForLoop(db, 'loop-a');
    expect(forLoop.map((row) => row.reason)).toEqual(['first', 'third']);
    const forBee = readLoopBeeRelationsForBee(db, 2);
    expect(forBee.map((row) => row.reason)).toEqual(['second', 'third']);
  });

  it('when no relation matches, should return an empty array', () => {
    // given: an empty relation table
    // when: both relation readers query unknown ids
    // then: each returns []
    expect(readLoopBeeRelationsForLoop(db, 'loop-none')).toEqual([]);
    expect(readLoopBeeRelationsForBee(db, 999)).toEqual([]);
  });
});

describe('(behavior) readEvidenceBriefsForAsset', () => {
  it('when no asset refs are supplied, should return an empty list immediately', () => {
    // given: a database containing a crystallization event
    // when: readEvidenceBriefsForAsset is called with an empty refs object
    // then: it short-circuits to []
    insertLoop('loop-a');
    insertEvent('event-1', { createdAt: '2026-01-01', createdLoop: 'loop-a' });
    expect(readEvidenceBriefsForAsset(db, {})).toEqual([]);
  });

  it('when a loop id is supplied, should match created and updated pointers newest-first', () => {
    // given: events referencing loop-a via created and updated columns plus one unrelated
    // when: readEvidenceBriefsForAsset is called with loopId
    // then: matching events return in created_at DESC order with parsed fields
    insertLoop('loop-a');
    insertLoop('loop-b');
    insertEvent('event-old', { createdAt: '2026-01-01', createdLoop: 'loop-a' });
    insertEvent('event-new', { createdAt: '2026-01-03', updatedLoop: 'loop-a' });
    insertEvent('event-other', { createdAt: '2026-01-02', createdLoop: 'loop-b' });

    const rows = readEvidenceBriefsForAsset(db, { loopId: 'loop-a' });
    expect(rows.map((row) => row.id)).toEqual(['event-new', 'event-old']);
    expect(rows[0]).toMatchObject({
      trigger: 'user_explicit',
      evidence_brief: { what_happened: 'did it' },
      evidence_bullets: ['bullet one'],
      source_trace_pointers: ['trace-1'],
      evaluator_summary: 'summary',
      user_decision_summary: 'decision',
      updated_loop_release_id: 'loop-a',
      lifecycle_status: 'candidate',
      schema_version: 'peaks.crystallization/1',
      created_at: '2026-01-03'
    });
    expect(rows[0]?.created_loop_release_id).toBeUndefined();
    expect(rows[1]?.updated_loop_release_id).toBeUndefined();
  });

  it('when a bee release id is supplied, should match created and updated bee pointers', () => {
    // given: events referencing bee 1 and bee 2 across both FK columns
    // when: readEvidenceBriefsForAsset is called with beeReleaseId 1
    // then: only bee-1 events return and loop pointers are undefined
    insertBee(1);
    insertBee(2);
    insertEvent('event-bee-old', { createdAt: '2026-01-01', createdBee: 1 });
    insertEvent('event-bee-new', { createdAt: '2026-01-02', updatedBee: 1 });
    insertEvent('event-bee-two', { createdAt: '2026-01-03', createdBee: 2 });

    const rows = readEvidenceBriefsForAsset(db, { beeReleaseId: 1 });
    expect(rows.map((row) => row.id)).toEqual(['event-bee-new', 'event-bee-old']);
    expect(rows[0]?.created_bee_release_id).toBeUndefined();
    expect(rows[0]?.updated_bee_release_id).toBe(1);
    expect(rows[1]?.created_bee_release_id).toBe(1);
    expect(rows[0]?.created_loop_release_id).toBeUndefined();
  });

  it('when both refs are supplied, should OR loop and bee pointers together', () => {
    // given: one loop-matched event, one bee-matched event and one unmatched event
    // when: readEvidenceBriefsForAsset receives both loopId and beeReleaseId
    // then: both matched events return and the unmatched one is excluded
    insertLoop('loop-both');
    insertBee(5);
    insertEvent('event-loop', { createdAt: '2026-01-01', createdLoop: 'loop-both' });
    insertEvent('event-bee', { createdAt: '2026-01-02', createdBee: 5 });
    insertEvent('event-none', { createdAt: '2026-01-03' });

    const rows = readEvidenceBriefsForAsset(db, { loopId: 'loop-both', beeReleaseId: 5 });
    expect(rows.map((row) => row.id)).toEqual(['event-bee', 'event-loop']);
  });

  it('when stored JSON columns are NULL, should default to an empty object and lists', () => {
    // given: a nullable crystallization_event row with NULL JSON columns
    // when: readEvidenceBriefsForAsset reads it through a loop pointer
    // then: the brief is {} and both lists are []
    const legacy = openSqlite(join(tempDir, 'legacy-events.db'));
    try {
      legacy.exec(`
        CREATE TABLE crystallization_event (
          id TEXT, trigger TEXT, evidence_brief_json TEXT, evidence_bullets_json TEXT,
          source_trace_pointers_json TEXT, evaluator_summary TEXT,
          user_decision_summary TEXT, created_loop_release_id TEXT,
          updated_loop_release_id TEXT, created_bee_release_id INTEGER,
          updated_bee_release_id INTEGER, lifecycle_status TEXT,
          schema_version TEXT, created_at TEXT
        );
      `);
      legacy
        .prepare(
          `INSERT INTO crystallization_event VALUES (
             'legacy-event', 'llm_suggested', NULL, NULL, NULL, '', '', 'loop-null',
             NULL, NULL, NULL, 'candidate', 'peaks.crystallization/1', '2026-01-01')`
        )
        .run();

      const rows = readEvidenceBriefsForAsset(legacy, { loopId: 'loop-null' });
      expect(rows[0]).toMatchObject({
        id: 'legacy-event',
        evidence_brief: {},
        evidence_bullets: [],
        source_trace_pointers: []
      });
      expect(rows[0]?.created_bee_release_id).toBeUndefined();
    } finally {
      legacy.close();
    }
  });

  it('when a stored JSON column has the wrong shape, should throw rather than emit corruption', () => {
    // given: an event whose evidence_brief_json is an array instead of an object
    // when: readEvidenceBriefsForAsset parses it
    // then: the shape check rejects the row
    insertLoop('loop-bad');
    insertEvent('event-bad', {
      createdAt: '2026-01-01',
      createdLoop: 'loop-bad',
      brief: '[]'
    });

    expect(() => readEvidenceBriefsForAsset(db, { loopId: 'loop-bad' })).toThrow();
  });
});
