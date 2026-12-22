// tests/unit/services/crystallization/crystallization-store.test.ts
//
// SQLite store for crystallization events: schema bootstrap, insert with Zod
// validation and defaults, read/update by id, filtered listing with ordering,
// raw JSON column serialization, path/id helpers and file-backed round-trip.
//
// Dimensions: behavior, integration (real SQLite handles and temp database
// files), render (persisted JSON column shape and returned row), a11y
// (human-readable Zod validation errors).

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  CRYSTALLIZATION_SCHEMA_VERSION,
  ensureCrystallizationEventTable,
  getCrystallizationEvent,
  insertCrystallizationEvent,
  listCrystallizationEvents,
  newCrystallizationId,
  updateCrystallizationEventStatus
} from '../../../../src/services/crystallization/crystallization-store.js';
import type { EvidenceBrief } from '../../../../src/services/crystallization/crystallization-types.js';
import { openSqlite, type SqliteDatabase } from '../../../../src/services/sqlite/sqlite-driver.js';

declareDimensions('tests/unit/services/crystallization/crystallization-store.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const BRIEF: EvidenceBrief = {
  what_happened: 'Ran the slice twice and collected review artifacts.',
  why_it_matters: 'The same guard prevented a regression in both runs.',
  what_learned: 'A missing brief section blocks the promotion path.',
  what_action: 'Promote the guard into the shared skill.'
};

const dbs: SqliteDatabase[] = [];
const roots: string[] = [];

function installParentTables(db: SqliteDatabase): void {
  db.exec(`
    CREATE TABLE loop_release (id TEXT PRIMARY KEY);
    CREATE TABLE bee_release (id INTEGER PRIMARY KEY);
  `);
}

function makeDb(): SqliteDatabase {
  const db = openSqlite(':memory:');
  installParentTables(db);
  ensureCrystallizationEventTable(db);
  dbs.push(db);
  return db;
}

function addLoop(db: SqliteDatabase, id: string): void {
  db.prepare('INSERT INTO loop_release (id) VALUES (?)').run(id);
}

function addBee(db: SqliteDatabase, id: number): void {
  db.prepare('INSERT INTO bee_release (id) VALUES (?)').run(id);
}

function setCreatedAt(db: SqliteDatabase, id: string, createdAt: string): void {
  db.prepare('UPDATE crystallization_event SET created_at = ? WHERE id = ?').run(createdAt, id);
}

afterEach(() => {
  while (dbs.length > 0) dbClose(dbs.pop());
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function dbClose(db: SqliteDatabase | undefined): void {
  if (!db) return;
  try {
    db.close();
  } catch {
    // already closed in a round-trip test
  }
}

describe('(behavior) insert and read crystallization events', () => {
  it('when a minimal input is inserted, should stamp id, schema version, timestamp and defaults', () => {
    // given: an in-memory database and a minimal valid input
    // when: the event is inserted and read back
    // then: generated fields and defaults are applied and persisted
    const db = makeDb();
    const created = insertCrystallizationEvent(db, {
      trigger: 'user_explicit',
      evidence_brief: BRIEF
    });
    expect(created.id).toMatch(/^crys-[0-9a-f]{12}$/);
    expect(created.schema_version).toBe('peaks.crystallization/1');
    expect(Number.isNaN(Date.parse(created.created_at))).toBe(false);
    expect(created.trigger).toBe('user_explicit');
    expect(created.evidence_brief).toEqual(BRIEF);
    expect(created.evidence_bullets).toEqual([]);
    expect(created.source_trace_pointers).toEqual([]);
    expect(created.evaluator_summary).toBe('');
    expect(created.user_decision_summary).toBe('');
    expect(created.lifecycle_status).toBe('candidate');
    expect(created.created_loop_release_id).toBeUndefined();
    expect(created.updated_loop_release_id).toBeUndefined();
    expect(created.created_bee_release_id).toBeUndefined();
    expect(created.updated_bee_release_id).toBeUndefined();
    expect(getCrystallizationEvent(db, created.id)).toEqual(created);
  });

  it('when every optional field is supplied, should persist and read back all values', () => {
    // given: parent pointer rows plus a fully populated crystallization input
    // when: the event is inserted
    // then: every field round-trips through SQLite
    const db = makeDb();
    addLoop(db, 'loop-created-one');
    addLoop(db, 'loop-updated-one');
    addBee(db, 7);
    addBee(db, 8);
    const created = insertCrystallizationEvent(db, {
      trigger: 'llm_suggested',
      evidence_brief: BRIEF,
      evidence_bullets: ['first bullet', 'second bullet'],
      source_trace_pointers: ['trace-1', 'trace-2'],
      evaluator_summary: 'scorers agreed',
      user_decision_summary: 'user picked promote',
      created_loop_release_id: 'loop-created-one',
      updated_loop_release_id: 'loop-updated-one',
      created_bee_release_id: 7,
      updated_bee_release_id: 8,
      lifecycle_status: 'stable'
    });
    expect(created.evidence_bullets).toEqual(['first bullet', 'second bullet']);
    expect(created.source_trace_pointers).toEqual(['trace-1', 'trace-2']);
    expect(created.evaluator_summary).toBe('scorers agreed');
    expect(created.user_decision_summary).toBe('user picked promote');
    expect(created.created_loop_release_id).toBe('loop-created-one');
    expect(created.updated_loop_release_id).toBe('loop-updated-one');
    expect(created.created_bee_release_id).toBe(7);
    expect(created.updated_bee_release_id).toBe(8);
    expect(created.lifecycle_status).toBe('stable');
    const stored = getCrystallizationEvent(db, created.id);
    expect(stored).toEqual(created);
  });

  it('when the evidence brief is missing a section, should reject before writing any row', () => {
    // given: an input whose brief omits what_action
    // when: insertion is attempted
    // then: parsing throws and the table stays empty
    const db = makeDb();
    const incomplete = { ...BRIEF } as Record<string, string>;
    delete incomplete['what_action'];
    expect(() =>
      insertCrystallizationEvent(db, {
        trigger: 'user_explicit',
        evidence_brief: incomplete as unknown as EvidenceBrief
      })
    ).toThrow();
    expect(listCrystallizationEvents(db)).toEqual([]);
  });

  it('when getCrystallizationEvent is asked for an unknown id, should return undefined', () => {
    // given: an empty crystallization table
    // when: a non-existent id is requested
    // then: the lookup returns undefined
    const db = makeDb();
    expect(getCrystallizationEvent(db, 'crys-deadbeef0000')).toBeUndefined();
  });

  it('when updateCrystallizationEventStatus targets an unknown id, should return undefined', () => {
    // given: an empty crystallization table
    // when: a status update targets a missing id
    // then: nothing is created and undefined is returned
    const db = makeDb();
    expect(updateCrystallizationEventStatus(db, 'crys-missing0000', 'stable')).toBeUndefined();
    expect(listCrystallizationEvents(db)).toEqual([]);
  });

  it('when updateCrystallizationEventStatus targets an existing row, should persist the new status', () => {
    // given: a stored candidate event
    // when: its status is updated to stable and then retired
    // then: each update is returned and persisted
    const db = makeDb();
    const created = insertCrystallizationEvent(db, {
      trigger: 'success_default_prompt',
      evidence_brief: BRIEF
    });
    const stable = updateCrystallizationEventStatus(db, created.id, 'stable');
    expect(stable?.lifecycle_status).toBe('stable');
    expect(getCrystallizationEvent(db, created.id)?.lifecycle_status).toBe('stable');
    const retired = updateCrystallizationEventStatus(db, created.id, 'retired');
    expect(retired?.lifecycle_status).toBe('retired');
    expect(getCrystallizationEvent(db, created.id)?.lifecycle_status).toBe('retired');
  });
});

describe('(behavior) listCrystallizationEvents filtering and ordering', () => {
  it('when no filters are supplied, should return every row newest first then by id', () => {
    // given: three inserted rows with pinned created_at timestamps
    // when: the unfiltered list is requested
    // then: rows are ordered by created_at descending
    const db = makeDb();
    const first = insertCrystallizationEvent(db, {
      trigger: 'user_explicit',
      evidence_brief: BRIEF
    });
    const second = insertCrystallizationEvent(db, {
      trigger: 'llm_suggested',
      evidence_brief: BRIEF
    });
    const third = insertCrystallizationEvent(db, {
      trigger: 'similar_task_recurrence',
      evidence_brief: BRIEF
    });
    setCreatedAt(db, first.id, '2026-01-01T00:00:00.000Z');
    setCreatedAt(db, second.id, '2026-03-01T00:00:00.000Z');
    setCreatedAt(db, third.id, '2026-02-01T00:00:00.000Z');
    expect(listCrystallizationEvents(db).map((row) => row.id)).toEqual([
      second.id,
      third.id,
      first.id
    ]);
    setCreatedAt(db, third.id, '2026-03-01T00:00:00.000Z');
    const tied = [second, third].sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(
      listCrystallizationEvents(db)
        .map((row) => row.id)
        .slice(0, 2)
    ).toEqual(tied.map((row) => row.id));
  });

  it('when filtered by lifecycle_status, should return only matching rows', () => {
    // given: one candidate and one stable event
    // when: filtered by stable and by retired
    // then: stable matches only the stable row and retired matches nothing
    const db = makeDb();
    const candidate = insertCrystallizationEvent(db, {
      trigger: 'user_explicit',
      evidence_brief: BRIEF
    });
    const stable = insertCrystallizationEvent(db, {
      trigger: 'user_explicit',
      evidence_brief: BRIEF,
      lifecycle_status: 'stable'
    });
    expect(listCrystallizationEvents(db, { lifecycle_status: 'stable' }).map((r) => r.id)).toEqual([
      stable.id
    ]);
    expect(
      listCrystallizationEvents(db, { lifecycle_status: 'candidate' }).map((r) => r.id)
    ).toEqual([candidate.id]);
    expect(listCrystallizationEvents(db, { lifecycle_status: 'retired' })).toEqual([]);
  });

  it('when filtered by loop release pointers, should match created and updated columns', () => {
    // given: two events with distinct created/updated loop release pointers
    // when: each loop pointer filter is applied
    // then: only the row carrying that pointer is returned
    const db = makeDb();
    addLoop(db, 'loop-created-a');
    addLoop(db, 'loop-updated-a');
    addLoop(db, 'loop-other');
    const target = insertCrystallizationEvent(db, {
      trigger: 'user_explicit',
      evidence_brief: BRIEF,
      created_loop_release_id: 'loop-created-a',
      updated_loop_release_id: 'loop-updated-a'
    });
    const other = insertCrystallizationEvent(db, {
      trigger: 'user_explicit',
      evidence_brief: BRIEF,
      created_loop_release_id: 'loop-other',
      updated_loop_release_id: 'loop-other'
    });
    expect(
      listCrystallizationEvents(db, { created_loop_release_id: 'loop-created-a' }).map((r) => r.id)
    ).toEqual([target.id]);
    expect(
      listCrystallizationEvents(db, { created_loop_release_id: 'loop-other' }).map((r) => r.id)
    ).toEqual([other.id]);
    expect(
      listCrystallizationEvents(db, { updated_loop_release_id: 'loop-updated-a' }).map((r) => r.id)
    ).toEqual([target.id]);
    expect(
      listCrystallizationEvents(db, { updated_loop_release_id: 'loop-other' }).map((r) => r.id)
    ).toEqual([other.id]);
    expect(listCrystallizationEvents(db, { created_loop_release_id: 'loop-missing' })).toEqual([]);
  });

  it('when filtered by bee release pointers, should match created and updated columns', () => {
    // given: two events with distinct numeric created/updated bee pointers
    // when: each bee pointer filter is applied
    // then: only the row carrying that numeric pointer is returned
    const db = makeDb();
    addBee(db, 1);
    addBee(db, 2);
    addBee(db, 3);
    const target = insertCrystallizationEvent(db, {
      trigger: 'llm_suggested',
      evidence_brief: BRIEF,
      created_bee_release_id: 1,
      updated_bee_release_id: 2
    });
    const other = insertCrystallizationEvent(db, {
      trigger: 'llm_suggested',
      evidence_brief: BRIEF,
      created_bee_release_id: 2,
      updated_bee_release_id: 3
    });
    expect(listCrystallizationEvents(db, { created_bee_release_id: 1 }).map((r) => r.id)).toEqual([
      target.id
    ]);
    expect(listCrystallizationEvents(db, { created_bee_release_id: 2 }).map((r) => r.id)).toEqual([
      other.id
    ]);
    expect(listCrystallizationEvents(db, { updated_bee_release_id: 2 }).map((r) => r.id)).toEqual([
      target.id
    ]);
    expect(listCrystallizationEvents(db, { updated_bee_release_id: 3 }).map((r) => r.id)).toEqual([
      other.id
    ]);
    expect(listCrystallizationEvents(db, { updated_bee_release_id: 99 })).toEqual([]);
  });

  it('when several filters are combined, should require every condition to match', () => {
    // given: two events differing in status and pointers
    // when: all five filters are supplied together
    // then: only the row satisfying every filter is returned
    const db = makeDb();
    addLoop(db, 'loop-created-a');
    addLoop(db, 'loop-updated-a');
    addLoop(db, 'loop-other');
    addBee(db, 1);
    addBee(db, 2);
    addBee(db, 3);
    const target = insertCrystallizationEvent(db, {
      trigger: 'user_explicit',
      evidence_brief: BRIEF,
      created_loop_release_id: 'loop-created-a',
      updated_loop_release_id: 'loop-updated-a',
      created_bee_release_id: 1,
      updated_bee_release_id: 2
    });
    insertCrystallizationEvent(db, {
      trigger: 'user_explicit',
      evidence_brief: BRIEF,
      created_loop_release_id: 'loop-other',
      updated_loop_release_id: 'loop-other',
      created_bee_release_id: 2,
      updated_bee_release_id: 3,
      lifecycle_status: 'stable'
    });
    const matching = listCrystallizationEvents(db, {
      lifecycle_status: 'candidate',
      created_loop_release_id: 'loop-created-a',
      updated_loop_release_id: 'loop-updated-a',
      created_bee_release_id: 1,
      updated_bee_release_id: 2
    });
    expect(matching.map((r) => r.id)).toEqual([target.id]);
    expect(
      listCrystallizationEvents(db, {
        lifecycle_status: 'stable',
        created_loop_release_id: 'loop-created-a'
      })
    ).toEqual([]);
  });
});

describe('(render) persisted row and helper output shape', () => {
  it('when a row is inserted, should store JSON columns as serialized text', () => {
    // given: an event with bullets, trace pointers and a brief
    // when: the raw SQLite columns are queried
    // then: the three JSON columns contain the serialized values
    const db = makeDb();
    const created = insertCrystallizationEvent(db, {
      trigger: 'user_explicit',
      evidence_brief: BRIEF,
      evidence_bullets: ['alpha', 'beta'],
      source_trace_pointers: ['trace-a']
    });
    const raw = db
      .prepare(
        'SELECT evidence_brief_json, evidence_bullets_json, source_trace_pointers_json FROM crystallization_event WHERE id = ?'
      )
      .get(created.id) as
      | {
          evidence_brief_json: string;
          evidence_bullets_json: string;
          source_trace_pointers_json: string;
        }
      | undefined;
    expect(raw).toBeDefined();
    expect(JSON.parse(raw?.evidence_brief_json ?? '')).toEqual(BRIEF);
    expect(raw?.evidence_bullets_json).toBe(JSON.stringify(['alpha', 'beta']));
    expect(raw?.source_trace_pointers_json).toBe(JSON.stringify(['trace-a']));
  });

  it('when newCrystallizationId is called repeatedly, should emit distinct schema-valid ids', () => {
    // given: the id helper and the exported schema version
    // when: twenty ids are generated
    // then: each matches the schema id pattern and they are not all identical
    const ids = Array.from({ length: 20 }, () => newCrystallizationId());
    for (const id of ids) expect(id).toMatch(/^crys-[0-9a-f]{12}$/);
    expect(new Set(ids).size).toBeGreaterThan(1);
    expect(CRYSTALLIZATION_SCHEMA_VERSION).toBe('peaks.crystallization/1');
  });
});

describe('(integration) SQLite bootstrap and file persistence', () => {
  it('when ensureCrystallizationEventTable is called repeatedly, should stay idempotent', () => {
    // given: an in-memory database already bootstrapped once
    // when: the bootstrap runs two more times
    // then: the table exists once and inserts still succeed
    const db = makeDb();
    ensureCrystallizationEventTable(db);
    ensureCrystallizationEventTable(db);
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'crystallization_event'"
      )
      .all() as unknown as Array<{ name: string }>;
    expect(tables).toHaveLength(1);
    const created = insertCrystallizationEvent(db, {
      trigger: 'user_explicit',
      evidence_brief: BRIEF
    });
    expect(getCrystallizationEvent(db, created.id)?.id).toBe(created.id);
  });

  it('when the database is a file, should round-trip a row across close and reopen', () => {
    // given: a temporary state database file with parent pointer tables
    // when: an event is inserted, the handle closes and a new handle opens
    // then: the row survives and the bootstrap remains safe to re-run
    const root = mkdtempSync(join(tmpdir(), 'peaks-crystallization-'));
    roots.push(root);
    const dbPath = join(root, 'state.db');
    const first = openSqlite(dbPath);
    installParentTables(first);
    ensureCrystallizationEventTable(first);
    const created = insertCrystallizationEvent(first, {
      trigger: 'user_explicit',
      evidence_brief: BRIEF
    });
    first.close();
    const reopened = openSqlite(dbPath);
    dbs.push(reopened);
    ensureCrystallizationEventTable(reopened);
    expect(getCrystallizationEvent(reopened, created.id)).toEqual(created);
    expect(listCrystallizationEvents(reopened)).toEqual([created]);
  });
});

describe('(a11y) validation error messages', () => {
  it('when a loop release id is not kebab-case, should throw a message explaining the format', () => {
    // given: an input with an invalid loop release id
    // when: insertion is attempted
    // then: the thrown error names the field and the kebab-case rule
    const db = makeDb();
    expect(() =>
      insertCrystallizationEvent(db, {
        trigger: 'user_explicit',
        evidence_brief: BRIEF,
        created_loop_release_id: 'Bad_Id'
      })
    ).toThrow(/loop_release_id must be kebab-case/);
    expect(listCrystallizationEvents(db)).toEqual([]);
  });

  it('when a brief section is missing, should name the missing key in the validation error', () => {
    // given: a brief payload that omits what_action
    // when: insertion is attempted
    // then: the Zod error mentions what_action
    const db = makeDb();
    const incomplete = { ...BRIEF } as Record<string, string>;
    delete incomplete['what_action'];
    expect(() =>
      insertCrystallizationEvent(db, {
        trigger: 'user_explicit',
        evidence_brief: incomplete as unknown as EvidenceBrief
      })
    ).toThrow(/what_action/);
  });
});
