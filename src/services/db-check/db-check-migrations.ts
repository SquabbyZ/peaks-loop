/**
 * Migration-tree discovery for `peaks db check`.
 *
 * A migration file is `NNN_description.up.sql` or `.down.sql`. Any other `.sql`
 * file in the directory (a seed, a view, a PRAGMA file) is read for the connection
 * -PRAGMA rule but is not a migration and is ignored by pairing.
 */

import { existsSync, readdirSync, readFileSync, statSync, type Dirent } from 'node:fs';
import { join, resolve } from 'node:path';

import { toDisplayPath } from '../scan/api-diff-types.js';
import { DbCheckInputError } from './db-check-types.js';

const DISCOVERY_PREFIXES = [
  'migrations',
  'db/migrations',
  'database/migrations',
  'src/db/migrations',
  'src/migrations'
] as const;

const MIGRATION_PATTERN = /^(\d+)_([A-Za-z0-9_]+)\.(up|down)\.sql$/i;

export type MigrationFile = {
  file: string;
  version: string;
  name: string;
  direction: 'up' | 'down';
  sql: string;
};

export type MigrationTree = {
  dir: string;
  /** Absolute paths of migration files, sorted by version then direction. */
  migrations: MigrationFile[];
  /** Every `.sql` file name in the directory, sorted. */
  sqlFiles: string[];
  /** Every non-`.sql` file name in the directory, sorted. */
  otherFiles: string[];
  /** Contents of every `.sql` file, keyed by absolute path. */
  bodies: ReadonlyMap<string, string>;
};

function isDirectory(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory();
}

/** The one migrations directory, or a refusal naming the candidates. */
export function resolveMigrationsDir(options: {
  projectRoot: string;
  dirPath?: string | undefined;
}): string {
  const explicit = options.dirPath?.trim();
  if (explicit !== undefined && explicit !== '') {
    const absolute = resolve(explicit);
    if (!isDirectory(absolute)) {
      throw new DbCheckInputError(
        'DIRECTORY_NOT_FOUND',
        `migrations directory not found: ${explicit}`,
        []
      );
    }
    return absolute;
  }
  const candidates = DISCOVERY_PREFIXES.map((prefix) => join(options.projectRoot, prefix)).filter(
    (candidate) => isDirectory(candidate)
  );
  if (candidates.length === 0) {
    throw new DbCheckInputError(
      'NO_MIGRATIONS_DIR',
      `no migrations directory found under ${options.projectRoot}`,
      []
    );
  }
  if (candidates.length > 1) {
    const display = candidates.map((candidate) => toDisplayPath(options.projectRoot, candidate));
    throw new DbCheckInputError(
      'AMBIGUOUS_MIGRATIONS_DIR',
      `found ${candidates.length} migrations directories; name one explicitly: ${display.join(', ')}`,
      display
    );
  }
  const [only] = candidates;
  if (only === undefined) {
    throw new DbCheckInputError(
      'NO_MIGRATIONS_DIR',
      `no migrations directory found under ${options.projectRoot}`,
      []
    );
  }
  return only;
}

/**
 * Numeric version order: `9_` sorts BEFORE `10_`, unlike a string sort. The
 * version prefix is digits only (enforced by MIGRATION_PATTERN), and a leading
 * zero is a tie broken by the raw prefix so `001` and `1` stay deterministic.
 */
export function compareMigrations(a: MigrationFile, b: MigrationFile): number {
  const byNumber = Number(a.version) - Number(b.version);
  if (byNumber !== 0) return byNumber;
  const byRaw = a.version.localeCompare(b.version);
  if (byRaw !== 0) return byRaw;
  return a.file.localeCompare(b.file);
}

function readEntries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    throw new DbCheckInputError(
      'DIRECTORY_NOT_FOUND',
      `migrations directory is unreadable: ${dir}`,
      []
    );
  }
}

function partitionSqlFiles(entries: Dirent[]): {
  sqlFiles: string[];
  otherFiles: string[];
} {
  const sqlFiles: string[] = [];
  const otherFiles: string[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (entry.name.toLowerCase().endsWith('.sql')) sqlFiles.push(entry.name);
    else otherFiles.push(entry.name);
  }
  sqlFiles.sort();
  otherFiles.sort();
  return { sqlFiles, otherFiles };
}

function classifyMigration(name: string, absolute: string, sql: string): MigrationFile | null {
  const match = MIGRATION_PATTERN.exec(name);
  if (match === null) return null;
  return {
    file: absolute,
    version: match[1] ?? '',
    name: match[2] ?? '',
    direction: (match[3] ?? 'up').toLowerCase() === 'down' ? 'down' : 'up',
    sql
  };
}

function readBodies(dir: string, sqlFiles: readonly string[]): Map<string, string> {
  const bodies = new Map<string, string>();
  for (const name of sqlFiles) {
    const absolute = join(dir, name);
    try {
      bodies.set(absolute, readFileSync(absolute, 'utf8'));
    } catch {
      throw new DbCheckInputError('UNREADABLE_MIGRATION', `cannot read migration: ${name}`, []);
    }
  }
  return bodies;
}

export function readMigrationTree(dir: string): MigrationTree {
  const { sqlFiles, otherFiles } = partitionSqlFiles(readEntries(dir));
  if (sqlFiles.length === 0) {
    throw new DbCheckInputError(
      'NO_SQL_FILES',
      `no .sql files in the migrations directory: ${dir}`,
      []
    );
  }
  const bodies = readBodies(dir, sqlFiles);
  const migrations = sqlFiles
    .map((name) => classifyMigration(name, join(dir, name), bodies.get(join(dir, name)) ?? ''))
    .filter((migration): migration is MigrationFile => migration !== null)
    .sort(compareMigrations);
  return { dir, migrations, sqlFiles, otherFiles, bodies };
}

/** `NNN_name` keys for pairing: one entry per logical migration. */
export function migrationKeys(tree: MigrationTree): Map<string, { up: boolean; down: boolean }> {
  const keys = new Map<string, { up: boolean; down: boolean }>();
  for (const migration of tree.migrations) {
    const key = `${migration.version}_${migration.name}`;
    const entry = keys.get(key) ?? { up: false, down: false };
    entry[migration.direction] = true;
    keys.set(key, entry);
  }
  return keys;
}

/** The up migrations in apply order. */
export function upMigrations(tree: MigrationTree): MigrationFile[] {
  return tree.migrations.filter((migration) => migration.direction === 'up');
}

/** The down migrations in the reverse of apply order. */
export function downMigrations(tree: MigrationTree): MigrationFile[] {
  return tree.migrations.filter((migration) => migration.direction === 'down').reverse();
}
