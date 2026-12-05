/**
 * The naming and integrity rules for `peaks db check` (DB001–DB009).
 *
 * Each rule reads the parsed model and reports one violation per offending
 * object. Wording is part of the output contract, so it stays stable.
 */

import type { ParsedIndex, ParsedStatement, ParsedTable } from './db-check-sql-types.js';
import { violation, type DbCheckViolation } from './db-check-types.js';

export type SchemaModel = {
  tables: ParsedTable[];
  indexes: ParsedIndex[];
  statements: ParsedStatement[];
};

export type StaticRuleContext = {
  model: SchemaModel;
  /** Display path for the migration directory, used as the location of a report. */
  sourceFile: string;
};

const SNAKE_CASE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const STATUS_NAME = /^(?:status|state)$|_(?:status|state)$/;

export const MONEY = /(?:^|_)(amount|price|balance|total|subtotal|fee|cost|cents|tax)(?:_|$)/;
export const BOOLEAN_NAME = /^(?:is|has|can|should)_|(?:_enabled|_active|_visible)$/;
export const BOOLEAN_TYPES = new Set(['BOOLEAN', 'BOOL']);
export const JSON_NAME = /^(?:payload|data|metadata|json|body|extra|details|attributes)$|_json$/;
export const TEXT_TYPES = new Set(['TEXT', 'VARCHAR', 'NVARCHAR', 'CHAR', 'NCHAR', 'CLOB']);
export const LEDGER_NAME = /(?:^|_)(ledger|audit_log|event_log)(?:_|$)|_entries$/;
export const EXEMPT_FROM_TIMESTAMPS = new Set(['schema_migrations']);

export function singular(table: string): string {
  return table.endsWith('s') ? table.slice(0, -1) : table;
}

export function isSnakePlural(name: string): boolean {
  return SNAKE_CASE.test(name) && name.length > 1 && name.endsWith('s');
}

export function columnNames(table: ParsedTable): Set<string> {
  return new Set(table.columns.map((column) => column.name));
}

export function checkText(column: { checkExpressions: string[] }): string {
  return column.checkExpressions.join(' ');
}

export function isForeignKeyColumn(table: ParsedTable, columnName: string): boolean {
  return table.foreignKeys.some((foreignKey) => foreignKey.columns.includes(columnName));
}

export function primaryKeySet(table: ParsedTable): Set<string> {
  return new Set(table.primaryKeyColumns);
}

function indexedFirstColumns(table: ParsedTable, indexes: readonly ParsedIndex[]): Set<string> {
  const covered = new Set<string>();
  for (const index of indexes) {
    if (index.table !== table.name) continue;
    const [first] = index.columns;
    if (first !== undefined) covered.add(first);
  }
  for (const unique of table.uniqueConstraints) {
    const [first] = unique.columns;
    if (first !== undefined) covered.add(first);
  }
  for (const primary of table.primaryKeyColumns) covered.add(primary);
  return covered;
}

function ruleTableNames(ctx: StaticRuleContext): DbCheckViolation[] {
  return ctx.model.tables
    .filter((table) => !isSnakePlural(table.name))
    .map((table) =>
      violation(
        'DB001',
        ctx.sourceFile,
        `table "${table.name}" is not lower snake_case and plural`,
        `Rename the table to a plural snake_case name, for example "${singular(table.name)}s".`
      )
    );
}

function ruleForeignKeyColumnNames(ctx: StaticRuleContext): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const table of ctx.model.tables) {
    for (const foreignKey of table.foreignKeys) {
      const accepted = new Set([
        `${foreignKey.reference.table}_id`,
        `${singular(foreignKey.reference.table)}_id`
      ]);
      for (const column of foreignKey.columns) {
        if (accepted.has(column)) continue;
        out.push(
          violation(
            'DB002',
            ctx.sourceFile,
            `foreign-key column "${table.name}.${column}" is not named after "${foreignKey.reference.table}"`,
            `Rename it to "${singular(foreignKey.reference.table)}_id".`
          )
        );
      }
    }
  }
  return out;
}

function indexNameViolations(ctx: StaticRuleContext): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const index of ctx.model.indexes) {
    const expected = `${index.unique ? 'uq_' : 'idx_'}${index.table}_`;
    if (index.name.startsWith(expected)) continue;
    out.push(
      violation(
        'DB003',
        ctx.sourceFile,
        `index "${index.name}" is not prefixed "${expected}"`,
        `Rename it to ${expected}<columns>.`
      )
    );
  }
  return out;
}

function namedConstraintViolations(table: ParsedTable, ctx: StaticRuleContext): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const unique of table.uniqueConstraints) {
    if (unique.name === null) continue;
    const expected = `uq_${table.name}_`;
    if (unique.name.startsWith(expected)) continue;
    out.push(
      violation(
        'DB003',
        ctx.sourceFile,
        `unique constraint "${unique.name}" is not prefixed "${expected}"`,
        `Rename it to ${expected}<columns>.`
      )
    );
  }
  for (const check of table.checkConstraints) {
    if (check.name === null) continue;
    const expected = `ck_${table.name}_`;
    if (check.name.startsWith(expected)) continue;
    out.push(
      violation(
        'DB003',
        ctx.sourceFile,
        `check constraint "${check.name}" is not prefixed "${expected}"`,
        `Rename it to ${expected}<rule>.`
      )
    );
  }
  return out;
}

function ruleConstraintNames(ctx: StaticRuleContext): DbCheckViolation[] {
  return [
    ...indexNameViolations(ctx),
    ...ctx.model.tables.flatMap((table) => namedConstraintViolations(table, ctx))
  ];
}

function rulePrimaryKey(ctx: StaticRuleContext): DbCheckViolation[] {
  return ctx.model.tables
    .filter((table) => table.primaryKeyColumns.length === 0)
    .map((table) =>
      violation(
        'DB004',
        ctx.sourceFile,
        `table "${table.name}" has no primary key`,
        'Declare an INTEGER PRIMARY KEY or a TEXT ULID primary key.'
      )
    );
}

function ruleForeignKeyDeclared(ctx: StaticRuleContext): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const table of ctx.model.tables) {
    const primaryKey = primaryKeySet(table);
    for (const column of table.columns) {
      if (!column.name.endsWith('_id') || column.name === 'id') continue;
      if (primaryKey.has(column.name) || isForeignKeyColumn(table, column.name)) continue;
      out.push(
        violation(
          'DB005',
          ctx.sourceFile,
          `column "${table.name}.${column.name}" looks like a foreign key but declares no REFERENCES`,
          'Add a REFERENCES clause (with an explicit ON DELETE), or rename the column.'
        )
      );
    }
  }
  return out;
}

function ruleForeignKeyIndexed(ctx: StaticRuleContext): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const table of ctx.model.tables) {
    const covered = indexedFirstColumns(table, ctx.model.indexes);
    for (const foreignKey of table.foreignKeys) {
      for (const column of foreignKey.columns) {
        if (covered.has(column)) continue;
        out.push(
          violation(
            'DB006',
            ctx.sourceFile,
            `foreign-key column "${table.name}.${column}" has no index`,
            `Create idx_${table.name}_${column} (${column}).`
          )
        );
      }
    }
  }
  return out;
}

function ruleOnDeleteExplicit(ctx: StaticRuleContext): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const table of ctx.model.tables) {
    for (const foreignKey of table.foreignKeys) {
      if (foreignKey.reference.onDelete !== null) continue;
      out.push(
        violation(
          'DB007',
          ctx.sourceFile,
          `foreign key on "${table.name}(${foreignKey.columns.join(', ')})" has no ON DELETE action`,
          'Add ON DELETE RESTRICT (or CASCADE for an owning relationship).'
        )
      );
    }
  }
  return out;
}

function ruleNotNullReason(ctx: StaticRuleContext): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const table of ctx.model.tables) {
    const primaryKey = primaryKeySet(table);
    for (const column of table.columns) {
      if (column.notNull || column.primaryKey || primaryKey.has(column.name)) continue;
      if (column.nullableReason) continue;
      out.push(
        violation(
          'DB008',
          ctx.sourceFile,
          `column "${table.name}.${column.name}" is nullable with no written reason`,
          'Add NOT NULL, or a /* nullable: <reason> */ comment inside the column definition.'
        )
      );
    }
  }
  return out;
}

function ruleStatusCheck(ctx: StaticRuleContext): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const table of ctx.model.tables) {
    for (const column of table.columns) {
      if (!STATUS_NAME.test(column.name)) continue;
      if (/\bIN\s*\(/i.test(checkText(column))) continue;
      out.push(
        violation(
          'DB009',
          ctx.sourceFile,
          `status column "${table.name}.${column.name}" has no CHECK (... IN (...))`,
          'Add an enumerated CHECK constraint to the status column.'
        )
      );
    }
  }
  return out;
}

/** Run DB001–DB009 in the published order. */
export function runNamingRules(ctx: StaticRuleContext): DbCheckViolation[] {
  return [
    ...ruleTableNames(ctx),
    ...ruleForeignKeyColumnNames(ctx),
    ...ruleConstraintNames(ctx),
    ...rulePrimaryKey(ctx),
    ...ruleForeignKeyDeclared(ctx),
    ...ruleForeignKeyIndexed(ctx),
    ...ruleOnDeleteExplicit(ctx),
    ...ruleNotNullReason(ctx),
    ...ruleStatusCheck(ctx)
  ];
}
