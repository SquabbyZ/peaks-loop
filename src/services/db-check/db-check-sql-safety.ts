/**
 * The migration-SQL safety gate for `peaks db check`.
 *
 * DB017 / DB020 / DB021 execute migration SQL in-process against a throwaway
 * SQLite file in the OS temp directory. The migration tree being checked is a
 * TRUSTED local developer input — the checker never fetches or generates SQL —
 * and this module is defense in depth on top of that trust boundary: only
 * statements that cannot reach outside the temporary database are executed.
 *
 * A statement whose leading keyword is not on the conservative allowlist is
 * refused, and the explicit escape hatches SQLite offers (ATTACH / DETACH,
 * VACUUM INTO, load_extension(), writable_schema, a PRAGMA naming a path) are
 * refused by name so the refusal message says exactly what was attempted.
 * Rejected SQL is never handed to `db.exec`.
 */

import { skipNonCode, splitSqlStatements, stripComments } from './db-check-sql.js';

/** Statements that can only touch the current (throwaway) database. */
const ALLOWED_LEADING_KEYWORDS = new Set([
  'ALTER',
  'ANALYZE',
  'BEGIN',
  'COMMIT',
  'CREATE',
  'DELETE',
  'DROP',
  'END',
  'INSERT',
  'PRAGMA',
  'REINDEX',
  'RELEASE',
  'REPLACE',
  'ROLLBACK',
  'SAVEPOINT',
  'SELECT',
  'UPDATE',
  'WITH'
]);

type ForbiddenFragment = { pattern: RegExp; reason: string };

const FORBIDDEN_FRAGMENTS: readonly ForbiddenFragment[] = [
  {
    pattern: /\bATTACH\b/i,
    reason: 'ATTACH is never executed; a migration may not open another database file'
  },
  {
    pattern: /\bDETACH\b/i,
    reason: 'DETACH is never executed; a migration may not manage another database file'
  },
  {
    pattern: /\bVACUUM\s+INTO\b/i,
    reason: 'VACUUM INTO is never executed; it writes a file outside the temporary database'
  },
  {
    pattern: /\bLOAD_EXTENSION\s*\(/i,
    reason: 'load_extension() is never executed; it can load native code into this process'
  }
];

/** PRAGMAs that take a directory or file regardless of how it is spelled. */
const FILE_PATH_PRAGMAS = new Set(['data_store_directory', 'temp_store_directory']);

const PRAGMA_HEAD =
  /^PRAGMA\s+(?:[A-Za-z_][A-Za-z0-9_$]*\s*\.\s*)?("[^"]*"|'[^']*'|`[^`]*`|\[[^\]]*\]|[A-Za-z_][A-Za-z0-9_$]*)/i;
const FILE_PATH_SHAPE = /[A-Za-z]:[\\/]|[\\/]/;

/**
 * The statement text with comments, string literals, and quoted identifiers
 * blanked out. Keyword scanning runs on this copy, so a default value such as
 * `'attach'` is never mistaken for the ATTACH statement.
 */
function codeOnly(text: string): string {
  const out = text.split('');
  let index = 0;
  while (index < text.length) {
    const next = skipNonCode(text, index);
    if (next !== index) {
      for (let at = index; at < next; at += 1) {
        if (out[at] !== '\n') out[at] = ' ';
      }
      index = next;
      continue;
    }
    index += 1;
  }
  return out.join('');
}

function firstKeyword(code: string): string {
  const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(code.trim());
  return (match?.[0] ?? '').toUpperCase();
}

function pragmaName(statement: string): string {
  const match = PRAGMA_HEAD.exec(statement);
  const raw = match?.[1] ?? '';
  return raw
    .replace(/^["'`[]/, '')
    .replace(/["'`\]]$/, '')
    .toLowerCase();
}

function unsafePragmaReason(statement: string): string | null {
  const name = pragmaName(statement);
  if (name === 'writable_schema') {
    return 'PRAGMA writable_schema is never executed; it can corrupt SQLite schema protection';
  }
  if (FILE_PATH_PRAGMAS.has(name)) {
    return `PRAGMA ${name} is never executed; it can point SQLite at a file outside the temporary database`;
  }
  if (FILE_PATH_SHAPE.test(statement)) {
    return 'a PRAGMA naming a file path is never executed; it can reach outside the temporary database';
  }
  return null;
}

/**
 * Why `sql` must not be executed, or `null` when every statement is safe.
 * The caller refuses the whole migration on the first unsafe statement.
 */
export function unsafeMigrationReason(sql: string): string | null {
  for (const raw of splitSqlStatements(sql)) {
    const structural = stripComments(raw).trim();
    if (structural.length === 0) continue;
    const code = codeOnly(structural);
    const forbidden = FORBIDDEN_FRAGMENTS.find(({ pattern }) => pattern.test(code));
    if (forbidden !== undefined) return forbidden.reason;
    const leading = firstKeyword(code);
    if (!ALLOWED_LEADING_KEYWORDS.has(leading)) {
      const label = leading.length > 0 ? `"${leading}"` : 'an unreadable';
      return `the ${label} statement is not on the migration allowlist`;
    }
    if (leading === 'PRAGMA') {
      const reason = unsafePragmaReason(structural);
      if (reason !== null) return reason;
    }
  }
  return null;
}
