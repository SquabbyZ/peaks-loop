// tests/unit/services/db-check/db-check-rules-schema.test.ts
//
// DB001–DB009 naming and integrity rules over the parsed schema model: both
// sides of each rule, the exported lookup helpers, and the published rule order.
//
// Dimensions:
//   - behavior:    each rule's violation and clean-side outcomes plus helpers
//   - render:      the violation shape (ruleId, file, message, suggestion)
//   - integration: OMITTED — pure functions over an in-memory model
//   - a11y:        OMITTED — suggestion text is asserted in behavior

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  BOOLEAN_NAME,
  BOOLEAN_TYPES,
  EXEMPT_FROM_TIMESTAMPS,
  JSON_NAME,
  LEDGER_NAME,
  MONEY,
  TEXT_TYPES,
  checkText,
  columnNames,
  isForeignKeyColumn,
  isSnakePlural,
  primaryKeySet,
  runNamingRules,
  singular,
  type SchemaModel,
  type StaticRuleContext
} from '../../../../src/services/db-check/db-check-rules-schema.js';
import type {
  ParsedColumn,
  ParsedForeignKey,
  ParsedIndex,
  ParsedTable
} from '../../../../src/services/db-check/db-check-sql-types.js';
import type { DbCheckViolation } from '../../../../src/services/db-check/db-check-types.js';

declareDimensions(
  'tests/unit/services/db-check/db-check-rules-schema.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'pure functions over an in-memory model' },
    { dim: 'a11y', reason: 'violation text is asserted in the behavior and render scenarios' }
  ]
);

const SOURCE = 'migrations/0001_init.sql';

function column(overrides: Partial<ParsedColumn> = {}): ParsedColumn {
  return {
    name: 'id',
    typeText: 'INTEGER',
    baseType: 'INTEGER',
    declaredLength: null,
    notNull: true,
    primaryKey: true,
    unique: false,
    checkExpressions: [],
    reference: null,
    nullableReason: false,
    ...overrides
  };
}

function foreignKey(
  columns: string[],
  referenceTable: string,
  onDelete: string | null = 'RESTRICT'
): ParsedForeignKey {
  return {
    name: null,
    columns,
    reference: { table: referenceTable, columns: ['id'], onDelete }
  };
}

function table(overrides: Partial<ParsedTable> = {}): ParsedTable {
  return {
    name: 'users',
    columns: [column()],
    foreignKeys: [],
    primaryKeyColumns: ['id'],
    uniqueConstraints: [],
    checkConstraints: [],
    ...overrides
  };
}

function index(overrides: Partial<ParsedIndex> = {}): ParsedIndex {
  return {
    name: 'idx_users_email',
    table: 'users',
    unique: false,
    columns: ['email'],
    where: null,
    ...overrides
  };
}

function model(tables: ParsedTable[], indexes: ParsedIndex[] = []): SchemaModel {
  return { tables, indexes, statements: [] };
}

function ctxOf(m: SchemaModel): StaticRuleContext {
  return { model: m, sourceFile: SOURCE };
}

function rulesOf(m: SchemaModel, ruleId: string): DbCheckViolation[] {
  return runNamingRules(ctxOf(m)).filter((violation) => violation.ruleId === ruleId);
}

describe('Scenario: behavior — exported lookup helpers', () => {
  it('when table names are singularized, should strip a trailing s or leave the name alone', () => {
    // given: plural and non-plural names including a single character
    // when: singular runs over each
    // then: only a trailing s is removed
    expect(singular('users')).toBe('user');
    expect(singular('categories')).toBe('categorie');
    expect(singular('audit')).toBe('audit');
    expect(singular('s')).toBe('');
  });
  it('when a name is tested for snake_case plural, should require lowercase, length and suffix', () => {
    // given: valid snake plurals and near-miss spellings
    // when: isSnakePlural judges each
    // then: only lower snake names longer than one character ending in s pass
    expect(isSnakePlural('users')).toBe(true);
    expect(isSnakePlural('user_profiles')).toBe(true);
    expect(isSnakePlural('Users')).toBe(false);
    expect(isSnakePlural('user')).toBe(false);
    expect(isSnakePlural('s')).toBe(false);
    expect(isSnakePlural('user__items')).toBe(false);
    expect(isSnakePlural('user-items')).toBe(false);
    expect(isSnakePlural('_users')).toBe(false);
  });
  it('when a table is inspected, should expose its column names, key set, check text and FK columns', () => {
    // given: a table with two columns, a primary key and one declared foreign key
    // when: each helper reads it
    // then: names, keys, joined checks and FK membership are returned
    const t = table({
      columns: [
        column({ name: 'id', checkExpressions: ['id > 0'] }),
        column({ name: 'owner_id', checkExpressions: ['owner_id > 0', 'owner_id < 99'] })
      ],
      foreignKeys: [foreignKey(['owner_id'], 'users')]
    });
    expect([...columnNames(t)]).toEqual(['id', 'owner_id']);
    expect([...primaryKeySet(t)]).toEqual(['id']);
    expect(checkText(t.columns[1] as ParsedColumn)).toBe('owner_id > 0 owner_id < 99');
    expect(checkText(column({ checkExpressions: [] }))).toBe('');
    expect(isForeignKeyColumn(t, 'owner_id')).toBe(true);
    expect(isForeignKeyColumn(t, 'id')).toBe(false);
  });
  it('when rule vocabulary constants are read, should expose the documented patterns and sets', () => {
    // given: the exported rule tables
    // when: their members are probed
    // then: each matches its documented family
    expect(MONEY.test('order_amount_cents')).toBe(true);
    expect(BOOLEAN_NAME.test('is_active')).toBe(true);
    expect(BOOLEAN_NAME.test('published_enabled')).toBe(true);
    expect(BOOLEAN_TYPES.has('BOOL')).toBe(true);
    expect(JSON_NAME.test('payload')).toBe(true);
    expect(JSON_NAME.test('extra_json')).toBe(true);
    expect(TEXT_TYPES.has('VARCHAR')).toBe(true);
    expect(LEDGER_NAME.test('audit_log')).toBe(true);
    expect(LEDGER_NAME.test('order_entries')).toBe(true);
    expect(EXEMPT_FROM_TIMESTAMPS.has('schema_migrations')).toBe(true);
  });
});

describe('Scenario: behavior — a fully-conforming model reports nothing', () => {
  it('when every table obeys the naming and integrity rules, should return no violations', () => {
    // given: a clean schema using an indexed, explicit FK and enumerated status check
    // when: all naming rules run
    // then: the result is empty
    const orders = table({
      name: 'orders',
      columns: [
        column({ name: 'id', primaryKey: true }),
        column({ name: 'user_id', notNull: true, primaryKey: false }),
        column({
          name: 'status',
          notNull: true,
          primaryKey: false,
          checkExpressions: ["status IN ('open', 'closed')"]
        })
      ],
      foreignKeys: [foreignKey(['user_id'], 'users', 'CASCADE')],
      primaryKeyColumns: ['id'],
      uniqueConstraints: [{ name: 'uq_orders_user_id', columns: ['user_id'] }],
      checkConstraints: [{ name: 'ck_orders_status', expression: "status IN ('open')" }]
    });
    const indexes = [index({ name: 'idx_orders_user_id', table: 'orders', columns: ['user_id'] })];
    expect(runNamingRules(ctxOf(model([table(), orders], indexes)))).toEqual([]);
  });
});

describe('Scenario: render — each rule emits its documented violation', () => {
  it('when a table name is not plural snake_case, should report DB001 with a rename suggestion', () => {
    // given: a singular table name and an upper-case name
    // when: the naming rules run
    // then: each produces a DB001 naming the table and a suggestion
    const out = rulesOf(model([table({ name: 'user' }), table({ name: 'Users' })]), 'DB001');
    expect(out).toEqual([
      {
        ruleId: 'DB001',
        file: SOURCE,
        message: 'table "user" is not lower snake_case and plural',
        suggestion: 'Rename the table to a plural snake_case name, for example "users".'
      },
      {
        ruleId: 'DB001',
        file: SOURCE,
        message: 'table "Users" is not lower snake_case and plural',
        suggestion: 'Rename the table to a plural snake_case name, for example "Users".'
      }
    ]);
  });
  it('when a foreign-key column is not named after its table, should report DB002 and accept both spellings', () => {
    // given: one FK with an accepted singular name, one with an accepted plural name and one bad name
    // when: the naming rules run
    // then: only the bad column is reported
    const orders = table({
      name: 'orders',
      columns: [
        column({ name: 'id' }),
        column({ name: 'user_id', primaryKey: false }),
        column({ name: 'categories_id', primaryKey: false }),
        column({ name: 'buyer_id', primaryKey: false })
      ],
      foreignKeys: [
        foreignKey(['user_id'], 'users'),
        foreignKey(['categories_id'], 'categories'),
        foreignKey(['buyer_id'], 'users')
      ]
    });
    const out = rulesOf(model([table(), orders]), 'DB002');
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({
      ruleId: 'DB002',
      file: SOURCE,
      message: 'foreign-key column "orders.buyer_id" is not named after "users"',
      suggestion: 'Rename it to "user_id".'
    });
  });
  it('when index names miss their table prefix, should report DB003 with the unique or plain prefix', () => {
    // given: four indexes covering the plain/unique and matching/mismatching combinations
    // when: the naming rules run
    // then: only the mismatching names are reported with the expected prefix
    const indexes = [
      index({ name: 'idx_users_email' }),
      index({ name: 'users_email' }),
      index({ name: 'uq_users_email', unique: true }),
      index({ name: 'idx_users_email', unique: true })
    ];
    const out = rulesOf(model([table()], indexes), 'DB003');
    expect(out.map((violation) => violation.message)).toEqual([
      'index "users_email" is not prefixed "idx_users_"',
      'index "idx_users_email" is not prefixed "uq_users_"'
    ]);
    expect(out[0]?.suggestion).toBe('Rename it to idx_users_<columns>.');
    expect(out[1]?.suggestion).toBe('Rename it to uq_users_<columns>.');
  });
  it('when named constraints are absent or prefixed, should accept them and flag the rest', () => {
    // given: unique and check constraints that are unnamed, correctly prefixed and misnamed
    // when: the naming rules run
    // then: only the two misnamed constraints are reported
    const users = table({
      uniqueConstraints: [
        { name: null, columns: ['email'] },
        { name: 'uq_users_email', columns: ['email'] },
        { name: 'uq_other_email', columns: ['email'] }
      ],
      checkConstraints: [
        { name: null, expression: 'age > 0' },
        { name: 'ck_users_age', expression: 'age > 0' },
        { name: 'bad_check', expression: 'age > 0' }
      ]
    });
    const out = rulesOf(model([users]), 'DB003');
    expect(out.map((violation) => violation.message)).toEqual([
      'unique constraint "uq_other_email" is not prefixed "uq_users_"',
      'check constraint "bad_check" is not prefixed "ck_users_"'
    ]);
    expect(out[0]?.suggestion).toBe('Rename it to uq_users_<columns>.');
    expect(out[1]?.suggestion).toBe('Rename it to ck_users_<rule>.');
  });
  it('when a table declares no primary key, should report DB004', () => {
    // given: a table with an empty primary key list
    // when: the naming rules run
    // then: DB004 explains the missing key
    const out = rulesOf(model([table({ primaryKeyColumns: [] })]), 'DB004');
    expect(out).toEqual([
      {
        ruleId: 'DB004',
        file: SOURCE,
        message: 'table "users" has no primary key',
        suggestion: 'Declare an INTEGER PRIMARY KEY or a TEXT ULID primary key.'
      }
    ]);
  });
  it('when a _id column lacks REFERENCES, should report DB005 unless it is a key or declared FK', () => {
    // given: a table whose _id columns cover id, primary key, declared FK and undeclared FK
    // when: the naming rules run
    // then: only the undeclared foreign-key-looking column is reported
    const orders = table({
      name: 'orders',
      columns: [
        column({ name: 'id', primaryKey: true }),
        column({ name: 'owner_id', primaryKey: false, notNull: true }),
        column({ name: 'parent_id', primaryKey: false, notNull: true }),
        column({ name: 'buyer_id', primaryKey: false, notNull: true })
      ],
      foreignKeys: [foreignKey(['parent_id'], 'orders')],
      primaryKeyColumns: ['owner_id']
    });
    const out = rulesOf(model([orders]), 'DB005');
    expect(out).toEqual([
      {
        ruleId: 'DB005',
        file: SOURCE,
        message: 'column "orders.buyer_id" looks like a foreign key but declares no REFERENCES',
        suggestion: 'Add a REFERENCES clause (with an explicit ON DELETE), or rename the column.'
      }
    ]);
  });
  it('when a foreign key is not indexed first, should report DB006 unless an index, unique or PK covers it', () => {
    // given: four tables whose FKs are covered by index, unique, PK or nothing
    // when: the naming rules run over the model
    // then: only the two uncovered foreign-key columns are reported
    const withIndex = table({
      name: 'a_orders',
      columns: [column({ name: 'id' }), column({ name: 'user_id', primaryKey: false })],
      foreignKeys: [foreignKey(['user_id'], 'users')]
    });
    const withUnique = table({
      name: 'b_orders',
      columns: [column({ name: 'id' }), column({ name: 'user_id', primaryKey: false })],
      foreignKeys: [foreignKey(['user_id'], 'users')],
      uniqueConstraints: [{ name: 'uq_b_orders_user_id', columns: ['user_id'] }]
    });
    const withPk = table({
      name: 'c_orders',
      columns: [column({ name: 'id' })],
      foreignKeys: [foreignKey(['id'], 'users')],
      primaryKeyColumns: ['id']
    });
    const uncovered = table({
      name: 'd_orders',
      columns: [column({ name: 'id' }), column({ name: 'user_id', primaryKey: false })],
      foreignKeys: [foreignKey(['user_id'], 'users')],
      primaryKeyColumns: ['id'],
      uniqueConstraints: [{ name: 'uq_d_orders_empty', columns: [] }]
    });
    const outside = table({
      name: 'e_orders',
      columns: [column({ name: 'id' }), column({ name: 'user_id', primaryKey: false })],
      foreignKeys: [foreignKey(['user_id'], 'users')],
      primaryKeyColumns: ['id']
    });
    const indexes = [
      index({ name: 'idx_a_orders_user_id', table: 'a_orders', columns: ['user_id'] }),
      index({ name: 'idx_other', table: 'other', columns: ['user_id'] }),
      index({ name: 'idx_empty', table: 'e_orders', columns: [] })
    ];
    const out = rulesOf(
      model([withIndex, withUnique, withPk, uncovered, outside], indexes),
      'DB006'
    );
    expect(out.map((violation) => violation.message)).toEqual([
      'foreign-key column "d_orders.user_id" has no index',
      'foreign-key column "e_orders.user_id" has no index'
    ]);
    expect(out[0]?.suggestion).toBe('Create idx_d_orders_user_id (user_id).');
  });
  it('when a foreign key omits ON DELETE, should report DB007 naming every column', () => {
    // given: one FK with RESTRICT and one multi-column FK with a null action
    // when: the naming rules run
    // then: only the null-action FK is reported with its columns joined
    const orders = table({
      name: 'orders',
      columns: [column({ name: 'id' })],
      foreignKeys: [
        foreignKey(['user_id'], 'users', 'RESTRICT'),
        foreignKey(['a_id', 'b_id'], 'parents', null)
      ]
    });
    const out = rulesOf(model([orders]), 'DB007');
    expect(out).toEqual([
      {
        ruleId: 'DB007',
        file: SOURCE,
        message: 'foreign key on "orders(a_id, b_id)" has no ON DELETE action',
        suggestion: 'Add ON DELETE RESTRICT (or CASCADE for an owning relationship).'
      }
    ]);
  });
  it('when a nullable column has no written reason, should report DB008 unless it is a key', () => {
    // given: columns covering NOT NULL, column PK, table PK and a written reason
    // when: the naming rules run
    // then: only the unexplained nullable column is reported
    const users = table({
      primaryKeyColumns: ['tenant_id', 'org_id'],
      columns: [
        column({ name: 'email', notNull: true, primaryKey: false }),
        column({ name: 'tenant_id', notNull: false, primaryKey: true }),
        column({ name: 'org_id', notNull: false, primaryKey: false }),
        column({ name: 'bio', notNull: false, primaryKey: false, nullableReason: true }),
        column({ name: 'nickname', notNull: false, primaryKey: false })
      ]
    });
    const out = rulesOf(model([users]), 'DB008');
    expect(out).toEqual([
      {
        ruleId: 'DB008',
        file: SOURCE,
        message: 'column "users.nickname" is nullable with no written reason',
        suggestion:
          'Add NOT NULL, or a /* nullable: <reason> */ comment inside the column definition.'
      }
    ]);
  });
  it('when a status column has no IN check, should report DB009 and accept a case-insensitive IN', () => {
    // given: status/state columns with and without an IN check plus a non-status column
    // when: the naming rules run
    // then: only the status-named columns lacking an IN check are reported
    const users = table({
      columns: [
        column({ name: 'id' }),
        column({ name: 'status', primaryKey: false, checkExpressions: [] }),
        column({
          name: 'order_state',
          primaryKey: false,
          checkExpressions: ["order_state in ('a')"]
        }),
        column({ name: 'status_code', primaryKey: false }),
        column({
          name: 'account_status',
          primaryKey: false,
          checkExpressions: ["account_status IN ('active', 'disabled')"]
        })
      ]
    });
    const out = rulesOf(model([users]), 'DB009');
    expect(out).toEqual([
      {
        ruleId: 'DB009',
        file: SOURCE,
        message: 'status column "users.status" has no CHECK (... IN (...))',
        suggestion: 'Add an enumerated CHECK constraint to the status column.'
      }
    ]);
  });
});

describe('Scenario: behavior — runNamingRules emits every rule in published order', () => {
  it('when a schema breaches every rule, should return DB001 through DB009 in order', () => {
    // given: one table triggering every rule family including three DB003 constraints
    // when: runNamingRules runs
    // then: rule ids follow the published order and all cite the source file
    const broken = table({
      name: 'thing',
      columns: [
        column({ name: 'id', notNull: false, primaryKey: false }),
        column({ name: 'owner_id', notNull: true, primaryKey: false }),
        column({ name: 'other_id', notNull: false, primaryKey: false }),
        column({ name: 'status', notNull: false, primaryKey: false })
      ],
      primaryKeyColumns: [],
      foreignKeys: [foreignKey(['owner_id'], 'users', null)],
      uniqueConstraints: [{ name: 'wrong_uq', columns: [] }],
      checkConstraints: [{ name: 'wrong_ck', expression: 'x > 0' }]
    });
    const indexes = [index({ name: 'wrong_idx', table: 'thing', columns: ['x'] })];
    const out = runNamingRules(ctxOf(model([broken], indexes)));
    expect(out.map((violation) => violation.ruleId)).toEqual([
      'DB001',
      'DB002',
      'DB003',
      'DB003',
      'DB003',
      'DB004',
      'DB005',
      'DB006',
      'DB007',
      'DB008',
      'DB008',
      'DB008',
      'DB009'
    ]);
    expect(out.every((violation) => violation.file === SOURCE)).toBe(true);
  });
});
