// tests/unit/services/db-check/db-check-sql-parse.test.ts
//
// Edge cases for the CREATE TABLE / CREATE INDEX / ALTER TABLE reader:
// quoted identifiers, every constraint kind, malformed segments, comments,
// index WHERE predicates, and the structurally broken scripts that must throw.
//
// Dimensions:
//   - behavior:    parsed statement shapes and refusal paths
//   - render:      the statement kinds and parsed field shape callers read
//   - integration: OMITTED — pure parser over strings, touches no file or clock
//   - a11y:        OMITTED — no human-facing text beyond parser reasons

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  addParsedColumn,
  parseSqlStatements,
  SqlParseError
} from '../../../../src/services/db-check/db-check-sql-parse.js';
import type {
  ParsedColumn,
  ParsedStatement,
  ParsedTable
} from '../../../../src/services/db-check/db-check-sql-types.js';

declareDimensions(
  'tests/unit/services/db-check/db-check-sql-parse.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'the parser is a pure function over strings' },
    { dim: 'a11y', reason: 'no human-facing surface beyond the thrown error name' }
  ]
);

function tableOf(sql: string): ParsedTable {
  const statement = parseSqlStatements(sql)[0];
  if (statement?.kind !== 'create-table') throw new Error('expected a create-table statement');
  return statement.table;
}

function indexOf(sql: string): Extract<ParsedStatement, { kind: 'create-index' }>['index'] {
  const statement = parseSqlStatements(sql)[0];
  if (statement?.kind !== 'create-index') throw new Error('expected a create-index statement');
  return statement.index;
}

describe('(behavior) CREATE TABLE columns', () => {
  it('when a table declares columns, should parse types, defaults, checks, references and nullability', () => {
    // given: a table using every column-level constraint family
    // when: the script is parsed
    // then: every field is carried on the parsed column and bookkeeping arrays
    const table = tableOf(`
      CREATE TABLE IF NOT EXISTS "orders" (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code VARCHAR(20, 2) NOT NULL UNIQUE,
        total DECIMAL(10, 2) DEFAULT 0 CHECK (total >= 0),
        customer_id INTEGER REFERENCES customers(id) ON DELETE SET    NULL,
        note TEXT /* nullable: free text */,
        legacy REFERENCES [legacy_table](col) ON DELETE CASCADE,
        plain INT REFERENCES "plain_ref"(id)
      );
    `);
    expect(table.name).toBe('orders');
    expect(table.columns.map((column) => column.name)).toEqual([
      'id',
      'code',
      'total',
      'customer_id',
      'note',
      'legacy',
      'plain'
    ]);
    const [id, code, total, customer, note, legacy, plain] = table.columns;
    expect(id).toMatchObject({
      baseType: 'INTEGER',
      declaredLength: null,
      primaryKey: true,
      notNull: false,
      unique: false,
      nullableReason: false
    });
    expect(code).toMatchObject({
      typeText: 'VARCHAR(20, 2)',
      baseType: 'VARCHAR',
      declaredLength: 20,
      notNull: true,
      unique: true
    });
    expect(total?.checkExpressions).toEqual(['total >= 0']);
    expect(customer?.reference).toEqual({
      table: 'customers',
      columns: ['id'],
      onDelete: 'SET NULL'
    });
    expect(note?.nullableReason).toBe(true);
    expect(legacy).toMatchObject({ baseType: '', typeText: '', declaredLength: null });
    expect(legacy?.reference).toEqual({
      table: 'legacy_table',
      columns: ['col'],
      onDelete: 'CASCADE'
    });
    expect(plain?.reference).toEqual({ table: 'plain_ref', columns: ['id'], onDelete: null });
    expect(table.primaryKeyColumns).toEqual(['id']);
    expect(table.uniqueConstraints).toEqual([{ name: null, columns: ['code'] }]);
    expect(table.foreignKeys.map((key) => key.columns)).toEqual([
      ['customer_id'],
      ['legacy'],
      ['plain']
    ]);
  });

  it('when a column has no type or an invalid identifier, should keep or skip it as the grammar allows', () => {
    // given: one column with no type token and one segment that is not an identifier
    // when: the table is parsed
    // then: the key-only column has an empty base type and the bad segment is dropped
    const table = tableOf('CREATE TABLE t (1 INTEGER, bare PRIMARY KEY, value INT);');
    expect(table.columns.map((column) => column.name)).toEqual(['bare', 'value']);
    expect(table.columns[0]?.baseType).toBe('');
    expect(table.primaryKeyColumns).toEqual(['bare']);
  });

  it('when identifiers use quotes or brackets, should unquote them', () => {
    // given: a table whose name and columns are quoted in three styles
    // when: it is parsed
    // then: the stored names have no quote delimiters
    const table = tableOf(
      'CREATE TABLE "weird name" ( `id` INT, [col one] TEXT, "q" INT REFERENCES [p q](id) );'
    );
    expect(table.name).toBe('weird name');
    expect(table.columns.map((column) => column.name)).toEqual(['id', 'col one', 'q']);
    expect(table.columns[2]?.reference?.table).toBe('p q');
  });
});

describe('(behavior) table constraints', () => {
  it('when table constraints are declared, should record primary, unique, foreign and check constraints', () => {
    // given: a table whose constraints are table-level segments with and without names
    // when: the table is parsed
    // then: the bookkeeping arrays hold the named and unnamed constraints
    const table = tableOf(`
      CREATE TABLE t (
        a INTEGER,
        b INTEGER,
        CONSTRAINT pk_t PRIMARY KEY (a, b),
        UNIQUE (b),
        CONSTRAINT fk_t FOREIGN KEY (a) REFERENCES other(id) ON DELETE NO ACTION,
        CONSTRAINT ck_t CHECK (a > 0),
        /* leading comment */ CHECK b > 1
      );
    `);
    expect(table.primaryKeyColumns).toEqual(['a', 'b']);
    expect(table.uniqueConstraints).toEqual([{ name: null, columns: ['b'] }]);
    expect(table.foreignKeys).toEqual([
      {
        name: 'fk_t',
        columns: ['a'],
        reference: { table: 'other', columns: ['id'], onDelete: 'NO ACTION' }
      }
    ]);
    expect(table.checkConstraints).toEqual([{ name: 'ck_t', expression: 'a > 0' }]);
  });

  it('when a table constraint is incomplete, should ignore it without throwing', () => {
    // given: table-level segments missing parentheses, a reference, a name or a check body
    // when: the table is parsed
    // then: only the valid column remains and no bogus constraint is recorded
    const table = tableOf(`
      CREATE TABLE t (
        a INTEGER,
        PRIMARY KEY no_parens,
        UNIQUE,
        FOREIGN KEY (a) SELF,
        CONSTRAINT,
        CONSTRAINT "x" ANYTHING,
        CONSTRAINT (bad) UNIQUE (a),
        CONSTRAINT ck CHECK no_parens
      );
    `);
    expect(table.columns.map((column) => column.name)).toEqual(['a']);
    expect(table.primaryKeyColumns).toEqual([]);
    expect(table.uniqueConstraints).toEqual([]);
    expect(table.foreignKeys).toEqual([]);
    expect(table.checkConstraints).toEqual([]);
  });
});

describe('(behavior) CREATE INDEX and ALTER TABLE', () => {
  it('when an index is created, should parse uniqueness, columns, expressions and where clause', () => {
    // given: unique and non-unique indexes with expression columns and comments
    // when: the statements are parsed
    // then: the index shape carries every fact
    const unique = indexOf(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email
      ON users (email, "name", 1) WHERE deleted_at IS NULL -- trailing comment
      ;
    `);
    expect(unique).toEqual({
      name: 'idx_users_email',
      table: 'users',
      unique: true,
      columns: ['email', 'name', '1'],
      where: 'deleted_at IS NULL'
    });
    const plain = indexOf('CREATE INDEX idx_a ON "tbl" (a) WHERE /* c */ x = 1;');
    expect(plain).toEqual({
      name: 'idx_a',
      table: 'tbl',
      unique: false,
      columns: ['a'],
      where: 'x = 1'
    });
    const noWhere = indexOf('CREATE INDEX idx_b ON t (a);');
    expect(noWhere.where).toBeNull();
  });

  it('when an index statement is malformed, should fall through to other', () => {
    // given: index statements missing a name, ON, table, or opening parenthesis
    // when: they are parsed
    // then: each becomes an other statement
    const sql = [
      'CREATE INDEX (a);',
      'CREATE INDEX idx x;',
      'CREATE INDEX idx ON (a);',
      'CREATE INDEX idx ON t x;'
    ].join('\n');
    expect(parseSqlStatements(sql).map((statement) => statement.kind)).toEqual([
      'other',
      'other',
      'other',
      'other'
    ]);
  });

  it('when a column is added with ALTER TABLE, should parse it and keep the raw nullable comment', () => {
    // given: ALTER statements with COLUMN, without it, quoted names and an inline comment
    // when: they are parsed
    // then: valid additions carry the column while other forms stay other
    const statements = parseSqlStatements(`
      ALTER TABLE "users" ADD COLUMN email TEXT NOT NULL /* nullable: no */;
      ALTER TABLE users ADD bio TEXT /* nullable: not required */;
      ALTER TABLE t ADD COLUMN c TEXT /* nullable: yes */;
      ALTER TABLE t DROP COLUMN x;
      ALTER TABLE t ADD;
      ALTER TABLE t ADD COLUMN 1;
      ALTER TABLE (x);
      ALTER TABLE users ADD COLUMN "c" INT;
    `);
    const added = statements.filter(
      (statement): statement is Extract<ParsedStatement, { kind: 'add-column' }> =>
        statement.kind === 'add-column'
    );
    expect(added.map((statement) => [statement.table, statement.column.name])).toEqual([
      ['users', 'email'],
      ['users', 'bio'],
      ['t', 'c'],
      ['users', 'c']
    ]);
    expect(added[0]?.column).toMatchObject({ notNull: true, nullableReason: true });
    expect(added[0]?.text).toBe('ALTER TABLE "users" ADD COLUMN email TEXT NOT NULL');
    expect(added[1]?.column.nullableReason).toBe(true);
    expect(added[2]?.column.nullableReason).toBe(true);
    expect(statements.filter((statement) => statement.kind === 'other')).toHaveLength(4);
  });
});

describe('(behavior) statement splitting and errors', () => {
  it('when non-DDL or empty input is parsed, should return other statements or an empty list', () => {
    // given: plain DML, comments, and a comment-only script
    // when: the scripts are parsed
    // then: DML becomes other and comments produce nothing
    expect(
      parseSqlStatements('SELECT 1; INSERT INTO t VALUES (1); DROP TABLE t;').map((s) => s.kind)
    ).toEqual(['other', 'other', 'other']);
    expect(parseSqlStatements('  -- only a comment\n ; ')).toEqual([]);
    expect(parseSqlStatements('')).toEqual([]);
  });

  it('when a CREATE TABLE header is malformed, should return other', () => {
    // given: CREATE TABLE statements missing a name or with text before the body
    // when: they are parsed
    // then: each is refused as other rather than thrown
    const sql = [
      'CREATE TABLE (id INT);',
      'CREATE TABLE t;',
      'CREATE TABLE t extra (id INT);',
      'CREATE TABLE t (id INT);'
    ].join('\n');
    const statements = parseSqlStatements(sql);
    expect(statements.map((statement) => statement.kind)).toEqual([
      'other',
      'other',
      'other',
      'create-table'
    ]);
  });

  it('when an ALTER TABLE header or column is malformed, should return other', () => {
    // given: scripts that fail each ALTER guard
    // when: they are parsed
    // then: every statement becomes other
    const sql = ['ALTER TABLE;', 'ALTER TABLE t RENAME TO u;', 'ALTER TABLE t ADD COLUMN 1;'].join(
      '\n'
    );
    expect(parseSqlStatements(sql).map((statement) => statement.kind)).toEqual([
      'other',
      'other',
      'other'
    ]);
  });

  it('when the SQL is structurally broken, should throw a SqlParseError', () => {
    // given: scripts with unbalanced parens, strings, brackets and block comments
    // when: they are parsed
    // then: each raises SqlParseError
    expect(() => parseSqlStatements('CREATE TABLE t (id INT')).toThrow(SqlParseError);
    expect(() => parseSqlStatements("SELECT 'unterminated")).toThrow(SqlParseError);
    expect(() => parseSqlStatements('SELECT [unterminated')).toThrow(SqlParseError);
    expect(() => parseSqlStatements('SELECT /* unterminated')).toThrow(SqlParseError);
  });
});

describe('(render) exported lookups', () => {
  it('when a column is added through the helper, should keep the table arrays in sync', () => {
    // given: an empty parsed table and a fully-constrained column plus a plain one
    // when: both are added through addParsedColumn
    // then: only the constrained column updates the key, unique and foreign lists
    const table: ParsedTable = {
      name: 't',
      columns: [],
      foreignKeys: [],
      primaryKeyColumns: [],
      uniqueConstraints: [],
      checkConstraints: []
    };
    const constrained: ParsedColumn = {
      name: 'id',
      typeText: 'INTEGER',
      baseType: 'INTEGER',
      declaredLength: null,
      notNull: true,
      primaryKey: true,
      unique: true,
      checkExpressions: [],
      reference: { table: 'parent', columns: ['id'], onDelete: 'RESTRICT' },
      nullableReason: false
    };
    const plain: ParsedColumn = {
      ...constrained,
      name: 'note',
      primaryKey: false,
      unique: false,
      reference: null
    };
    addParsedColumn(table, constrained);
    addParsedColumn(table, plain);
    expect(table.columns.map((column) => column.name)).toEqual(['id', 'note']);
    expect(table.primaryKeyColumns).toEqual(['id']);
    expect(table.uniqueConstraints).toEqual([{ name: null, columns: ['id'] }]);
    expect(table.foreignKeys).toEqual([
      {
        name: null,
        columns: ['id'],
        reference: { table: 'parent', columns: ['id'], onDelete: 'RESTRICT' }
      }
    ]);
  });

  it('when parseSqlStatements returns, should stamp each parsed statement with its kind and text', () => {
    // given: a script holding one statement of each kind
    // when: it is parsed
    // then: each statement carries a cleaned text and its parsed payload
    const statements = parseSqlStatements(
      'CREATE TABLE t (id INT); CREATE INDEX i ON t (id); ALTER TABLE t ADD c INT;'
    );
    expect(statements.map((statement) => statement.kind)).toEqual([
      'create-table',
      'create-index',
      'add-column'
    ]);
    expect(
      statements.every(
        (statement) => statement.text.startsWith('CREATE') || statement.text.startsWith('ALTER')
      )
    ).toBe(true);
  });
});
