// tests/unit/services/db-check/db-check-migrations.test.ts
//
// Behaviour coverage for migration-tree discovery: explicit and discovered
// directory resolution (including ambiguity and unreadable directories),
// numeric version sorting with raw-prefix and filename tie-breaks, SQL
// partitioning, migration classification, pairing keys and up/down ordering.
//
// Dimensions covered: behavior, integration, render.
// Omitted:
//   a11y — refusals are typed DbCheckInputError records; the CLI owns the text.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  compareMigrations,
  downMigrations,
  migrationKeys,
  readMigrationTree,
  resolveMigrationsDir,
  upMigrations,
  type MigrationFile
} from '../../../../src/services/db-check/db-check-migrations.js';
import { DbCheckInputError } from '../../../../src/services/db-check/db-check-types.js';

const fsState = vi.hoisted(() => ({ failReadPath: '' }));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    readFileSync: ((path: unknown, ...rest: unknown[]) => {
      if (
        typeof path === 'string' &&
        fsState.failReadPath !== '' &&
        path === fsState.failReadPath
      ) {
        throw new Error('simulated unreadable migration');
      }
      return (actual.readFileSync as (...args: unknown[]) => unknown)(path, ...rest);
    }) as typeof actual.readFileSync
  };
});

declareDimensions(
  'tests/unit/services/db-check/db-check-migrations.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'refusals are typed DbCheckInputError values; the CLI renders their text'
    }
  ]
);

const roots: string[] = [];

afterEach(() => {
  fsState.failReadPath = '';
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-db-migrations-'));
  roots.push(root);
  return root;
}

function writeFile(dir: string, name: string, body = ''): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, body, 'utf8');
  return path;
}

function caughtError(fn: () => unknown): DbCheckInputError {
  try {
    fn();
  } catch (error) {
    if (error instanceof DbCheckInputError) return error;
    throw error;
  }
  throw new Error('expected DbCheckInputError to be thrown');
}

function migration(file: string, version: string, direction: 'up' | 'down' = 'up'): MigrationFile {
  return { file, version, name: 'x', direction, sql: '' };
}

describe('(behavior) resolveMigrationsDir', () => {
  it('when an explicit directory exists, should resolve and return it', () => {
    // given: a root with an explicitly named migrations directory
    // when: the directory is resolved explicitly
    // then: the absolute path is returned
    const root = makeRoot();
    const explicit = join(root, 'custom-sql');
    mkdirSync(explicit, { recursive: true });

    const resolved = resolveMigrationsDir({ projectRoot: root, dirPath: explicit });

    expect(resolved).toBe(resolve(explicit));
  });

  it('when the explicit path is missing or is a file, should throw DIRECTORY_NOT_FOUND', () => {
    // given: a root with a file at the requested directory path
    // when: the explicit path points at the file
    // then: the refusal names the explicit path and the missing reason
    const root = makeRoot();
    const asFile = writeFile(root, 'not-a-dir', 'x');

    const error = caughtError(() => resolveMigrationsDir({ projectRoot: root, dirPath: asFile }));

    expect(error.reason).toBe('DIRECTORY_NOT_FOUND');
    expect(error.message).toContain(asFile);
    expect(error.candidates).toEqual([]);
  });

  it('when dirPath is blank or whitespace, should fall back to discovery', () => {
    // given: a root with a discoverable migrations directory
    // when: each blank spelling is passed
    // then: both discover the single candidate
    const root = makeRoot();
    const dir = join(root, 'src', 'migrations');
    mkdirSync(dir, { recursive: true });

    const blank = resolveMigrationsDir({ projectRoot: root, dirPath: '   ' });
    const empty = resolveMigrationsDir({ projectRoot: root, dirPath: '' });

    expect(blank).toBe(resolve(dir));
    expect(empty).toBe(resolve(dir));
  });

  it('when no candidate directory exists, should throw NO_MIGRATIONS_DIR', () => {
    // given: an empty project root with a file where migrations could be
    // when: discovery runs with no dirPath
    // then: the refusal reports no migrations directory
    const root = makeRoot();
    writeFile(root, 'migrations', 'not a directory');

    const error = caughtError(() => resolveMigrationsDir({ projectRoot: root }));

    expect(error.reason).toBe('NO_MIGRATIONS_DIR');
    expect(error.message).toContain(root);
    expect(error.candidates).toEqual([]);
  });

  it('when exactly one candidate prefix exists, should return it without ambiguity', () => {
    // given: only the database/migrations prefix exists
    // when: discovery runs
    // then: that candidate is returned
    const root = makeRoot();
    const dir = join(root, 'database', 'migrations');
    mkdirSync(dir, { recursive: true });

    const resolved = resolveMigrationsDir({ projectRoot: root });

    expect(resolved).toBe(resolve(dir));
  });

  it('when multiple candidate prefixes exist, should refuse with AMBIGUOUS_MIGRATIONS_DIR', () => {
    // given: two discovery candidates under the same root
    // when: discovery runs
    // then: both candidates are named in the refusal
    const root = makeRoot();
    mkdirSync(join(root, 'migrations'), { recursive: true });
    mkdirSync(join(root, 'db', 'migrations'), { recursive: true });

    const error = caughtError(() => resolveMigrationsDir({ projectRoot: root }));

    expect(error.reason).toBe('AMBIGUOUS_MIGRATIONS_DIR');
    expect(error.message).toContain('found 2 migrations directories');
    expect(error.candidates).toEqual(['migrations', 'db/migrations']);
  });
});

describe('(behavior) compareMigrations ordering', () => {
  it('when versions differ numerically, should sort 9 before 10', () => {
    // given: migrations with numeric versions 9 and 10
    // when: compared in both directions
    // then: numeric order wins over lexicographic order
    const nine = migration('a', '9');
    const ten = migration('b', '10');

    const forward = compareMigrations(nine, ten);
    const reverse = compareMigrations(ten, nine);

    expect(forward).toBeLessThan(0);
    expect(reverse).toBeGreaterThan(0);
  });

  it('when numeric versions tie, should break the tie by raw version prefix', () => {
    // given: two migrations with numerically equal versions "001" and "1"
    // when: compared
    // then: the raw prefix decides deterministically
    const padded = migration('z', '001');
    const plain = migration('a', '1');

    const result = compareMigrations(padded, plain);

    expect(result).toBe('001'.localeCompare('1'));
    expect(result).not.toBe(0);
  });

  it('when version and raw prefix tie, should break the tie by file name', () => {
    // given: two migrations with identical version prefixes and different files
    // when: compared
    // then: the file name orders them and identical entries compare equal
    const first = migration('a.sql', '1');
    const second = migration('b.sql', '1');

    const result = compareMigrations(first, second);

    expect(result).toBe('a.sql'.localeCompare('b.sql'));
    expect(compareMigrations(first, first)).toBe(0);
  });
});

describe('(integration) readMigrationTree over a real temp directory', () => {
  it('when the directory is missing, should throw DIRECTORY_NOT_FOUND as unreadable', () => {
    // given: a directory path that does not exist
    // when: the tree is read
    // then: the refusal says the directory is unreadable
    const root = makeRoot();
    const missing = join(root, 'nope');

    const error = caughtError(() => readMigrationTree(missing));

    expect(error.reason).toBe('DIRECTORY_NOT_FOUND');
    expect(error.message).toContain('migrations directory is unreadable');
    expect(error.message).toContain(missing);
  });

  it('when the directory holds no regular .sql files, should throw NO_SQL_FILES', () => {
    // given: a migrations dir containing only a nested dir and a markdown file
    // when: the tree is read
    // then: the refusal names the empty directory
    const root = makeRoot();
    const dir = join(root, 'migrations');
    mkdirSync(join(dir, 'nested'), { recursive: true });
    writeFile(dir, 'README.md', 'docs');

    const error = caughtError(() => readMigrationTree(dir));

    expect(error.reason).toBe('NO_SQL_FILES');
    expect(error.message).toContain(dir);
  });

  it('when the directory is unreadable because it is a file, should throw DIRECTORY_NOT_FOUND', () => {
    // given: a file path passed as the migrations directory
    // when: the tree is read
    // then: the readdir failure is wrapped as DIRECTORY_NOT_FOUND
    const root = makeRoot();
    const asFile = writeFile(root, 'migrations-file', 'x');

    const error = caughtError(() => readMigrationTree(asFile));

    expect(error.reason).toBe('DIRECTORY_NOT_FOUND');
    expect(error.message).toContain('unreadable');
  });

  it('when a .sql file cannot be read, should throw UNREADABLE_MIGRATION naming it', () => {
    // given: a valid directory whose up migration read is made to fail
    // when: the tree is read
    // then: the read failure refuses with the migration file name
    const root = makeRoot();
    const dir = join(root, 'migrations');
    const path = writeFile(dir, '1_broken.up.sql', 'CREATE TABLE t (id INT);');
    fsState.failReadPath = path;

    const error = caughtError(() => readMigrationTree(dir));

    expect(error.reason).toBe('UNREADABLE_MIGRATION');
    expect(error.message).toContain('1_broken.up.sql');
    expect(error.candidates).toEqual([]);
  });

  it('when a directory mixes migrations, seeds and other files, should partition and sort them', () => {
    // given: migrations across numeric versions plus a seed SQL and a README
    // when: the tree is read
    // then: every .sql name is tracked, non-sql and dirs are separated, migrations sort numerically
    const root = makeRoot();
    const dir = join(root, 'migrations');
    writeFile(dir, '2_one.up.sql', 'CREATE TABLE a (id INT);');
    writeFile(dir, '2_one.down.sql', 'DROP TABLE a;');
    writeFile(dir, '10_two.up.sql', 'CREATE TABLE b (id INT);');
    writeFile(dir, 'seed.sql', 'INSERT INTO a VALUES (1);');
    writeFile(dir, 'NOTES.md', 'notes');
    mkdirSync(join(dir, 'nested'), { recursive: true });

    const tree = readMigrationTree(dir);

    expect(tree.dir).toBe(dir);
    expect(tree.sqlFiles).toEqual(['10_two.up.sql', '2_one.down.sql', '2_one.up.sql', 'seed.sql']);
    expect(tree.otherFiles).toEqual(['NOTES.md']);
    expect(
      tree.migrations.map((entry) => `${entry.version}_${entry.name}.${entry.direction}`)
    ).toEqual(['2_one.down', '2_one.up', '10_two.up']);
    expect(tree.migrations[1]).toEqual({
      file: join(dir, '2_one.up.sql'),
      version: '2',
      name: 'one',
      direction: 'up',
      sql: 'CREATE TABLE a (id INT);'
    });
    expect(tree.bodies.get(join(dir, 'seed.sql'))).toBe('INSERT INTO a VALUES (1);');
  });

  it('when migration filenames use uppercase extensions and directions, should classify them', () => {
    // given: a migration written with uppercase suffix and direction
    // when: the tree is read
    // then: the pattern matches case-insensitively and direction lowercases to up
    const root = makeRoot();
    const dir = join(root, 'migrations');
    writeFile(dir, '11_UPPER.UP.SQL', 'CREATE TABLE c (id INT);');

    const tree = readMigrationTree(dir);

    expect(tree.migrations).toHaveLength(1);
    expect(tree.migrations[0]).toMatchObject({
      version: '11',
      name: 'UPPER',
      direction: 'up'
    });
  });
});

describe('(behavior) migrationKeys and up/down order', () => {
  it('when migrations contain paired, up-only and down-only files, should map each key', () => {
    // given: a tree with paired, up-only and down-only migrations
    // when: pairing keys are computed
    // then: each logical migration reports which directions exist
    const root = makeRoot();
    const dir = join(root, 'migrations');
    writeFile(dir, '2_pair.up.sql', 'CREATE TABLE a (id INT);');
    writeFile(dir, '2_pair.down.sql', 'DROP TABLE a;');
    writeFile(dir, '3_uponly.up.sql', 'CREATE TABLE b (id INT);');
    writeFile(dir, '4_downonly.down.sql', 'DROP TABLE c;');
    const tree = readMigrationTree(dir);

    const keys = migrationKeys(tree);

    expect(keys.get('2_pair')).toEqual({ up: true, down: true });
    expect(keys.get('3_uponly')).toEqual({ up: true, down: false });
    expect(keys.get('4_downonly')).toEqual({ up: false, down: true });
    expect(keys.size).toBe(3);
  });

  it('when up and down migrations are requested, should sort ups ascending and downs descending', () => {
    // given: two versions each with up and down files
    // when: both directions are selected
    // then: ups apply 1 then 2, and downs roll back 2 then 1
    const root = makeRoot();
    const dir = join(root, 'migrations');
    writeFile(dir, '1_a.up.sql', 'CREATE TABLE a1 (id INT);');
    writeFile(dir, '1_a.down.sql', 'DROP TABLE a1;');
    writeFile(dir, '2_b.up.sql', 'CREATE TABLE b1 (id INT);');
    writeFile(dir, '2_b.down.sql', 'DROP TABLE b1;');
    const tree = readMigrationTree(dir);

    const ups = upMigrations(tree);
    const downs = downMigrations(tree);

    expect(ups.map((entry) => entry.file.replaceAll('\\', '/').split('/').pop())).toEqual([
      '1_a.up.sql',
      '2_b.up.sql'
    ]);
    expect(downs.map((entry) => entry.file.replaceAll('\\', '/').split('/').pop())).toEqual([
      '2_b.down.sql',
      '1_a.down.sql'
    ]);
  });
});

describe('(render) tree record shape', () => {
  it('when a tree is read, should expose dir, migrations, sqlFiles, otherFiles and bodies', () => {
    // given: a minimal valid migration tree
    // when: the tree is read
    // then: the top-level keys match the documented MigrationTree shape
    const root = makeRoot();
    const dir = join(root, 'migrations');
    writeFile(dir, '1_init.up.sql', 'CREATE TABLE t (id INT);');

    const tree = readMigrationTree(dir);

    expect(Object.keys(tree).sort()).toEqual([
      'bodies',
      'dir',
      'migrations',
      'otherFiles',
      'sqlFiles'
    ]);
  });
});
