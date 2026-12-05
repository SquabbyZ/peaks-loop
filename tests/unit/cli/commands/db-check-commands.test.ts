import { afterEach, describe, expect, it } from 'vitest';
import { Command, CommanderError } from 'commander';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerDbCheckCommands } from '../../../../src/cli/commands/db-check-commands.js';
import {
  readMigrationTree,
  upMigrations
} from '../../../../src/services/db-check/db-check-migrations.js';
import { parseSqlStatements } from '../../../../src/services/db-check/db-check-sql-parse.js';
import {
  DB_CHECK_ADDITIVE_RULE_IDS,
  DB_CHECK_ALL_RULE_IDS,
  DB_CHECK_RULE_IDS
} from '../../../../src/services/db-check/db-check-types.js';

const FIXTURES = fileURLToPath(new URL('../../../fixtures/db-check/', import.meta.url));
const VALID = join(FIXTURES, 'valid');

type Violation = { ruleId: string; file: string; message: string; suggestion: string };
type Envelope = {
  ok: boolean;
  code?: string;
  data: {
    migrations: { dir: string; fileCount: number; pairCount: number };
    dialect: string;
    violations: Violation[];
    rulesEvaluated: string[];
    liveChecks: { idempotency: boolean; downRollback: boolean; emptyApply: boolean };
    candidates?: string[];
  };
  nextActions: string[];
};

function newProgram(io: { stdout(s: string): void; stderr(s: string): void }): Command {
  const program = new Command();
  registerDbCheckCommands(program, io);
  return program;
}

/** Commander calls `process.exit` by default; tests catch the thrown error instead. */
function withExitOverride(
  program: Command,
  io: { stdout(s: string): void; stderr(s: string): void }
): void {
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  for (const child of program.commands) withExitOverride(child, io);
}

/** A copy of the valid tree with one extra paired migration and no snapshot. */
function treeWithExtraMigration(
  root: string,
  version: string,
  name: string,
  upSql: string,
  downSql: string
): string {
  const tree = join(root, 'extra-migrations');
  cpSync(VALID, tree, { recursive: true });
  rmSync(join(tree, 'expected-schema.txt'), { force: true });
  writeFileSync(join(tree, `${version}_${name}.up.sql`), upSql);
  writeFileSync(join(tree, `${version}_${name}.down.sql`), downSql);
  return tree;
}

async function runJson(
  wsPath: string,
  args: string[]
): Promise<{ exitCode: number | undefined; stdout: string[]; parsed: Envelope }> {
  const { io, captured } = makeCapturedIo();
  const program = newProgram(io);
  await program.parseAsync([...args, '--project', wsPath, '--json'], { from: 'user' });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    stdout: captured.stdout,
    parsed: JSON.parse(captured.text()) as Envelope
  };
}

function ruleIdsOf(parsed: Envelope): string[] {
  return [...new Set(parsed.data.violations.map((entry) => entry.ruleId))].sort();
}

describe('peaks db check', () => {
  const ws = withTmpWorkspacePerTest('peaks-db-check-cli-');

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('when the migrations are valid, should exit 0 and report no violations', async () => {
    // given: a paired up/down migration tree that satisfies every rule
    // when: the checker runs with --json
    // then: the envelope is clean, every rule is evaluated, and every live check passed
    const { exitCode, stdout, parsed } = await runJson(ws().path, ['db', 'check', VALID]);

    expect(exitCode).toBe(0);
    expect(stdout).toHaveLength(1);
    expect(parsed.ok).toBe(true);
    expect(parsed.code).toBe('DB_CHECK_OK');
    expect(parsed.data.violations).toEqual([]);
    expect(parsed.data.rulesEvaluated).toEqual([...DB_CHECK_ALL_RULE_IDS]);
    expect(parsed.data.migrations.fileCount).toBe(6);
    expect(parsed.data.migrations.pairCount).toBe(3);
    expect(parsed.data.liveChecks).toEqual({
      idempotency: true,
      downRollback: true,
      emptyApply: true
    });
    expect(parsed.nextActions).toEqual([]);
  });

  it.each([...DB_CHECK_RULE_IDS, ...DB_CHECK_ADDITIVE_RULE_IDS])(
    'when only %s is broken, should exit 1 and report exactly that rule',
    async (ruleId) => {
      // given: a migration tree that breaks exactly one rule
      // when: the checker runs against it
      // then: the violation set names exactly that rule ID
      const fixture = join(FIXTURES, `broken-${ruleId.toLowerCase()}`);
      const { exitCode, parsed } = await runJson(ws().path, ['db', 'check', fixture]);

      expect(exitCode).toBe(1);
      expect(parsed.ok).toBe(false);
      expect(parsed.code).toBe('DB_CHECK_VIOLATIONS');
      expect(parsed.data.violations.length).toBeGreaterThan(0);
      expect(ruleIdsOf(parsed)).toEqual([ruleId]);
    }
  );

  it('when a migration has no down file, should report DB020 against a real rollback', async () => {
    // given: a copy of the valid tree with one down file removed
    // when: the checker applies every up and tries to roll back
    // then: DB020 is reported because the schema cannot return to empty
    const tree = join(ws().path, 'migrations');
    cpSync(VALID, tree, { recursive: true });
    rmSync(join(tree, '001_users.down.sql'));

    const { exitCode, parsed } = await runJson(ws().path, ['db', 'check', tree]);

    expect(exitCode).toBe(1);
    expect(ruleIdsOf(parsed)).toContain('DB020');
  });

  it('when expected-schema.txt does not match, should report DB021 after applying to an empty database', async () => {
    // given: the DB021 fixture, whose expected snapshot names a schema that is never created
    // when: the checker applies every up migration to a temporary database
    // then: the fingerprint mismatch is a violation, not a clean pass
    const { exitCode, parsed } = await runJson(ws().path, [
      'db',
      'check',
      join(FIXTURES, 'broken-db021')
    ]);

    expect(exitCode).toBe(1);
    expect(ruleIdsOf(parsed)).toEqual(['DB021']);
    expect(parsed.data.liveChecks.emptyApply).toBe(false);
  });

  it('when a database file sits at the project root, should report DB024', async () => {
    // given: a project root that carries a .db file
    // when: the checker runs against the valid tree in that project
    // then: the storage-hygiene rule reports it
    const root = ws().path;
    writeFileSync(join(root, 'local.db'), 'not a database');

    const { exitCode, parsed } = await runJson(root, ['db', 'check', VALID]);

    expect(exitCode).toBe(1);
    expect(ruleIdsOf(parsed)).toEqual(['DB024']);
  });

  it('when the migrations directory does not exist, should exit 2 with DB_CHECK_UNEVALUABLE', async () => {
    // given: a path with no migrations directory
    // when: the checker runs
    // then: the read failure is unevaluable, never a clean zero-violation result
    const missing = join(ws().path, 'missing-migrations');
    const { exitCode, parsed } = await runJson(ws().path, ['db', 'check', missing]);

    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('DB_CHECK_UNEVALUABLE');
    // a skipped check must not read as "0 violations"
    expect(parsed.data.violations).toBeNull();
    expect(parsed.data.rulesEvaluated).toBeNull();
  });

  it('when two positional directories are given, should refuse the excess argument', async () => {
    // given: the mistyped form `db check dir-a dir-b`
    // when: commander parses the extra positional
    // then: it is a commander excess-argument error, never a silent single-directory pass
    const { io, captured } = makeCapturedIo();
    const program = newProgram(io);
    withExitOverride(program, io);

    let failure: CommanderError | undefined;
    try {
      await program.parseAsync(['db', 'check', VALID, VALID, '--project', ws().path, '--json'], {
        from: 'user'
      });
    } catch (error) {
      if (!(error instanceof CommanderError)) throw error;
      failure = error;
    }

    expect(failure?.code).toBe('commander.excessArguments');
    expect(failure?.exitCode).toBe(1);
    expect(captured.text()).not.toContain('DB_CHECK_OK');
  });

  it('when ALTER TABLE ADD COLUMN adds a REAL money column, should report DB010', async () => {
    // given: a migration tree whose expand path adds `balance REAL` via ALTER TABLE
    // when: the column rules run over the parsed model
    // then: the added column is judged like a CREATE TABLE column (DB010)
    const tree = treeWithExtraMigration(
      ws().path,
      '003',
      'add_balance',
      'ALTER TABLE users ADD COLUMN balance REAL NOT NULL;\n',
      'ALTER TABLE users DROP COLUMN balance;\n'
    );

    const { exitCode, parsed } = await runJson(ws().path, ['db', 'check', tree]);

    expect(exitCode).toBe(1);
    expect(ruleIdsOf(parsed)).toEqual(['DB010']);
  });

  it('when ALTER TABLE ADD COLUMN adds an INTEGER money column, should stay clean', async () => {
    // given: the correctly typed expand path (`balance_cents INTEGER`)
    // when: the checker runs
    // then: the added column is visible AND passes DB010, so it is not silently absent
    const tree = treeWithExtraMigration(
      ws().path,
      '003',
      'add_balance_cents',
      'ALTER TABLE users ADD COLUMN balance_cents INTEGER NOT NULL;\n',
      'ALTER TABLE users DROP COLUMN balance_cents;\n'
    );

    const { exitCode, parsed } = await runJson(ws().path, ['db', 'check', tree]);

    expect(exitCode).toBe(0);
    expect(parsed.code).toBe('DB_CHECK_OK');
  });

  it('when a column carries an inline nullable reason, should read it for CREATE and ALTER columns', () => {
    // given: a CREATE column and an ALTER-added column, each with the documented comment, plus a bare ALTER one
    // when: the SQL parser reads the three statements
    // then: nullableReason is true for both commented columns and false for the bare one
    const [created] = parseSqlStatements(
      'CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT /* nullable: draft */);'
    );
    const [altered] = parseSqlStatements(
      'ALTER TABLE notes ADD COLUMN summary TEXT /* nullable: draft */;'
    );
    const [bare] = parseSqlStatements('ALTER TABLE notes ADD COLUMN plain TEXT;');

    const createColumn =
      created?.kind === 'create-table'
        ? created.table.columns.find((column) => column.name === 'body')
        : undefined;
    const alterColumn = altered?.kind === 'add-column' ? altered.column : undefined;
    const bareColumn = bare?.kind === 'add-column' ? bare.column : undefined;

    expect(createColumn?.nullableReason).toBe(true);
    expect(alterColumn?.name).toBe('summary');
    expect(alterColumn?.nullableReason).toBe(true);
    expect(bareColumn?.nullableReason).toBe(false);
  });

  it('when an ALTER-added column has no nullable reason, should report DB008', async () => {
    // given: an expand-contract column added without NOT NULL and without the comment
    // when: the checker runs
    // then: DB008 tells the author to add exactly that comment
    const tree = treeWithExtraMigration(
      ws().path,
      '003',
      'add_nickname',
      'ALTER TABLE users ADD COLUMN nickname VARCHAR(10);\n',
      'ALTER TABLE users DROP COLUMN nickname;\n'
    );

    const { exitCode, parsed } = await runJson(ws().path, ['db', 'check', tree]);

    expect(exitCode).toBe(1);
    expect(ruleIdsOf(parsed)).toEqual(['DB008']);
  });

  it('when an ALTER-added column carries a nullable reason, should not report DB008', async () => {
    // given: the same expand-contract column, now with the documented inline comment
    // when: the checker runs
    // then: the escape hatch works on the ALTER path (no false positive)
    const tree = treeWithExtraMigration(
      ws().path,
      '003',
      'add_nickname',
      'ALTER TABLE users ADD COLUMN nickname VARCHAR(10) /* nullable: optional */;\n',
      'ALTER TABLE users DROP COLUMN nickname;\n'
    );

    const { exitCode, parsed } = await runJson(ws().path, ['db', 'check', tree]);

    expect(exitCode).toBe(0);
    expect(parsed.code).toBe('DB_CHECK_OK');
  });

  it('when a migration seeds the schema_migrations ledger, should not fail DB017', async () => {
    // given: a paired migration that only INSERTs into schema_migrations
    // when: DB017 re-applies the repeatable (CREATE) schema
    // then: the ledger row is not re-inserted, so idempotency is not a false failure
    const tree = treeWithExtraMigration(
      ws().path,
      '003',
      'seed_ledger',
      "INSERT INTO schema_migrations (version, filename, checksum, applied_at) VALUES (3, '003_seed_ledger.up.sql', 'x', 0);\n",
      'DELETE FROM schema_migrations WHERE version = 3;\n'
    );

    const { exitCode, parsed } = await runJson(ws().path, ['db', 'check', tree]);

    expect(exitCode).toBe(0);
    expect(parsed.code).toBe('DB_CHECK_OK');
  });

  it('when migrations are numbered 9 and 10, should apply them in numeric order', () => {
    // given: a directory with a 9_ and a 10_ migration
    // when: the tree is read and ordered
    // then: 9 sorts before 10, unlike a string sort
    const dir = join(ws().path, 'ordered-migrations');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '9_nine.up.sql'), 'SELECT 9;\n');
    writeFileSync(join(dir, '10_ten.up.sql'), 'SELECT 10;\n');

    const ordered = upMigrations(readMigrationTree(dir)).map((migration) => migration.version);

    expect(ordered).toEqual(['9', '10']);
  });

  it('when the directory holds no .sql file, should exit 2', async () => {
    // given: an empty migrations directory
    // when: the checker runs
    // then: an empty directory is unevaluable, not "0 violations"
    const empty = join(ws().path, 'empty-migrations');
    mkdirSync(empty, { recursive: true });
    const { exitCode, parsed } = await runJson(ws().path, ['db', 'check', empty]);

    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('DB_CHECK_UNEVALUABLE');
  });

  it('when the SQL cannot be parsed, should exit 2', async () => {
    // given: a migration with an unterminated string literal
    // when: the checker runs
    // then: the unparsable statement is unevaluable
    const tree = join(ws().path, 'unparsable');
    mkdirSync(tree, { recursive: true });
    writeFileSync(join(tree, '010_bad.up.sql'), "CREATE TABLE x (a TEXT DEFAULT 'unterminated);\n");
    const { exitCode, parsed } = await runJson(ws().path, ['db', 'check', tree]);

    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('DB_CHECK_UNEVALUABLE');
  });

  it('when the dialect is not sqlite, should exit 2', async () => {
    // given: an explicit postgres dialect
    // when: the checker runs
    // then: an unsupported dialect is unevaluable, never a partial check
    const { io, captured } = makeCapturedIo();
    await newProgram(io).parseAsync(
      ['db', 'check', VALID, '--dialect', 'postgres', '--project', ws().path, '--json'],
      { from: 'user' }
    );

    expect(process.exitCode).toBe(2);
    const parsed = JSON.parse(captured.text()) as Envelope;
    expect(parsed.code).toBe('DB_CHECK_UNEVALUABLE');
  });

  it('when no migrations directory is discoverable, should exit 2', async () => {
    // given: an empty project root
    // when: the checker runs without a directory argument
    // then: discovery failure is unevaluable
    const { exitCode, parsed } = await runJson(ws().path, ['db', 'check']);

    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('DB_CHECK_UNEVALUABLE');
  });

  it('when --json is not passed, should print the rule ID, location, and a fix suggestion', async () => {
    // given: the DB001 fixture
    // when: the checker runs without --json
    // then: the human text names the rule, the file, and the fix
    const { io, captured } = makeCapturedIo();
    await newProgram(io).parseAsync(
      ['db', 'check', join(FIXTURES, 'broken-db001'), '--project', ws().path],
      { from: 'user' }
    );

    expect(process.exitCode).toBe(1);
    const text = captured.text();
    expect(text).toContain('DB001');
    expect(text).toContain('fix:');
    expect(text).toContain('probe_item');
  });

  it('when --help runs, should list every rule, the exit codes, and the discovery order', async () => {
    // given: a program with the db group and exitOverride applied to every command
    // when: `db check --help` runs
    // then: Commander exits 0 and the help names the fixed contract
    const { io, captured } = makeCapturedIo();
    const program = newProgram(io);
    const applyOverride = (command: Command): void => {
      command.exitOverride();
      command.configureOutput({
        writeOut: (text) => io.stdout(text),
        writeErr: (text) => io.stderr(text)
      });
      for (const child of command.commands) applyOverride(child);
    };
    applyOverride(program);

    let helpExit: number | undefined;
    try {
      await program.parseAsync(['db', 'check', '--help'], { from: 'user' });
    } catch (error) {
      if (!(error instanceof CommanderError)) throw error;
      helpExit = error.exitCode;
    }

    expect(helpExit).toBe(0);
    const text = captured.text();
    for (const ruleId of DB_CHECK_ALL_RULE_IDS) expect(text).toContain(ruleId);
    expect(text).toContain('Exit codes:');
    expect(text).toContain('Migration discovery');
  });
});
