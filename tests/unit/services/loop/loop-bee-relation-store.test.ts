// tests/unit/services/loop/loop-bee-relation-store.test.ts
//
// Low-level SQLite store for loop_bee_relation: insert/read/list by loop and
// by bee with optional role filters, role updates, removals, and the
// storage-level constraints from the migration SQL.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  ensureLoopBeeRelationTable,
  getLoopBeeRelation,
  insertLoopBeeRelation,
  listLoopBeeRelationsByBee,
  listLoopBeeRelationsByLoop,
  removeLoopBeeRelation,
  updateLoopBeeRelationRole
} from '~/src/services/loop/loop-bee-relation-store.js';
import type {
  LoopBeeRelation,
  LoopBeeRelationRole
} from '~/src/services/loop/loop-bee-relation-types.js';
import { openSqlite, type SqliteDatabase } from '~/src/services/sqlite/sqlite-driver.js';

declareDimensions(
  'tests/unit/services/loop/loop-bee-relation-store.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'low-level store returns rows or throws sqlite errors; no human-facing surface'
    }
  ]
);

let db: SqliteDatabase;
let bee1 = 0;
let bee2 = 0;
let bee3 = 0;

type RelationInput = Omit<LoopBeeRelation, 'id' | 'created_at'>;

function relation(overrides: Partial<RelationInput> = {}): RelationInput {
  return {
    loop_release_id: 'loop-a',
    bee_release_id: bee1,
    role: 'main',
    reason: 'primary bee',
    schema_version: 'peaks.loop-bee-relation/1',
    ...overrides
  };
}

function addBee(name: string): number {
  const info = db.prepare('INSERT INTO bee_release (bee_name) VALUES (?)').run(name);
  return Number(info.lastInsertRowid);
}

beforeEach(() => {
  db = openSqlite(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE loop_release (id TEXT PRIMARY KEY);
    CREATE TABLE bee_release (id INTEGER PRIMARY KEY AUTOINCREMENT, bee_name TEXT);
  `);
  ensureLoopBeeRelationTable(db);
  db.prepare('INSERT INTO loop_release (id) VALUES (?)').run('loop-a');
  db.prepare('INSERT INTO loop_release (id) VALUES (?)').run('loop-b');
  bee1 = addBee('bee-1');
  bee2 = addBee('bee-2');
  bee3 = addBee('bee-3');
});

afterEach(() => {
  db.close();
});

describe('(behavior) the store inserts, reads, lists and updates relations', () => {
  it('when a valid relation is inserted, should return the persisted row with id and timestamp', () => {
    // given: a valid relation payload
    // when: insertLoopBeeRelation runs
    // then: the returned row has a positive id, current timestamp and matching fields
    const before = Date.now();
    const row = insertLoopBeeRelation(db, relation({ reason: 'main bee reason' }));
    expect(Number.isInteger(row.id)).toBe(true);
    expect(row.id).toBeGreaterThan(0);
    expect(row.loop_release_id).toBe('loop-a');
    expect(row.bee_release_id).toBe(bee1);
    expect(row.role).toBe('main');
    expect(row.reason).toBe('main bee reason');
    expect(row.schema_version).toBe('peaks.loop-bee-relation/1');
    expect(Date.parse(row.created_at)).toBeGreaterThanOrEqual(before);
    expect(new Date(row.created_at).toISOString()).toBe(row.created_at);
  });

  it('when a row exists or is absent, should get by id or return undefined', () => {
    // given: one inserted relation and a nonexistent id
    // when: getLoopBeeRelation is called for both
    // then: the existing row is returned and the absent one yields undefined
    const inserted = insertLoopBeeRelation(db, relation());
    expect(getLoopBeeRelation(db, inserted.id)).toEqual(inserted);
    expect(getLoopBeeRelation(db, 999999)).toBeUndefined();
  });

  it('when listing by loop or by bee, should filter by optional role in id order', () => {
    // given: two relations on loop-a and a third on loop-b sharing bee-1
    // when: each list query runs with and without a role filter
    // then: results are ordered by id and honour the role filter
    const one = insertLoopBeeRelation(db, relation({ role: 'main', bee_release_id: bee1 }));
    const two = insertLoopBeeRelation(db, relation({ role: 'supporting', bee_release_id: bee2 }));
    const three = insertLoopBeeRelation(db, {
      ...relation({ role: 'candidate', loop_release_id: 'loop-b', bee_release_id: bee1 })
    });
    expect(listLoopBeeRelationsByLoop(db, 'loop-a')).toEqual([one, two]);
    expect(listLoopBeeRelationsByLoop(db, 'loop-a', 'supporting')).toEqual([two]);
    expect(listLoopBeeRelationsByLoop(db, 'loop-a', 'candidate')).toEqual([]);
    expect(listLoopBeeRelationsByBee(db, bee1)).toEqual([one, three]);
    expect(listLoopBeeRelationsByBee(db, bee1, 'main')).toEqual([one]);
    expect(listLoopBeeRelationsByBee(db, bee1, 'supporting')).toEqual([]);
    expect(listLoopBeeRelationsByBee(db, bee2, 'supporting')).toEqual([two]);
  });

  it('when updating a role, should return the changed row or undefined when absent', () => {
    // given: an inserted relation and an id that does not exist
    // when: updateLoopBeeRelationRole is called on each
    // then: the existing row changes role and the missing id returns undefined
    const inserted = insertLoopBeeRelation(db, relation({ role: 'main' }));
    const updated = updateLoopBeeRelationRole(db, inserted.id, 'retired');
    expect(updated?.id).toBe(inserted.id);
    expect(updated?.role).toBe('retired');
    expect(getLoopBeeRelation(db, inserted.id)?.role).toBe('retired');
    expect(updateLoopBeeRelationRole(db, 999999, 'supporting')).toBeUndefined();
  });

  it('when removing a relation twice, should report true then false', () => {
    // given: one inserted relation
    // when: removeLoopBeeRelation runs twice for its id
    // then: the first removal is true, the second is false, and the row is gone
    const inserted = insertLoopBeeRelation(db, relation());
    expect(removeLoopBeeRelation(db, inserted.id)).toBe(true);
    expect(removeLoopBeeRelation(db, inserted.id)).toBe(false);
    expect(getLoopBeeRelation(db, inserted.id)).toBeUndefined();
  });

  it('when ensureLoopBeeRelationTable runs twice, should be idempotent', () => {
    // given: a database that already has the relation table
    // when: ensureLoopBeeRelationTable is applied again
    // then: no error is thrown and inserts still work
    expect(() => ensureLoopBeeRelationTable(db)).not.toThrow();
    const row = insertLoopBeeRelation(db, relation());
    expect(row.id).toBeGreaterThan(0);
  });
});

describe('(integration) sqlite constraints enforce relation integrity', () => {
  it('when the same loop and bee pair is inserted twice, should reject the duplicate', () => {
    // given: an existing (loop, bee) relation
    // when: the same pair is inserted with a different role
    // then: the UNIQUE constraint rejects the second insert
    insertLoopBeeRelation(db, relation({ role: 'main' }));
    expect(() => insertLoopBeeRelation(db, relation({ role: 'supporting' }))).toThrow(/UNIQUE/);
    expect(listLoopBeeRelationsByLoop(db, 'loop-a')).toHaveLength(1);
  });

  it('when a second main bee is inserted for one loop, should reject via the partial index', () => {
    // given: loop-a already has a main bee
    // when: a second main relation is inserted for loop-a with another bee
    // then: the partial unique index rejects it while supporting bees remain allowed
    insertLoopBeeRelation(db, relation({ role: 'main', bee_release_id: bee1 }));
    expect(() =>
      insertLoopBeeRelation(db, relation({ role: 'main', bee_release_id: bee2 }))
    ).toThrow(/UNIQUE/);
    const supporting = insertLoopBeeRelation(
      db,
      relation({ role: 'supporting', bee_release_id: bee2 })
    );
    expect(supporting.role).toBe('supporting');
  });

  it('when a foreign key target is missing, should reject the insert', () => {
    // given: a relation referencing an unknown bee id
    // when: insertLoopBeeRelation runs
    // then: the foreign key constraint rejects it
    expect(() => insertLoopBeeRelation(db, relation({ bee_release_id: 424242 }))).toThrow(
      /FOREIGN KEY/
    );
  });

  it('when role or schema_version is invalid, should reject via check constraints', () => {
    // given: a payload with an unknown role and one with a wrong schema version
    // when: both are inserted
    // then: each CHECK constraint rejects the write
    expect(() =>
      insertLoopBeeRelation(db, relation({ role: 'owner' as LoopBeeRelationRole }))
    ).toThrow(/CHECK/);
    expect(() =>
      insertLoopBeeRelation(
        db,
        relation({
          schema_version: 'peaks.loop-bee-relation/2' as 'peaks.loop-bee-relation/1'
        })
      )
    ).toThrow(/CHECK/);
  });

  it('when the parent loop is deleted, should cascade delete its relations', () => {
    // given: a relation attached to loop-a
    // when: loop-a is deleted from loop_release
    // then: the relation row is removed through ON DELETE CASCADE
    const inserted = insertLoopBeeRelation(db, relation({ bee_release_id: bee3 }));
    db.prepare('DELETE FROM loop_release WHERE id = ?').run('loop-a');
    expect(getLoopBeeRelation(db, inserted.id)).toBeUndefined();
  });
});

describe('(render) returned rows match the LoopBeeRelation shape', () => {
  it('when a row is returned, should expose exactly the seven persisted fields', () => {
    // given: an inserted relation
    // when: the returned object keys are inspected
    // then: it carries the seven LoopBeeRelation keys and serializes cleanly
    const row = insertLoopBeeRelation(db, relation({ bee_release_id: bee2 }));
    expect(Object.keys(row).sort()).toEqual([
      'bee_release_id',
      'created_at',
      'id',
      'loop_release_id',
      'reason',
      'role',
      'schema_version'
    ]);
    expect(JSON.parse(JSON.stringify(row))).toEqual(row);
  });
});
