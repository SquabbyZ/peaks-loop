/**
 * The type and lifecycle rules for `peaks db check` (DB010–DB015, DB022, DB023).
 *
 * Column-shape rules read one column at a time; the lifecycle rules read the
 * whole table or the whole statement set.
 */

import {
  BOOLEAN_NAME,
  BOOLEAN_TYPES,
  checkText,
  columnNames,
  EXEMPT_FROM_TIMESTAMPS,
  JSON_NAME,
  LEDGER_NAME,
  MONEY,
  TEXT_TYPES,
  type StaticRuleContext
} from './db-check-rules-schema.js';
import { violation, type DbCheckViolation } from './db-check-types.js';

function ruleMoneyInteger(ctx: StaticRuleContext): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const table of ctx.model.tables) {
    for (const column of table.columns) {
      if (!MONEY.test(column.name) || column.baseType === 'INTEGER') continue;
      out.push(
        violation(
          'DB010',
          ctx.sourceFile,
          `money column "${table.name}.${column.name}" is ${column.baseType || 'untyped'}, not INTEGER`,
          'Store the minor unit as INTEGER.'
        )
      );
    }
  }
  return out;
}

function ruleTimeInteger(ctx: StaticRuleContext): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const table of ctx.model.tables) {
    for (const column of table.columns) {
      if (!/_at$/i.test(column.name) || column.baseType === 'INTEGER') continue;
      out.push(
        violation(
          'DB011',
          ctx.sourceFile,
          `time column "${table.name}.${column.name}" is ${column.baseType || 'untyped'}, not INTEGER epoch ms`,
          'Store UTC epoch milliseconds as INTEGER.'
        )
      );
    }
  }
  return out;
}

function ruleBooleanInteger(ctx: StaticRuleContext): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const table of ctx.model.tables) {
    for (const column of table.columns) {
      if (!BOOLEAN_NAME.test(column.name) && !BOOLEAN_TYPES.has(column.baseType)) continue;
      if (column.baseType === 'INTEGER' && /\bIN\s*\(\s*0\s*,\s*1\s*\)/i.test(checkText(column))) {
        continue;
      }
      out.push(
        violation(
          'DB012',
          ctx.sourceFile,
          `boolean column "${table.name}.${column.name}" is not INTEGER + CHECK (... IN (0, 1))`,
          'Declare it INTEGER NOT NULL CHECK (<column> IN (0, 1)).'
        )
      );
    }
  }
  return out;
}

function ruleJsonColumn(ctx: StaticRuleContext): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const table of ctx.model.tables) {
    const columns = columnNames(table);
    for (const column of table.columns) {
      if (!JSON_NAME.test(column.name) && column.baseType !== 'JSON') continue;
      const check = checkText(column);
      if (!TEXT_TYPES.has(column.baseType)) {
        out.push(
          violation(
            'DB013',
            ctx.sourceFile,
            `JSON column "${table.name}.${column.name}" is ${column.baseType || 'untyped'}, not TEXT`,
            'Store it as TEXT with CHECK (json_valid(<column>)).'
          )
        );
        continue;
      }
      if (!/\bjson_valid\s*\(/i.test(check)) {
        out.push(
          violation(
            'DB013',
            ctx.sourceFile,
            `JSON column "${table.name}.${column.name}" has no CHECK (json_valid(...))`,
            'Add CHECK (json_valid(<column>)).'
          )
        );
        continue;
      }
      if (!columns.has('schema_version')) {
        out.push(
          violation(
            'DB013',
            ctx.sourceFile,
            `table "${table.name}" stores JSON but has no schema_version column`,
            'Add an INTEGER schema_version column for the stored JSON.'
          )
        );
      }
    }
  }
  return out;
}

function ruleTimestamps(ctx: StaticRuleContext): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const table of ctx.model.tables) {
    if (EXEMPT_FROM_TIMESTAMPS.has(table.name)) continue;
    const columns = columnNames(table);
    const missing: string[] = [];
    if (!columns.has('created_at')) missing.push('created_at');
    if (!columns.has('updated_at')) missing.push('updated_at');
    if (missing.length === 0) continue;
    out.push(
      violation(
        'DB014',
        ctx.sourceFile,
        `table "${table.name}" has no ${missing.join(' / ')}`,
        'Add both INTEGER UTC epoch ms columns.'
      )
    );
  }
  return out;
}

function ruleTextLength(ctx: StaticRuleContext): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const table of ctx.model.tables) {
    for (const column of table.columns) {
      if (!TEXT_TYPES.has(column.baseType) || column.declaredLength !== null) continue;
      const check = checkText(column);
      if (/\blength\s*\(/i.test(check) || /\bjson_valid\s*\(/i.test(check)) continue;
      out.push(
        violation(
          'DB015',
          ctx.sourceFile,
          `text column "${table.name}.${column.name}" has no length cap`,
          'Declare VARCHAR(n), or add CHECK (length(<column>) <= n).'
        )
      );
    }
  }
  return out;
}

function ruleSoftDeleteIndex(ctx: StaticRuleContext): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const table of ctx.model.tables) {
    if (!columnNames(table).has('deleted_at')) continue;
    const ok = ctx.model.indexes.some(
      (index) =>
        index.table === table.name &&
        index.columns[0] === 'deleted_at' &&
        index.where !== null &&
        /\bdeleted_at\s+IS\s+NULL\b/i.test(index.where)
    );
    if (ok) continue;
    out.push(
      violation(
        'DB022',
        ctx.sourceFile,
        `table "${table.name}" has deleted_at but no partial index on it`,
        'Create idx_<table>_deleted_at ON <table> (deleted_at) WHERE deleted_at IS NULL.'
      )
    );
  }
  return out;
}

function ruleLedgerAppendOnly(ctx: StaticRuleContext): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  const statements = ctx.model.statements.map((statement) => statement.text).join('\n');
  for (const table of ctx.model.tables) {
    if (!LEDGER_NAME.test(table.name)) continue;
    const escaped = table.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const mutates = new RegExp(
      `\\b(?:UPDATE\\s+${escaped}\\b|DELETE\\s+FROM\\s+${escaped}\\b)`,
      'i'
    ).test(statements);
    if (!mutates) continue;
    out.push(
      violation(
        'DB023',
        ctx.sourceFile,
        `ledger table "${table.name}" is updated or deleted in a migration`,
        'Ledgers are append-only: insert a correcting row instead of editing history.'
      )
    );
  }
  return out;
}

/** Run DB010–DB015, DB022, and DB023 in the published order. */
export function runColumnRules(ctx: StaticRuleContext): DbCheckViolation[] {
  return [
    ...ruleMoneyInteger(ctx),
    ...ruleTimeInteger(ctx),
    ...ruleBooleanInteger(ctx),
    ...ruleJsonColumn(ctx),
    ...ruleTimestamps(ctx),
    ...ruleTextLength(ctx),
    ...ruleSoftDeleteIndex(ctx),
    ...ruleLedgerAppendOnly(ctx)
  ];
}
