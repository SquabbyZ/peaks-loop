/**
 * The CREATE TABLE / CREATE INDEX reader for `peaks db check`.
 *
 * It uses the scanner in `db-check-sql.ts` and turns statements into the shapes
 * the rules read. Anything it cannot read is skipped as an `other` statement;
 * only a structurally broken script (unbalanced parens, unterminated string)
 * raises `SqlParseError`.
 */

import {
  extractCheckExpressions,
  findMatchingParen,
  splitSqlStatements,
  splitTopLevel,
  SqlParseError,
  stripComments,
  takeIdentifier,
  unquoteIdentifier
} from './db-check-sql.js';
import type {
  ParsedColumn,
  ParsedIndex,
  ParsedReference,
  ParsedStatement,
  ParsedTable
} from './db-check-sql-types.js';

const CONSTRAINT_KEYWORDS = new Set([
  'PRIMARY',
  'NOT',
  'NULL',
  'DEFAULT',
  'CHECK',
  'REFERENCES',
  'UNIQUE',
  'COLLATE',
  'GENERATED',
  'CONSTRAINT',
  'AUTOINCREMENT'
]);

const TABLE_CONSTRAINT_PREFIXES = ['PRIMARY', 'FOREIGN', 'UNIQUE', 'CHECK', 'CONSTRAINT'];

type KeyKind = 'primary' | 'foreign' | 'unique';
type TableConstraint = {
  name: string | null;
  kind: KeyKind | 'check';
  columns: string[];
  reference: ParsedReference | null;
  expression: string | null;
};

function parseReference(text: string): ParsedReference | null {
  const match =
    /\bREFERENCES\s+(\[[^\]]+\]|"[^"]+"|`[^`]+`|[A-Za-z_][A-Za-z0-9_$]*)\s*\(([^)]*)\)/i.exec(text);
  if (match === null) return null;
  const table = unquoteIdentifier(match[1] ?? '');
  const columns = splitTopLevel(match[2] ?? '', ',').map(columnNameOf);
  const action = /\bON\s+DELETE\s+(CASCADE|RESTRICT|SET\s+NULL|SET\s+DEFAULT|NO\s+ACTION)\b/i.exec(
    text
  );
  const onDelete = action === null ? null : (action[1]?.toUpperCase().replace(/\s+/g, ' ') ?? null);
  return { table, columns, onDelete };
}

function columnNameOf(segment: string): string {
  return unquoteIdentifier(segment.split(/\s+/)[0] ?? '');
}

function parseColumn(segment: string): ParsedColumn | null {
  const structural = stripComments(segment).trim();
  const identified = takeIdentifier(structural);
  if (identified === null) return null;
  const tokens = identified.rest.split(/\s+/).filter((token) => token.length > 0);
  const typeTokens: string[] = [];
  while (tokens.length > 0) {
    const next = tokens[0] ?? '';
    if (CONSTRAINT_KEYWORDS.has(next.toUpperCase())) break;
    typeTokens.push(next);
    tokens.shift();
  }
  const typeText = typeTokens.join(' ');
  const remainder = tokens.join(' ');
  const baseType = (/^[A-Za-z_][A-Za-z0-9_]*/.exec(typeText)?.[0] ?? '').toUpperCase();
  const lengthMatch = /\(\s*(\d+)\s*(?:,\s*\d+\s*)?\)/.exec(typeText);
  return {
    name: identified.name,
    typeText,
    baseType,
    declaredLength: lengthMatch === null ? null : Number(lengthMatch[1]),
    notNull: /\bNOT\s+NULL\b/i.test(remainder),
    primaryKey: /\bPRIMARY\s+KEY\b/i.test(remainder),
    unique: /\bUNIQUE\b/i.test(remainder),
    checkExpressions: extractCheckExpressions(remainder),
    reference: parseReference(remainder),
    nullableReason: /nullable\s*:/i.test(segment)
  };
}

function keyKindOf(upper: string): KeyKind | null {
  if (upper.startsWith('PRIMARY KEY')) return 'primary';
  if (upper.startsWith('FOREIGN KEY')) return 'foreign';
  if (upper.startsWith('UNIQUE')) return 'unique';
  return null;
}

function parseKeyConstraint(
  name: string | null,
  text: string,
  kind: KeyKind
): TableConstraint | null {
  const open = text.indexOf('(');
  if (open === -1) return null;
  const close = findMatchingParen(text, open);
  const columns = splitTopLevel(text.slice(open + 1, close), ',').map(columnNameOf);
  if (kind !== 'foreign') return { name, kind, columns, reference: null, expression: null };
  const reference = parseReference(text.slice(close + 1));
  if (reference === null) return null;
  return { name, kind, columns, reference, expression: null };
}

function splitConstraintName(segment: string): { name: string | null; text: string } {
  const text = stripComments(segment).trim();
  const constraint = /^CONSTRAINT\s+/i.exec(text);
  if (constraint === null) return { name: null, text };
  const identified = takeIdentifier(text.slice(constraint[0].length));
  if (identified === null) return { name: null, text };
  return { name: identified.name, text: identified.rest };
}

function parseTableConstraint(segment: string): TableConstraint | null {
  const named = splitConstraintName(segment);
  const upper = named.text.toUpperCase();
  if (upper.startsWith('CHECK')) {
    const [expression] = extractCheckExpressions(named.text);
    return {
      name: named.name,
      kind: 'check',
      columns: [],
      reference: null,
      expression: expression ?? null
    };
  }
  const kind = keyKindOf(upper);
  if (kind === null) return null;
  return parseKeyConstraint(named.name, named.text, kind);
}

function isTableConstraintSegment(segment: string): boolean {
  const firstWord = (stripComments(segment).trim().split(/\s+/)[0] ?? '').toUpperCase();
  return TABLE_CONSTRAINT_PREFIXES.includes(firstWord);
}

function applyTableConstraint(table: ParsedTable, segment: string): void {
  const constraint = parseTableConstraint(segment);
  if (constraint === null) return;
  if (constraint.kind === 'primary') table.primaryKeyColumns.push(...constraint.columns);
  if (constraint.kind === 'unique') {
    table.uniqueConstraints.push({ name: constraint.name, columns: constraint.columns });
  }
  if (constraint.kind === 'check' && constraint.expression !== null) {
    table.checkConstraints.push({ name: constraint.name, expression: constraint.expression });
  }
  if (constraint.kind === 'foreign' && constraint.reference !== null) {
    table.foreignKeys.push({
      name: constraint.name,
      columns: constraint.columns,
      reference: constraint.reference
    });
  }
}

/** Adds a parsed column to a table, keeping the table-constraint bookkeeping in sync. */
export function addParsedColumn(table: ParsedTable, column: ParsedColumn): void {
  table.columns.push(column);
  if (column.primaryKey) table.primaryKeyColumns.push(column.name);
  if (column.unique) table.uniqueConstraints.push({ name: null, columns: [column.name] });
  if (column.reference !== null) {
    table.foreignKeys.push({ name: null, columns: [column.name], reference: column.reference });
  }
}

function applyColumnDefinition(table: ParsedTable, segment: string): void {
  const column = parseColumn(segment);
  if (column === null) return;
  addParsedColumn(table, column);
}

function parseCreateTable(rawText: string): ParsedTable | null {
  const cleaned = stripComments(rawText);
  const head = /^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?/i.exec(cleaned);
  if (head === null) return null;
  const start = head[0].length;
  const identified = takeIdentifier(cleaned.slice(start));
  if (identified === null) return null;
  const nameEnd = start + identified.leading + identified.length;
  const open = cleaned.indexOf('(', nameEnd);
  if (open === -1 || cleaned.slice(nameEnd, open).trim().length > 0) return null;
  const close = findMatchingParen(cleaned, open);
  const table: ParsedTable = {
    name: identified.name,
    columns: [],
    foreignKeys: [],
    primaryKeyColumns: [],
    uniqueConstraints: [],
    checkConstraints: []
  };
  for (const segment of splitTopLevel(rawText.slice(open + 1, close), ',')) {
    if (isTableConstraintSegment(segment)) applyTableConstraint(table, segment);
    else applyColumnDefinition(table, segment);
  }
  return table;
}

function parseCreateIndex(text: string): ParsedIndex | null {
  const head = /^CREATE\s+(UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?/i.exec(text);
  if (head === null) return null;
  const named = takeIdentifier(text.slice(head[0].length));
  if (named === null) return null;
  const onHead = /^ON\s+/i.exec(named.rest);
  if (onHead === null) return null;
  const target = takeIdentifier(named.rest.slice(onHead[0].length));
  if (target === null) return null;
  const open = target.rest.indexOf('(');
  if (open !== 0) return null;
  const close = findMatchingParen(target.rest, open);
  const columns = splitTopLevel(target.rest.slice(open + 1, close), ',').map(indexColumnOf);
  const whereMatch = /\bWHERE\s+([\s\S]+)$/i.exec(target.rest.slice(close + 1));
  return {
    name: named.name,
    table: target.name,
    unique: head[1] !== undefined && head[1].trim().length > 0,
    columns,
    where: whereMatch === null ? null : stripComments(whereMatch[1] ?? '').trim()
  };
}

/**
 * `ALTER TABLE <table> ADD [COLUMN] <column definition>`.
 *
 * Other ALTER forms (rename/drop/table-rename) stay `other`: they remove or
 * rename information rather than adding a column the rules must judge, and the
 * checker never guesses a replacement name.
 */
function parseAddColumn(rawText: string): ParsedStatement | null {
  const cleaned = stripComments(rawText);
  const head = /^\s*ALTER\s+TABLE\s+/i.exec(cleaned);
  if (head === null) return null;
  const sub = cleaned.slice(head[0].length);
  const table = takeIdentifier(sub);
  if (table === null) return null;
  const add = /^ADD\s+(?:COLUMN\s+)?/i.exec(table.rest);
  if (add === null) return null;
  // `stripComments` preserves offsets, so the clean-text column start is the raw
  // one. Slice the RAW tail: `parseColumn` reads the structural shape from a
  // stripped copy but tests the original text for `/* nullable: ... */`, and a
  // stripped segment would always answer false for an ALTER-added column.
  const restOffset = table.leading + sub.trimStart().length - table.rest.length;
  const columnStart = head[0].length + restOffset + add[0].length;
  const column = parseColumn(rawText.slice(columnStart));
  if (column === null) return null;
  return { kind: 'add-column', table: table.name, column, text: cleaned.trim() };
}

function indexColumnOf(column: string): string {
  const structural = stripComments(column).trim();
  const identified = takeIdentifier(structural);
  return identified === null ? structural : identified.name;
}

/** Parse one script into the statements the rules read. */
export function parseSqlStatements(text: string): ParsedStatement[] {
  const out: ParsedStatement[] = [];
  for (const raw of splitSqlStatements(text)) {
    const statement = stripComments(raw).trim();
    if (statement.length === 0) continue;
    const table = parseCreateTable(raw);
    if (table !== null) {
      out.push({ kind: 'create-table', table, text: statement });
      continue;
    }
    const index = parseCreateIndex(statement);
    if (index !== null) {
      out.push({ kind: 'create-index', index, text: statement });
      continue;
    }
    const added = parseAddColumn(raw);
    if (added !== null) {
      out.push(added);
      continue;
    }
    out.push({ kind: 'other', text: statement });
  }
  return out;
}

export { SqlParseError };
