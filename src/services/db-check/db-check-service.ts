/**
 * `peaks db check` service: resolve a migration tree, parse it, run the static
 * and live rules, and return a report. It never sets an exit code - the CLI
 * shim owns that side effect so tests can call the service directly.
 */

import { toDisplayPath } from '../scan/api-diff-types.js';
import {
  migrationKeys,
  readMigrationTree,
  resolveMigrationsDir,
  type MigrationTree
} from './db-check-migrations.js';
import { addParsedColumn, parseSqlStatements, SqlParseError } from './db-check-sql-parse.js';
import { runLiveRules } from './db-check-rules-live.js';
import {
  ruleConnectionPragmas,
  ruleDatabaseFiles,
  ruleMigrationPairing,
  ruleSchemaMigrationsLedger
} from './db-check-rules-migration.js';
import { runColumnRules } from './db-check-rules-columns.js';
import { runNamingRules, type SchemaModel } from './db-check-rules-schema.js';
import {
  DB_CHECK_ALL_RULE_IDS,
  DbCheckInputError,
  type DbCheckReport,
  type DbCheckViolation
} from './db-check-types.js';

export type DbCheckOptions = {
  projectRoot: string;
  /** Positional `<dir>`; when absent the migrations directory is discovered. */
  dirPath?: string | undefined;
  dialect?: string | undefined;
};

function buildModel(tree: MigrationTree): SchemaModel {
  const model: SchemaModel = { tables: [], indexes: [], statements: [] };
  for (const migration of tree.migrations) {
    let statements;
    try {
      statements = parseSqlStatements(migration.sql);
    } catch (error) {
      if (error instanceof SqlParseError) {
        throw new DbCheckInputError('SQL_UNPARSEABLE', `${migration.file}: ${error.message}`, []);
      }
      throw error;
    }
    for (const statement of statements) {
      model.statements.push(statement);
      if (statement.kind === 'create-table') model.tables.push(statement.table);
      if (statement.kind === 'create-index') model.indexes.push(statement.index);
      if (statement.kind === 'add-column') {
        // Expand-contract adds a column with ALTER TABLE; apply it to the table
        // the migration tree created earlier so DB001–DB015 judge it.
        const table = model.tables.find((candidate) => candidate.name === statement.table);
        if (table !== undefined) addParsedColumn(table, statement.column);
      }
    }
  }
  return model;
}

function sortViolations(violations: DbCheckViolation[]): DbCheckViolation[] {
  return [...violations].sort((a, b) => {
    const byRule = a.ruleId.localeCompare(b.ruleId);
    if (byRule !== 0) return byRule;
    const byFile = a.file.localeCompare(b.file);
    if (byFile !== 0) return byFile;
    return a.message.localeCompare(b.message);
  });
}

export function checkDatabase(options: DbCheckOptions): DbCheckReport {
  const dialect = (options.dialect ?? 'sqlite').toLowerCase();
  if (dialect !== 'sqlite') {
    throw new DbCheckInputError(
      'DIALECT_UNSUPPORTED',
      `dialect "${options.dialect ?? ''}" is not supported; only sqlite is implemented`
    );
  }
  const dir = resolveMigrationsDir(options);
  const tree = readMigrationTree(dir);
  const model = buildModel(tree);
  const displayFile = (absolutePath: string): string =>
    toDisplayPath(options.projectRoot, absolutePath);
  const displayDir = displayFile(dir);

  const live = runLiveRules({ tree, displayDir, displayFile });
  const violations = sortViolations([
    ...runNamingRules({ model, sourceFile: displayDir }),
    ...runColumnRules({ model, sourceFile: displayDir }),
    ...ruleMigrationPairing(tree, displayDir),
    ...ruleSchemaMigrationsLedger(model.tables, displayDir),
    ...ruleConnectionPragmas(tree, displayDir),
    ...ruleDatabaseFiles(tree, options.projectRoot, displayDir, displayFile),
    ...live.violations
  ]);

  const pairCount = [...migrationKeys(tree).values()].filter(
    (entry) => entry.up && entry.down
  ).length;

  return {
    migrations: {
      dir: displayDir,
      fileCount: tree.migrations.length,
      pairCount
    },
    dialect: 'sqlite',
    violations,
    rulesEvaluated: [...DB_CHECK_ALL_RULE_IDS],
    liveChecks: live.checks
  };
}

export function formatDbCheckReport(report: DbCheckReport): string {
  const lines: string[] = [];
  lines.push(
    `DB check - ${report.migrations.dir} (${report.migrations.fileCount} migration file(s), ${report.migrations.pairCount} pair(s))`
  );
  lines.push(`Rules evaluated: ${report.rulesEvaluated.join(', ')}`);
  lines.push('');
  if (report.violations.length === 0) {
    lines.push('No violations found.');
    return lines.join('\n');
  }
  lines.push(`${report.violations.length} violation(s):`);
  for (const entry of report.violations) {
    lines.push(`${entry.ruleId}  ${entry.file}`);
    lines.push(`  ${entry.message}`);
    lines.push(`  fix: ${entry.suggestion}`);
  }
  return lines.join('\n');
}
