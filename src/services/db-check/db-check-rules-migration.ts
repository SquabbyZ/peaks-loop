/**
 * Migration-level static rules for `peaks db check`: DB016 (pairing),
 * DB018 (schema_migrations ledger), DB019 (connection PRAGMAs), and DB024
 * (a database file inside the repository).
 */

import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { migrationKeys, type MigrationTree } from './db-check-migrations.js';
import type { ParsedTable } from './db-check-sql-types.js';
import { violation, type DbCheckViolation } from './db-check-types.js';

const SCHEMA_MIGRATIONS_COLUMNS = ['version', 'filename', 'checksum', 'applied_at'];

const REQUIRED_PRAGMAS: ReadonlyArray<{ name: string; pattern: RegExp }> = [
  { name: 'foreign_keys = ON', pattern: /PRAGMA\s+foreign_keys\s*=\s*ON\b/i },
  { name: 'journal_mode = WAL', pattern: /PRAGMA\s+journal_mode\s*=\s*WAL\b/i },
  { name: 'synchronous = NORMAL', pattern: /PRAGMA\s+synchronous\s*=\s*NORMAL\b/i },
  { name: 'busy_timeout = <ms>', pattern: /PRAGMA\s+busy_timeout\s*=\s*\d+/i },
  { name: 'trusted_schema = OFF', pattern: /PRAGMA\s+trusted_schema\s*=\s*OFF\b/i }
];

const DATABASE_FILE = /\.(?:db|sqlite|sqlite3)$/i;

export function ruleMigrationPairing(tree: MigrationTree, displayDir: string): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const [key, entry] of migrationKeys(tree)) {
    if (entry.up && !entry.down) {
      out.push(
        violation(
          'DB016',
          displayDir,
          `migration "${key}" has a .up.sql but no .down.sql`,
          `Add ${key}.down.sql so the migration can be rolled back.`
        )
      );
    }
    if (!entry.up && entry.down) {
      out.push(
        violation(
          'DB016',
          displayDir,
          `migration "${key}" has a .down.sql but no .up.sql`,
          `Add ${key}.up.sql, or remove the orphan down file.`
        )
      );
    }
  }
  return out;
}

export function ruleSchemaMigrationsLedger(
  tables: readonly ParsedTable[],
  displayDir: string
): DbCheckViolation[] {
  const ledger = tables.find((table) => table.name === 'schema_migrations');
  if (ledger === undefined) {
    return [
      violation(
        'DB018',
        displayDir,
        'no schema_migrations table is created by the migrations',
        'Add a migration that creates schema_migrations (version, filename, checksum, applied_at).'
      )
    ];
  }
  const columns = new Set(ledger.columns.map((column) => column.name));
  const missing = SCHEMA_MIGRATIONS_COLUMNS.filter((column) => !columns.has(column));
  if (missing.length === 0) return [];
  return [
    violation(
      'DB018',
      displayDir,
      `schema_migrations is missing ${missing.join(', ')}`,
      'Record version, filename, checksum, and applied_at for every applied migration.'
    )
  ];
}

export function ruleConnectionPragmas(tree: MigrationTree, displayDir: string): DbCheckViolation[] {
  const text = [...tree.bodies.values()].join('\n');
  const missing = REQUIRED_PRAGMAS.filter((pragma) => !pragma.pattern.test(text)).map(
    (pragma) => pragma.name
  );
  if (missing.length === 0) return [];
  return [
    violation(
      'DB019',
      displayDir,
      `connection PRAGMAs are not set: ${missing.join(', ')}`,
      'Declare every required PRAGMA (foreign_keys, journal_mode, synchronous, busy_timeout, trusted_schema) in a .sql file.'
    )
  ];
}

export function ruleDatabaseFiles(
  tree: MigrationTree,
  projectRoot: string,
  displayDir: string,
  displayFile: (absolutePath: string) => string
): DbCheckViolation[] {
  const out: DbCheckViolation[] = [];
  for (const name of tree.otherFiles) {
    if (!DATABASE_FILE.test(name)) continue;
    out.push(
      violation(
        'DB024',
        displayFile(join(tree.dir, name)),
        `database file "${name}" is inside the migrations directory`,
        'Keep the database file out of the repository; connect to it from an untracked path.'
      )
    );
  }
  let rootEntries: string[] = [];
  try {
    rootEntries = readdirSync(projectRoot);
  } catch {
    rootEntries = [];
  }
  for (const name of rootEntries) {
    if (!DATABASE_FILE.test(name)) continue;
    out.push(
      violation(
        'DB024',
        displayFile(join(projectRoot, name)),
        `database file "${name}" is at the project root`,
        'Keep database files out of the repository; add them to .gitignore and store them elsewhere.'
      )
    );
  }
  return out;
}
