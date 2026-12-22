// tests/unit/services/crystallization/crystallization-service-persist.test.ts
//
// Row writers and transaction mapping for the crystallization flow: bee header,
// pointer, manifest stub, relation, event row, brief re-validation and failure
// translation with rollback.
//
// Dimensions: behavior, integration, render, a11y.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { BriefSectionError } from '../../../../src/services/crystallization/evidence-brief-builder.js';
import {
  CrystallizationIntegrityError,
  type BeeCrystallizeInputParsed,
  type CrystallizationOptions
} from '../../../../src/services/crystallization/crystallization-service-schemas.js';
import {
  executeCrystallization,
  insertCrystallizationEventRaw,
  parseEvidenceBrief,
  writeCrystallizationRows,
  type WriteCrystallizationRowsInput
} from '../../../../src/services/crystallization/crystallization-service-persist.js';
import {
  EvidenceBriefSchema,
  type CrystallizationEventInput,
  type EvidenceBrief
} from '../../../../src/services/crystallization/crystallization-types.js';
import {
  ensureCrystallizationEventTable,
  getCrystallizationEvent
} from '../../../../src/services/crystallization/crystallization-store.js';
import { openSqlite, type SqliteDatabase } from '../../../../src/services/sqlite/sqlite-driver.js';

declareDimensions('tests/unit/services/crystallization/crystallization-service-persist.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const BRIEF: EvidenceBrief = {
  what_happened: 'Ran the slice and reviewed the artifacts.',
  why_it_matters: 'The same guard prevented a regression twice.',
  what_learned: 'A complete brief keeps the promotion path honest.',
  what_action: 'Promote the guard into the shared skill.'
};

const EVENT_ID = 'crys-0123456789ab';
const CREATED_AT = '2026-01-02T03:04:05.000Z';

const dbs: SqliteDatabase[] = [];

function makeDb(): SqliteDatabase {
  const db = openSqlite(':memory:');
  db.exec(`
    CREATE TABLE loop_release (id TEXT PRIMARY KEY);
    CREATE TABLE bee_release (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bee_name TEXT NOT NULL,
      version TEXT NOT NULL,
      source TEXT NOT NULL,
      archived_at TEXT,
      archived_by TEXT,
      user_intent_raw TEXT,
      description TEXT NOT NULL,
      parent_version TEXT,
      changelog TEXT,
      shareable INTEGER NOT NULL,
      desktop_visible INTEGER NOT NULL
    );
    CREATE TABLE bee_release_pointer (
      bee_name TEXT PRIMARY KEY,
      latest_version TEXT NOT NULL,
      released_at TEXT NOT NULL
    );
    CREATE TABLE bee_manifest (
      release_id INTEGER PRIMARY KEY,
      schema_version TEXT NOT NULL,
      description TEXT NOT NULL,
      segments_json TEXT NOT NULL,
      entrypoint_preamble TEXT NOT NULL,
      promotion TEXT NOT NULL,
      min_cycles INTEGER,
      requires_human INTEGER NOT NULL,
      requires_smoke INTEGER NOT NULL,
      retire_on_misses INTEGER
    );
    CREATE TABLE loop_bee_relation (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      loop_release_id TEXT NOT NULL,
      bee_release_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      reason TEXT NOT NULL
    );
  `);
  ensureCrystallizationEventTable(db);
  dbs.push(db);
  return db;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (dbs.length > 0) dbs.pop()?.close();
});

const RELATION_SCHEMA = z.object({
  id: z.number().optional(),
  created_at: z.string().optional(),
  loop_release_id: z.string(),
  bee_release_id: z.number(),
  role: z.string(),
  reason: z.string().min(1)
});

function makeOpts(overrides: Partial<CrystallizationOptions> = {}): CrystallizationOptions {
  return {
    loopReleaseSchema: { parse: (input: unknown) => input },
    loopBeeRelationSchema:
      RELATION_SCHEMA as unknown as CrystallizationOptions['loopBeeRelationSchema'],
    insertLoopRelease: (db, row) => {
      const release = row as { id: string };
      db.prepare('INSERT INTO loop_release (id) VALUES (?)').run(release.id);
    },
    insertLoopBeeRelation: (db, row) => {
      const relation = row as {
        loop_release_id: string;
        bee_release_id: number;
        role: string;
        reason: string;
      };
      const info = db
        .prepare(
          'INSERT INTO loop_bee_relation (loop_release_id, bee_release_id, role, reason) VALUES (?, ?, ?, ?)'
        )
        .run(relation.loop_release_id, relation.bee_release_id, relation.role, relation.reason);
      return { id: Number(info.lastInsertRowid) };
    },
    ...overrides
  };
}

function beeRow(overrides: Partial<BeeCrystallizeInputParsed> = {}): BeeCrystallizeInputParsed {
  return {
    bee_name: 'demo-bee',
    version: '1.0.0',
    description: 'Demo bee description',
    ...overrides
  };
}

function makeInput(
  db: SqliteDatabase,
  opts: CrystallizationOptions,
  overrides: Partial<WriteCrystallizationRowsInput> = {}
): WriteCrystallizationRowsInput {
  return {
    db,
    opts,
    loopRow: { id: 'loop-one' },
    beeRow: beeRow(),
    relationInputShape: {
      loop_release_id: 'loop-one',
      role: 'main',
      reason: 'the main bee for this loop'
    },
    brief: BRIEF,
    eventId: EVENT_ID,
    eventCreatedAt: CREATED_AT,
    trigger: 'user_explicit',
    evidenceBullets: ['bullet one'],
    sourceTracePointers: ['trace-1'],
    evaluatorSummary: 'evaluators agreed',
    userDecisionSummary: 'user picked promote',
    ...overrides
  };
}

describe('(behavior) writeCrystallizationRows inserts every row', () => {
  it('when a minimal input is written, should persist bee header, pointer, manifest, relation and event', () => {
    // given: an empty in-memory database and a minimal crystallization input
    // when: writeCrystallizationRows runs
    // then: every row is written with defaults and the result carries the ids
    const db = makeDb();
    const opts = makeOpts();
    const result = writeCrystallizationRows(makeInput(db, opts));
    expect(result).toEqual({ beeReleaseId: 1, relationId: 1, eventPersistedId: EVENT_ID });
    const bee = db.prepare('SELECT * FROM bee_release WHERE id = 1').get() as Record<
      string,
      unknown
    >;
    expect(bee).toMatchObject({
      bee_name: 'demo-bee',
      version: '1.0.0',
      source: 'user',
      archived_at: CREATED_AT,
      archived_by: 'llm',
      user_intent_raw: null,
      description: 'Demo bee description',
      parent_version: null,
      changelog: null,
      shareable: 1,
      desktop_visible: 1
    });
    const pointer = db.prepare('SELECT * FROM bee_release_pointer').get() as Record<
      string,
      unknown
    >;
    expect(pointer).toEqual({
      bee_name: 'demo-bee',
      latest_version: '1.0.0',
      released_at: CREATED_AT
    });
    const manifest = db.prepare('SELECT * FROM bee_manifest').get() as Record<string, unknown>;
    expect(manifest).toEqual({
      release_id: 1,
      schema_version: 'peaks.bee/1',
      description: 'Demo bee description',
      segments_json: '[]',
      entrypoint_preamble: '',
      promotion: 'candidate',
      min_cycles: null,
      requires_human: 0,
      requires_smoke: 0,
      retire_on_misses: null
    });
    const relation = db.prepare('SELECT * FROM loop_bee_relation').get() as Record<string, unknown>;
    expect(relation).toMatchObject({
      loop_release_id: 'loop-one',
      bee_release_id: 1,
      role: 'main',
      reason: 'the main bee for this loop'
    });
    const event = getCrystallizationEvent(db, EVENT_ID);
    expect(event).toMatchObject({
      id: EVENT_ID,
      trigger: 'user_explicit',
      evidence_brief: BRIEF,
      evidence_bullets: ['bullet one'],
      source_trace_pointers: ['trace-1'],
      evaluator_summary: 'evaluators agreed',
      user_decision_summary: 'user picked promote',
      created_loop_release_id: 'loop-one',
      created_bee_release_id: 1,
      lifecycle_status: 'candidate',
      created_at: CREATED_AT
    });
    expect(event?.updated_loop_release_id).toBeUndefined();
    expect(event?.updated_bee_release_id).toBeUndefined();
  });

  it('when the bee input carries optional metadata, should persist those values', () => {
    // given: a bee row with intent, parent version and changelog
    // when: the rows are written
    // then: the bee header stores all three optional columns
    const db = makeDb();
    const opts = makeOpts();
    const result = writeCrystallizationRows(
      makeInput(db, opts, {
        beeRow: beeRow({
          user_intent_raw: 'make it durable',
          parent_version: '0.9.0',
          changelog: 'changed the guard'
        })
      })
    );
    const bee = db
      .prepare('SELECT * FROM bee_release WHERE id = ?')
      .get(result.beeReleaseId) as Record<string, unknown>;
    expect(bee['user_intent_raw']).toBe('make it durable');
    expect(bee['parent_version']).toBe('0.9.0');
    expect(bee['changelog']).toBe('changed the guard');
  });

  it('when the relation fails schema validation, should reject before writing the event', () => {
    // given: a relation reason the injected schema refuses
    // when: writeCrystallizationRows runs
    // then: a ZodError escapes and the event table stays empty
    const db = makeDb();
    const opts = makeOpts();
    const input = makeInput(db, opts, {
      relationInputShape: { loop_release_id: 'loop-one', role: 'main', reason: '' }
    });
    expect(() => writeCrystallizationRows(input)).toThrow(z.ZodError);
    expect(db.prepare('SELECT COUNT(*) AS n FROM crystallization_event').get()).toEqual({ n: 0 });
  });
});

describe('(behavior) insertCrystallizationEventRaw', () => {
  it('when all optional pointers are supplied, should persist and return the full event', () => {
    // given: parent loop and bee rows plus a complete event input
    // when: insertCrystallizationEventRaw writes the row
    // then: the returned row round-trips with every optional pointer set
    const db = makeDb();
    db.prepare('INSERT INTO loop_release (id) VALUES (?)').run('loop-created');
    db.prepare('INSERT INTO loop_release (id) VALUES (?)').run('loop-updated');
    db.prepare(
      `INSERT INTO bee_release (id, bee_name, version, source, description, shareable, desktop_visible)
       VALUES (5, 'bee-five', '1.0.0', 'user', 'desc', 1, 1)`
    ).run();
    db.prepare(
      `INSERT INTO bee_release (id, bee_name, version, source, description, shareable, desktop_visible)
       VALUES (6, 'bee-six', '1.0.0', 'user', 'desc', 1, 1)`
    ).run();
    const row = insertCrystallizationEventRaw(
      db,
      {
        trigger: 'llm_suggested',
        evidence_brief: BRIEF,
        evidence_bullets: ['b'],
        source_trace_pointers: ['t'],
        evaluator_summary: 'eval',
        user_decision_summary: 'dec',
        created_loop_release_id: 'loop-created',
        updated_loop_release_id: 'loop-updated',
        created_bee_release_id: 5,
        updated_bee_release_id: 6,
        lifecycle_status: 'stable'
      },
      EVENT_ID,
      CREATED_AT
    );
    expect(row).toMatchObject({
      id: EVENT_ID,
      trigger: 'llm_suggested',
      created_loop_release_id: 'loop-created',
      updated_loop_release_id: 'loop-updated',
      created_bee_release_id: 5,
      updated_bee_release_id: 6,
      lifecycle_status: 'stable',
      schema_version: 'peaks.crystallization/1',
      created_at: CREATED_AT
    });
    expect(getCrystallizationEvent(db, EVENT_ID)).toEqual(row);
  });

  it('when optional pointers are omitted, should persist nulls and return undefined pointers', () => {
    // given: a minimal event input with no loop or bee pointers
    // when: insertCrystallizationEventRaw writes the row
    // then: the database stores nulls and the parsed row omits the pointers
    const db = makeDb();
    const row = insertCrystallizationEventRaw(
      db,
      { trigger: 'user_explicit', evidence_brief: BRIEF },
      EVENT_ID,
      CREATED_AT
    );
    expect(row.created_loop_release_id).toBeUndefined();
    expect(row.updated_loop_release_id).toBeUndefined();
    expect(row.created_bee_release_id).toBeUndefined();
    expect(row.updated_bee_release_id).toBeUndefined();
    const raw = db
      .prepare('SELECT * FROM crystallization_event WHERE id = ?')
      .get(EVENT_ID) as Record<string, unknown>;
    expect(raw['created_loop_release_id']).toBeNull();
    expect(raw['updated_bee_release_id']).toBeNull();
  });

  it('when the event id does not match the schema pattern, should throw ZodError before writing', () => {
    // given: a malformed event id and a minimal input
    // when: insertCrystallizationEventRaw is called
    // then: schema parsing throws and no event row exists
    const db = makeDb();
    expect(() =>
      insertCrystallizationEventRaw(
        db,
        { trigger: 'user_explicit', evidence_brief: BRIEF },
        'bad-id',
        CREATED_AT
      )
    ).toThrow(z.ZodError);
    expect(db.prepare('SELECT COUNT(*) AS n FROM crystallization_event').get()).toEqual({ n: 0 });
  });
});

describe('(behavior) parseEvidenceBrief', () => {
  it('when the brief has all four sections, should return it unchanged', () => {
    // given: a complete four-section brief
    // when: parseEvidenceBrief validates it
    // then: the same object is returned
    expect(parseEvidenceBrief(BRIEF)).toBe(BRIEF);
  });

  it('when a section is empty, should throw CrystallizationIntegrityError with section findings', () => {
    // given: a brief whose what_action is an empty string
    // when: parseEvidenceBrief validates it
    // then: the error code is MISSING_BRIEF_SECTION and the finding names what_action
    const bad = { ...BRIEF, what_action: '' } as EvidenceBrief;
    let caught: unknown;
    try {
      parseEvidenceBrief(bad);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(CrystallizationIntegrityError);
    const integrity = caught as CrystallizationIntegrityError;
    expect(integrity.code).toBe('MISSING_BRIEF_SECTION');
    expect(integrity.message).toContain('spec §4.7 / RL-7');
    expect(integrity.findings[0]?.path).toBe('what_action');
    expect(integrity.findings.some((finding) => finding.path === 'what_action')).toBe(true);
  });

  it('when the schema throws a BriefSectionError, should wrap its findings in CrystallizationIntegrityError', () => {
    // given: the schema parse spied to throw a BriefSectionError with custom findings
    // when: parseEvidenceBrief runs
    // then: the BriefSectionError findings are forwarded
    vi.spyOn(EvidenceBriefSchema, 'parse').mockImplementation(() => {
      throw new BriefSectionError('missing section', [{ path: 'why_it_matters', message: 'm' }]);
    });
    let caught: unknown;
    try {
      parseEvidenceBrief(BRIEF);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(CrystallizationIntegrityError);
    expect((caught as CrystallizationIntegrityError).findings).toEqual([
      { path: 'why_it_matters', message: 'm' }
    ]);
  });

  it('when the schema throws an unexpected error, should rethrow it unchanged', () => {
    // given: the schema parse spied to throw a plain Error
    // when: parseEvidenceBrief runs
    // then: that exact error escapes unchanged
    const boom = new Error('unexpected failure');
    vi.spyOn(EvidenceBriefSchema, 'parse').mockImplementation(() => {
      throw boom;
    });
    expect(() => parseEvidenceBrief(BRIEF)).toThrow(boom);
  });
});
