// tests/unit/services/crystallization/crystallization-service-persist-tx.test.ts
//
// Transaction mapping and rollback for crystallization row writes, plus the
// persisted row shape and plain-language integrity messages.
//
// Dimensions: behavior, integration, render, a11y.

import { afterEach, describe, expect, it } from 'vitest';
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
import type { EvidenceBrief } from '../../../../src/services/crystallization/crystallization-types.js';
import {
  ensureCrystallizationEventTable,
  getCrystallizationEvent
} from '../../../../src/services/crystallization/crystallization-store.js';
import { openSqlite, type SqliteDatabase } from '../../../../src/services/sqlite/sqlite-driver.js';

declareDimensions(
  'tests/unit/services/crystallization/crystallization-service-persist-tx.test.ts',
  ['behavior', 'integration', 'render', 'a11y']
);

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

describe('(integration) executeCrystallization transaction mapping and rollback', () => {
  it('when all rows succeed, should commit and return the row ids', () => {
    // given: a valid input against a bootstrapped in-memory database
    // when: executeCrystallization runs
    // then: the committed event row is readable and the ids are returned
    const db = makeDb();
    const result = executeCrystallization(makeInput(db, makeOpts()));
    expect(result).toEqual({ beeReleaseId: 1, relationId: 1, eventPersistedId: EVENT_ID });
    expect(getCrystallizationEvent(db, EVENT_ID)?.created_bee_release_id).toBe(1);
  });

  it('when a plain Error is thrown mid-write, should wrap it as CRYSTALLIZATION_TX_FAILED and roll back', () => {
    // given: an insertLoopRelease that throws a plain Error
    // when: executeCrystallization runs
    // then: the error is wrapped with message and tx finding and no rows remain
    const db = makeDb();
    const opts = makeOpts({
      insertLoopRelease: (target, row) => {
        const release = row as { id: string };
        target.prepare('INSERT INTO loop_release (id) VALUES (?)').run(release.id);
        throw new Error('disk exploded');
      }
    });
    let caught: unknown;
    try {
      executeCrystallization(makeInput(db, opts));
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(CrystallizationIntegrityError);
    const integrity = caught as CrystallizationIntegrityError;
    expect(integrity.code).toBe('CRYSTALLIZATION_TX_FAILED');
    expect(integrity.message).toBe('crystallization transaction failed: disk exploded');
    expect(integrity.findings).toEqual([
      {
        path: 'tx',
        message: 'transaction rolled back; verify loop/bee ids are unique and FK targets exist'
      }
    ]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM loop_release').get()).toEqual({ n: 0 });
  });

  it('when a non-Error value is thrown mid-write, should stringify it in the failure message', () => {
    // given: an insertLoopRelease that throws a raw string
    // when: executeCrystallization runs
    // then: the wrapped message contains the stringified value
    const db = makeDb();
    const opts = makeOpts({
      insertLoopRelease: () => {
        throw 'raw sqlite failure';
      }
    });
    expect(() => executeCrystallization(makeInput(db, opts))).toThrow(
      'crystallization transaction failed: raw sqlite failure'
    );
  });

  it('when a CrystallizationIntegrityError escapes the transaction, should rethrow it unchanged', () => {
    // given: an insertLoopRelease throwing a domain integrity error
    // when: executeCrystallization runs
    // then: the same error instance reaches the caller
    const db = makeDb();
    const original = new CrystallizationIntegrityError('CRYSTALLIZATION_PRE_RUN', 'pre-run');
    const opts = makeOpts({
      insertLoopRelease: () => {
        throw original;
      }
    });
    let caught: unknown;
    try {
      executeCrystallization(makeInput(db, opts));
    } catch (err) {
      caught = err;
    }
    expect(caught).toBe(original);
  });

  it('when a BriefSectionError escapes the transaction, should rethrow it unchanged', () => {
    // given: an insertLoopRelease throwing a BriefSectionError
    // when: executeCrystallization runs
    // then: the same BriefSectionError instance reaches the caller
    const db = makeDb();
    const original = new BriefSectionError('brief missing');
    const opts = makeOpts({
      insertLoopRelease: () => {
        throw original;
      }
    });
    let caught: unknown;
    try {
      executeCrystallization(makeInput(db, opts));
    } catch (err) {
      caught = err;
    }
    expect(caught).toBe(original);
  });

  it('when a failure occurs after earlier inserts, should roll back loop, bee and manifest rows', () => {
    // given: a real relation insert that fails after loop and bee rows were written
    // when: executeCrystallization runs
    // then: every partial row is rolled back with the transaction
    const db = makeDb();
    const opts = makeOpts({
      insertLoopBeeRelation: () => {
        throw new Error('relation insert failed');
      }
    });
    expect(() => executeCrystallization(makeInput(db, opts))).toThrow(
      CrystallizationIntegrityError
    );
    expect(db.prepare('SELECT COUNT(*) AS n FROM loop_release').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM bee_release').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM bee_release_pointer').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM bee_manifest').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM crystallization_event').get()).toEqual({ n: 0 });
  });
});

describe('(render) persisted row shapes', () => {
  it('when writeCrystallizationRows returns, should expose exactly the three id fields', () => {
    // given: a minimal input
    // when: writeCrystallizationRows runs
    // then: the result object has only beeReleaseId, relationId and eventPersistedId
    const db = makeDb();
    const result = writeCrystallizationRows(makeInput(db, makeOpts()));
    expect(Object.keys(result).sort()).toEqual(['beeReleaseId', 'eventPersistedId', 'relationId']);
  });

  it('when insertCrystallizationEventRaw persists, should stamp the schema version into the row', () => {
    // given: a minimal event input
    // when: the raw row is inserted
    // then: the stored schema_version column is peaks.crystallization/1
    const db = makeDb();
    insertCrystallizationEventRaw(
      db,
      { trigger: 'user_explicit', evidence_brief: BRIEF },
      EVENT_ID,
      CREATED_AT
    );
    const raw = db
      .prepare('SELECT schema_version, lifecycle_status FROM crystallization_event WHERE id = ?')
      .get(EVENT_ID);
    expect(raw).toEqual({
      schema_version: 'peaks.crystallization/1',
      lifecycle_status: 'candidate'
    });
  });
});

describe('(a11y) integrity error messages', () => {
  it('when a brief is invalid, should explain that the four required sections are needed', () => {
    // given: a brief missing why_it_matters
    // when: parseEvidenceBrief validates it
    // then: the thrown message names all four sections and the spec rule
    const incomplete = { ...BRIEF } as Record<string, string>;
    delete incomplete['why_it_matters'];
    expect(() => parseEvidenceBrief(incomplete as unknown as EvidenceBrief)).toThrow(
      /evidence_brief is missing at least one of the 4 required sections/
    );
  });

  it('when a transaction fails, should tell the operator to verify ids and foreign keys', () => {
    // given: a failing transaction
    // when: executeCrystallization catches the failure
    // then: the tx finding gives the operator a concrete next check
    const db = makeDb();
    const opts = makeOpts({
      insertLoopRelease: () => {
        throw new Error('constraint failed');
      }
    });
    let caught: CrystallizationIntegrityError | undefined;
    try {
      executeCrystallization(makeInput(db, opts));
    } catch (err) {
      caught = err as CrystallizationIntegrityError;
    }
    expect(caught?.findings[0]?.message).toContain('verify loop/bee ids are unique');
  });
});
