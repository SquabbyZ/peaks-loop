// tests/unit/services/loop/loop-bee-relation-service.test.ts
//
// The service layer over loop_bee_relation: Zod validation, target prechecks
// (missing/retired loop, missing bee), create/read/list/update/remove through a
// real in-memory SQLite database, constraint mapping on create and updateRole,
// forged-database branches (foreign-key re-check, non-Error unique errors,
// missing-row update fallback, unexpected rethrow) and the integrity error shape.
//
// Dimensions: behavior (service outcomes), integration (real SQLite engine),
// render (error/row shape), a11y (operator-facing messages).

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  LoopBeeRelationIntegrityError,
  LoopBeeRelationService,
  isZodError
} from '../../../../src/services/loop/loop-bee-relation-service.js';
import type {
  LoopBeeRelationInput,
  LoopBeeRelationRole
} from '../../../../src/services/loop/loop-bee-relation-types.js';
import { openSqlite, type SqliteDatabase } from '../../../../src/services/sqlite/sqlite-driver.js';

declareDimensions('tests/unit/services/loop/loop-bee-relation-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

let db: SqliteDatabase;
let service: LoopBeeRelationService;
let bee1 = 0;
let bee2 = 0;
let bee3 = 0;

function input(overrides: Partial<LoopBeeRelationInput> = {}): LoopBeeRelationInput {
  return {
    loop_release_id: 'loop-a',
    bee_release_id: bee1,
    role: 'main',
    reason: 'primary bee reason',
    ...overrides
  };
}

function captured(work: () => unknown): unknown {
  try {
    work();
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to throw');
}

function addBee(name: string): number {
  const info = db.prepare('INSERT INTO bee_release (bee_name) VALUES (?)').run(name);
  return Number(info.lastInsertRowid);
}

beforeEach(() => {
  db = openSqlite(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE loop_release (id TEXT PRIMARY KEY, lifecycle_status TEXT NOT NULL);
    CREATE TABLE bee_release (id INTEGER PRIMARY KEY AUTOINCREMENT, bee_name TEXT);
  `);
  db.prepare('INSERT INTO loop_release (id, lifecycle_status) VALUES (?, ?)').run(
    'loop-a',
    'candidate'
  );
  db.prepare('INSERT INTO loop_release (id, lifecycle_status) VALUES (?, ?)').run(
    'loop-b',
    'candidate'
  );
  db.prepare('INSERT INTO loop_release (id, lifecycle_status) VALUES (?, ?)').run(
    'loop-retired',
    'retired'
  );
  bee1 = addBee('bee-1');
  bee2 = addBee('bee-2');
  bee3 = addBee('bee-3');
  service = new LoopBeeRelationService(db);
});

afterEach(() => {
  db.close();
});

describe('(behavior) create validates input and target rows', () => {
  it('when input fails the schema, should throw a ZodError recognised by isZodError', () => {
    // given: inputs with an invalid loop id, zero bee, unknown role and blank reason
    // when: service.create parses each
    // then: every call throws a ZodError and isZodError distinguishes it from other values
    const invalid: LoopBeeRelationInput[] = [
      input({ loop_release_id: 'Bad_ID' }),
      input({ bee_release_id: 0 }),
      input({ role: 'owner' as unknown as LoopBeeRelationRole }),
      input({ reason: '   ' })
    ];
    for (const candidate of invalid) {
      const error = captured(() => service.create(candidate));
      expect(error).toBeInstanceOf(Error);
      expect(isZodError(error)).toBe(true);
    }
    expect(isZodError(new Error('plain'))).toBe(false);
    expect(isZodError(null)).toBe(false);
    expect(isZodError('zod')).toBe(false);
  });

  it('when the loop row is absent, should throw FK_LOOP_NOT_FOUND with findings', () => {
    // given: a loop id that does not exist
    // when: service.create runs
    // then: the friendly error names the missing row and the loop_release_id path
    const error = captured(() =>
      service.create(input({ loop_release_id: 'loop-missing' }))
    ) as LoopBeeRelationIntegrityError;
    expect(error).toBeInstanceOf(LoopBeeRelationIntegrityError);
    expect(error.code).toBe('FK_LOOP_NOT_FOUND');
    expect(error.message).toContain("loop_release row 'loop-missing' does not exist");
    expect(error.findings).toEqual([
      { path: 'loop_release_id', message: 'loop_release row not found' }
    ]);
  });

  it('when the loop row is retired, should throw LOOP_RETIRED with findings', () => {
    // given: a retired loop and an existing bee
    // when: service.create runs
    // then: retirement severs new relations with a named finding
    const error = captured(() =>
      service.create(input({ loop_release_id: 'loop-retired' }))
    ) as LoopBeeRelationIntegrityError;
    expect(error.code).toBe('LOOP_RETIRED');
    expect(error.message).toBe("cannot relate bee to retired loop 'loop-retired'");
    expect(error.findings).toEqual([
      {
        path: 'loop_release_id',
        message: "loop_release.lifecycle_status is 'retired'; retirement severs new relations"
      }
    ]);
  });

  it('when the bee row is absent, should throw FK_BEE_NOT_FOUND with findings', () => {
    // given: a bee id that does not exist
    // when: service.create runs
    // then: the friendly error names the missing bee row
    const error = captured(() =>
      service.create(input({ bee_release_id: 424242 }))
    ) as LoopBeeRelationIntegrityError;
    expect(error.code).toBe('FK_BEE_NOT_FOUND');
    expect(error.message).toContain('bee_release row 424242 does not exist');
    expect(error.findings).toEqual([
      { path: 'bee_release_id', message: 'bee_release row not found' }
    ]);
  });

  it('when targets exist, should create, read, list with filters, update role and remove', () => {
    // given: three relations across two loops and two bees
    // when: the service API is exercised
    // then: rows round-trip with filtering, role updates and removals
    const main = service.create(input());
    const supporting = service.create(input({ bee_release_id: bee2, role: 'supporting' }));
    const candidate = service.create(
      input({ loop_release_id: 'loop-b', bee_release_id: bee1, role: 'candidate' })
    );
    expect(main.id).toBeGreaterThan(0);
    expect(main.schema_version).toBe('peaks.loop-bee-relation/1');
    expect(new Date(main.created_at).toISOString()).toBe(main.created_at);
    expect(service.read(main.id)).toEqual(main);
    expect(service.read(999999)).toBeUndefined();
    expect(service.listByLoop({ loop_release_id: 'loop-a' })).toEqual([main, supporting]);
    expect(service.listByLoop({ loop_release_id: 'loop-a', role: 'main' })).toEqual([main]);
    expect(service.listByLoop({ loop_release_id: 'loop-a', role: 'candidate' })).toEqual([]);
    expect(service.listByBee({ bee_release_id: bee1 })).toEqual([main, candidate]);
    expect(service.listByBee({ bee_release_id: bee1, role: 'main' })).toEqual([main]);
    expect(service.listByBee({ bee_release_id: bee2, role: 'supporting' })).toEqual([supporting]);
    const updated = service.updateRole(supporting.id, 'candidate');
    expect(updated?.role).toBe('candidate');
    expect(service.updateRole(999999, 'retired')).toBeUndefined();
    expect(service.listByBee({ bee_release_id: bee3 })).toEqual([]);
    expect(service.remove(main.id)).toBe(true);
    expect(service.remove(main.id)).toBe(false);
    expect(service.read(main.id)).toBeUndefined();
  });
});

describe('(behavior) real SQLite constraints map to friendly codes', () => {
  it('when the same loop and bee pair is inserted twice, should map to DUP_RELATION', () => {
    // given: an existing main relation
    // when: a supporting relation for the same loop and bee is created
    // then: the composite unique violation maps to DUP_RELATION
    const main = service.create(input());
    const error = captured(() =>
      service.create(input({ role: 'supporting' }))
    ) as LoopBeeRelationIntegrityError;
    expect(error.code).toBe('DUP_RELATION');
    expect(error.message).toBe(
      `relation between loop 'loop-a' and bee ${main.bee_release_id} already exists`
    );
    expect(error.findings).toEqual([
      { path: 'loop_release_id,bee_release_id', message: 'duplicate relation' }
    ]);
  });

  it('when a second main bee is inserted, should map to TWO_MAIN_BEES', () => {
    // given: loop-a already has a main relation
    // when: another bee is created as main for loop-a
    // then: the partial unique violation maps to TWO_MAIN_BEES
    service.create(input());
    const error = captured(() =>
      service.create(input({ bee_release_id: bee2, role: 'main' }))
    ) as LoopBeeRelationIntegrityError;
    expect(error.code).toBe('TWO_MAIN_BEES');
    expect(error.message).toBe("loop 'loop-a' already has a main bee");
    expect(error.findings).toEqual([
      {
        path: 'role',
        message: 'at most one main bee per loop; promote / retire the existing main first'
      }
    ]);
  });

  it('when updateRole promotes a second main, should map to TWO_MAIN_BEES and leave the role unchanged', () => {
    // given: loop-a with a main and a supporting relation
    // when: the supporting relation is updated to main
    // then: the friendly error names the loop and the row stays supporting
    service.create(input());
    const supporting = service.create(input({ bee_release_id: bee2, role: 'supporting' }));
    const error = captured(() =>
      service.updateRole(supporting.id, 'main')
    ) as LoopBeeRelationIntegrityError;
    expect(error.code).toBe('TWO_MAIN_BEES');
    expect(error.message).toBe("loop 'loop-a' already has a main bee");
    expect(error.findings).toEqual([{ path: 'role', message: 'at most one main bee per loop' }]);
    expect(service.read(supporting.id)?.role).toBe('supporting');
  });

  it('when updateRole hits a non-unique database error, should rethrow it unchanged', () => {
    // given: an existing relation and an invalid role that trips the CHECK constraint
    // when: updateRole runs with a forged role
    // then: the raw database error escapes rather than becoming TWO_MAIN_BEES
    const row = service.create(input({ role: 'supporting' }));
    const error = captured(() =>
      service.updateRole(row.id, 'owner' as unknown as LoopBeeRelationRole)
    );
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).toMatch(/CHECK constraint failed/i);
  });
});

type FakeDbOptions = {
  readonly insertError?: unknown;
  readonly updateError?: unknown;
  readonly existingRow?: unknown;
  readonly loopStill?: unknown;
};

function fakeDb(options: FakeDbOptions = {}): SqliteDatabase {
  const database = {
    exec: () => undefined,
    prepare: (sql: string) => ({
      get: () => {
        if (sql.includes('lifecycle_status')) return { lifecycle_status: 'candidate' };
        if (sql.includes('SELECT id FROM bee_release')) return { id: 1 };
        if (sql.includes('SELECT 1 FROM loop_release')) {
          return 'loopStill' in options ? options.loopStill : { 1: 1 };
        }
        if (sql.includes('SELECT * FROM loop_bee_relation')) {
          return 'existingRow' in options ? options.existingRow : undefined;
        }
        return undefined;
      },
      run: () => {
        if (sql.includes('INSERT INTO loop_bee_relation') && 'insertError' in options) {
          throw options.insertError;
        }
        if (sql.includes('UPDATE loop_bee_relation') && 'updateError' in options) {
          throw options.updateError;
        }
        return { lastInsertRowid: 7, changes: 1 };
      }
    })
  };
  return database as unknown as SqliteDatabase;
}

describe('(behavior) forged storage failures still map or rethrow correctly', () => {
  it('when a foreign-key failure follows the prechecks, should re-check the loop row to pick the code', () => {
    // given: forged insert foreign-key errors with the loop row absent and present
    // when: create runs for each
    // then: absent loop maps to FK_LOOP_NOT_FOUND and present loop maps to FK_BEE_NOT_FOUND
    const fkError = Object.assign(new Error('FOREIGN KEY constraint failed'), {
      code: 'SQLITE_CONSTRAINT_FOREIGNKEY'
    });
    const missingLoop = new LoopBeeRelationService(
      fakeDb({ insertError: fkError, loopStill: undefined })
    );
    const missingLoopError = captured(() =>
      missingLoop.create(input())
    ) as LoopBeeRelationIntegrityError;
    expect(missingLoopError.code).toBe('FK_LOOP_NOT_FOUND');
    expect(missingLoopError.findings).toEqual([
      { path: 'loop_release_id', message: 'FK violation' }
    ]);
    const missingBee = new LoopBeeRelationService(
      fakeDb({ insertError: fkError, loopStill: { 1: 1 } })
    );
    const missingBeeError = captured(() =>
      missingBee.create(input())
    ) as LoopBeeRelationIntegrityError;
    expect(missingBeeError.code).toBe('FK_BEE_NOT_FOUND');
    expect(missingBeeError.findings).toEqual([{ path: 'bee_release_id', message: 'FK violation' }]);
  });

  it('when a non-Error unique failure is thrown, should map by stringifying the message', () => {
    // given: unique-shaped objects that stringify with and without the bee column
    // when: create runs for each forged database
    // then: the bee-naming one maps to DUP_RELATION and the other to TWO_MAIN_BEES
    const dup = {
      code: 'SQLITE_CONSTRAINT_UNIQUE',
      toString: () => 'UNIQUE constraint failed: loop_bee_relation.bee_release_id'
    };
    const dupService = new LoopBeeRelationService(fakeDb({ insertError: dup }));
    expect((captured(() => dupService.create(input())) as LoopBeeRelationIntegrityError).code).toBe(
      'DUP_RELATION'
    );
    const main = {
      code: 'SQLITE_CONSTRAINT_UNIQUE',
      toString: () => 'UNIQUE constraint failed: loop_bee_relation.loop_release_id'
    };
    const mainService = new LoopBeeRelationService(fakeDb({ insertError: main }));
    expect(
      (captured(() => mainService.create(input())) as LoopBeeRelationIntegrityError).code
    ).toBe('TWO_MAIN_BEES');
  });

  it('when create hits an unexpected storage error, should rethrow the same value', () => {
    // given: forged inserts throwing an Error and a raw string
    // when: create runs for each
    // then: the identical thrown value escapes untouched
    const boom = new Error('disk I/O error');
    const errorService = new LoopBeeRelationService(fakeDb({ insertError: boom }));
    expect(captured(() => errorService.create(input()))).toBe(boom);
    const rawService = new LoopBeeRelationService(fakeDb({ insertError: 'plain failure' }));
    expect(captured(() => rawService.create(input()))).toBe('plain failure');
  });

  it('when updateRole fails unique but the row cannot be re-read, should name <unknown>', () => {
    // given: a forged database whose UPDATE throws unique and whose SELECT returns nothing
    // when: updateRole runs
    // then: the friendly error names '<unknown>' instead of crashing
    const uniqueError = Object.assign(new Error('UNIQUE constraint failed'), {
      code: 'SQLITE_CONSTRAINT_UNIQUE'
    });
    const forged = new LoopBeeRelationService(
      fakeDb({ updateError: uniqueError, existingRow: undefined })
    );
    const error = captured(() => forged.updateRole(42, 'main')) as LoopBeeRelationIntegrityError;
    expect(error.code).toBe('TWO_MAIN_BEES');
    expect(error.message).toBe("loop '<unknown>' already has a main bee");
  });

  it('when integrity errors are constructed, should default findings to empty and keep supplied ones', () => {
    // given: constructions with and without findings
    // when: the error objects are inspected
    // then: name, code, message and findings are preserved with an empty default
    const plain = new LoopBeeRelationIntegrityError('LOOP_RETIRED', 'retired');
    expect(plain.name).toBe('LoopBeeRelationIntegrityError');
    expect(plain.code).toBe('LOOP_RETIRED');
    expect(plain.message).toBe('retired');
    expect(plain.findings).toEqual([]);
    const supplied = [{ path: 'role', message: 'nope' }];
    const detailed = new LoopBeeRelationIntegrityError('DUP_RELATION', 'dup', supplied);
    expect(detailed.findings).toBe(supplied);
  });
});
