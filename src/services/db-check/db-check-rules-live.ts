/**
 * The live rules for `peaks db check`: DB017 (idempotent apply), DB020 (down
 * rollback), and DB021 (all up migrations apply to an empty database).
 *
 * Each rule opens its own temporary SQLite file, so one rule failing cannot
 * change what another observes.
 *
 * TRUSTED TREE + DEFENSE IN DEPTH: the migration tree is local, developer-
 * authored input; the checker never downloads or generates SQL. Before any SQL
 * reaches `db.exec` it passes the conservative allowlist in
 * `db-check-sql-safety.ts`, so a hostile or mistaken migration cannot ATTACH
 * another database, VACUUM INTO a file, load a native extension, or rewrite
 * SQLite's schema bookkeeping. Rejected SQL is unevaluable (exit 2), never run.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openSqlite, type SqliteDatabase } from '../sqlite/sqlite-driver.js';
import {
  downMigrations,
  migrationKeys,
  upMigrations,
  type MigrationFile,
  type MigrationTree
} from './db-check-migrations.js';
import { splitSqlStatements, stripComments } from './db-check-sql.js';
import { integrityCheckValue, schemaFingerprint } from './db-check-sql-fingerprint.js';
import { unsafeMigrationReason } from './db-check-sql-safety.js';
import {
  violation,
  DbCheckInputError,
  type DbCheckLiveChecks,
  type DbCheckViolation
} from './db-check-types.js';

export type LiveRuleContext = {
  tree: MigrationTree;
  displayDir: string;
  /** Project-relative display path for a migration file. */
  displayFile: (absolutePath: string) => string;
};

export type LiveRuleResult = {
  violations: DbCheckViolation[];
  checks: DbCheckLiveChecks;
};

type RuleOutcome = { violations: DbCheckViolation[]; ok: boolean };
type ApplyFailure = { file: string; message: string };

const EXPECTED_SCHEMA_FILE = 'expected-schema.txt';

function withTempDatabase<T>(body: (db: SqliteDatabase) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'peaks-db-check-'));
  try {
    const db = openSqlite(join(dir, 'check.db'));
    try {
      return body(db);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The statements DB017 re-applies: `CREATE` is the DDL that can be written
 * idempotently with `IF NOT EXISTS`. A real runner never re-applies an applied
 * migration (the `schema_migrations` ledger does that), so seeds, ledger
 * `INSERT`s and `ALTER TABLE` (not re-runnable by SQL semantics, and the
 * expand-contract path the standard mandates) are not idempotency failures.
 */
const REPEATABLE_KEYWORDS = new Set(['CREATE']);

function repeatableSchema(sql: string): string {
  return splitSqlStatements(sql)
    .filter((raw) => {
      const first = /^[A-Za-z_][A-Za-z0-9_]*/.exec(stripComments(raw).trim());
      return first !== null && REPEATABLE_KEYWORDS.has(first[0].toUpperCase());
    })
    .join(';\n');
}

function applyAll(
  db: SqliteDatabase,
  migrations: readonly MigrationFile[],
  schemaOnly = false
): ApplyFailure | null {
  for (const migration of migrations) {
    const sql = schemaOnly ? repeatableSchema(migration.sql) : migration.sql;
    if (sql.trim().length === 0) continue;
    const unsafe = unsafeMigrationReason(sql);
    if (unsafe !== null) {
      throw new DbCheckInputError(
        'UNSAFE_MIGRATION_SQL',
        `${migration.file}: refusing to execute migration SQL — ${unsafe}`
      );
    }
    try {
      db.exec(sql);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { file: migration.file, message };
    }
  }
  return null;
}

function expectedFingerprint(dir: string): string | null {
  const path = join(dir, EXPECTED_SCHEMA_FILE);
  if (!existsSync(path)) return null;
  return readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

function ruleIdempotentApply(ctx: LiveRuleContext): RuleOutcome {
  const ups = upMigrations(ctx.tree);
  if (ups.length === 0) return { violations: [], ok: true };
  return withTempDatabase((db) => {
    if (applyAll(db, ups) !== null) return { violations: [], ok: false };
    // Re-apply CREATE statements only: a runner's ledger prevents a second full
    // apply, so a seed or ledger row is not what DB017 is testing. An unguarded
    // CREATE is still a genuine idempotency breach.
    const again = applyAll(db, ups, true);
    if (again === null) return { violations: [], ok: true };
    return {
      ok: false,
      violations: [
        violation(
          'DB017',
          ctx.displayFile(again.file),
          `re-applying the migration fails: ${again.message}`,
          'Make every migration idempotent (CREATE ... IF NOT EXISTS, guarded DDL).'
        )
      ]
    };
  });
}

function missingDownViolations(ctx: LiveRuleContext): DbCheckViolation[] {
  const keys = migrationKeys(ctx.tree);
  return upMigrations(ctx.tree)
    .filter((migration) => keys.get(`${migration.version}_${migration.name}`)?.down !== true)
    .map((migration) =>
      violation(
        'DB020',
        ctx.displayFile(migration.file),
        `migration "${migration.version}_${migration.name}" has no down file, so it cannot be rolled back`,
        `Add ${migration.version}_${migration.name}.down.sql.`
      )
    );
}

function rollbackOutcome(ctx: LiveRuleContext): RuleOutcome {
  return withTempDatabase((db) => {
    if (applyAll(db, upMigrations(ctx.tree)) !== null) return { violations: [], ok: false };
    const down = applyAll(db, downMigrations(ctx.tree));
    if (down !== null) {
      return {
        ok: false,
        violations: [
          violation(
            'DB020',
            ctx.displayFile(down.file),
            `the down migration fails: ${down.message}`,
            'Make the down migration undo exactly what its up migration created.'
          )
        ]
      };
    }
    const remaining = schemaFingerprint(db);
    if (remaining.length === 0) return { violations: [], ok: true };
    return {
      ok: false,
      violations: [
        violation(
          'DB020',
          ctx.displayDir,
          `after every down migration the schema is not empty: ${remaining.join(', ')}`,
          'Make each down migration drop what its up migration created.'
        )
      ]
    };
  });
}

function ruleDownRollback(ctx: LiveRuleContext): RuleOutcome {
  const missing = missingDownViolations(ctx);
  const live = rollbackOutcome(ctx);
  return { violations: [...missing, ...live.violations], ok: live.ok && missing.length === 0 };
}

function expectedOutcome(ctx: LiveRuleContext, db: SqliteDatabase): RuleOutcome {
  const expected = expectedFingerprint(ctx.tree.dir);
  if (expected === null) return { violations: [], ok: true };
  if (schemaFingerprint(db).join('\n') === expected) return { violations: [], ok: true };
  return {
    ok: false,
    violations: [
      violation(
        'DB021',
        join(ctx.displayDir, EXPECTED_SCHEMA_FILE),
        'the applied schema does not match the expected snapshot',
        'Update expected-schema.txt after an intentional schema change.'
      )
    ]
  };
}

function emptyApplyOutcome(ctx: LiveRuleContext): RuleOutcome {
  return withTempDatabase((db) => {
    const failure = applyAll(db, upMigrations(ctx.tree));
    if (failure !== null) {
      return {
        ok: false,
        violations: [
          violation(
            'DB021',
            ctx.displayFile(failure.file),
            `applying the migration to an empty database fails: ${failure.message}`,
            'Fix the statement so the migration applies from scratch.'
          )
        ]
      };
    }
    const integrity = integrityCheckValue(db);
    if (integrity !== 'ok') {
      return {
        ok: false,
        violations: [
          violation(
            'DB021',
            ctx.displayDir,
            `PRAGMA integrity_check answered "${integrity}", not "ok"`,
            'Fix the schema until integrity_check reports ok.'
          )
        ]
      };
    }
    return expectedOutcome(ctx, db);
  });
}

export function runLiveRules(ctx: LiveRuleContext): LiveRuleResult {
  const idempotency = ruleIdempotentApply(ctx);
  const downRollback = ruleDownRollback(ctx);
  const emptyApply = emptyApplyOutcome(ctx);
  return {
    violations: [...emptyApply.violations, ...idempotency.violations, ...downRollback.violations],
    checks: {
      idempotency: idempotency.ok,
      downRollback: downRollback.ok,
      emptyApply: emptyApply.ok
    }
  };
}
