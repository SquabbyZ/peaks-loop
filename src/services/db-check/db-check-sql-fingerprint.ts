/** The live schema fingerprint and integrity reading for `peaks db check`. */

import { pragmaValue, type SqliteDatabase } from '../sqlite/sqlite-driver.js';

function quoteIdentifier(name: string): string {
  return `"${name.split('"').join('""')}"`;
}

function columnNames(
  db: SqliteDatabase,
  pragma: 'table_info' | 'index_info',
  name: string
): string[] {
  const rows = db.prepare(`PRAGMA ${pragma}(${quoteIdentifier(name)})`).all() as Array<
    Record<string, unknown>
  >;
  return rows.map((row) => {
    const value = row['name'];
    return typeof value === 'string' ? value : '';
  });
}

/** A deterministic, sorted description of every user object in the database. */
export function schemaFingerprint(db: SqliteDatabase): string[] {
  const rows = db
    .prepare(
      "SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name"
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((row) => {
    const type = String(row['type']);
    const name = String(row['name']);
    if (type === 'table') return `table:${name}[${columnNames(db, 'table_info', name).join(',')}]`;
    if (type === 'index') return `index:${name}[${columnNames(db, 'index_info', name).join(',')}]`;
    return `${type}:${name}[]`;
  });
}

/** `PRAGMA integrity_check` must answer `ok`; anything else is a reportable value. */
export function integrityCheckValue(db: SqliteDatabase): string {
  return String(pragmaValue(db, 'integrity_check'));
}
