/**
 * `peaks db check` - the database-migration checker.
 *
 * A new top-level `db` group. It is a verdict-bearing gate with fixed exit
 * codes, which is why it is not a `scan` subcommand: `scan` is a read-only
 * report with no judgement.
 */

import type { Command } from 'commander';
import { fail, ok, type ResultEnvelope } from 'peaks-loop-shared/result';

import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import { checkDatabase, formatDbCheckReport } from '../../services/db-check/db-check-service.js';
import { DbCheckInputError, type DbCheckReport } from '../../services/db-check/db-check-types.js';

const CHECK_HELP = [
  'Rules (fixed IDs; new rules are additions only):',
  '  DB001  table names are lower snake_case and plural',
  '  DB002  foreign-key columns are named <referenced_table>_id',
  '  DB003  index (idx_), unique (uq_), check (ck_) constraint prefixes',
  '  DB004  every table has a primary key',
  '  DB005  a *_id column declares REFERENCES',
  '  DB006  every foreign-key column is indexed',
  '  DB007  every foreign key declares ON DELETE',
  '  DB008  a nullable column carries a written reason',
  '  DB009  status/state columns have an enumerated CHECK',
  '  DB010  money columns are INTEGER minor units',
  '  DB011  *_at time columns are INTEGER UTC epoch ms',
  '  DB012  boolean columns are INTEGER + CHECK (… IN (0, 1))',
  '  DB013  JSON columns are TEXT + CHECK (json_valid(…)) + schema_version',
  '  DB014  every business table has created_at and updated_at',
  '  DB015  text columns declare a length cap',
  '  DB016  every migration is a paired up/down file',
  '  DB017  re-applying the migrations succeeds',
  '  DB018  schema_migrations records version/filename/checksum/applied_at',
  '  DB019  connection PRAGMAs are declared',
  '  DB020  down migrations roll the schema back to empty',
  '  DB021  all up migrations apply to an empty database (integrity_check = ok)',
  '  DB022  soft-delete columns have a partial index',
  '  DB023  ledger tables are never updated or deleted by a migration',
  '  DB024  no database file is stored in the repository',
  '',
  'Exit codes:',
  '  0  no violations',
  '  1  violations found',
  '  2  migrations could not be evaluated (DB_CHECK_UNEVALUABLE)',
  '',
  'Migration discovery (when <dir> is not given):',
  '  1. migrations/',
  '  2. db/migrations/',
  '  3. database/migrations/',
  '  4. src/db/migrations/',
  '  5. src/migrations/',
  '  More than one match is unevaluable (exit 2); name one explicitly.',
  '',
  'Files: NNN_description.up.sql and NNN_description.down.sql are one migration.',
  'Any other .sql file (a seed, a view, the PRAGMA file) is ignored for pairing.',
  'A nullable column needs an inline /* nullable: <reason> */ comment (DB008).',
  'DB021 compares against expected-schema.txt only when that file exists.'
].join('\n');

const UNEVALUABLE_NEXT_ACTION =
  'Name the migrations directory explicitly, or keep exactly one discoverable under the project root.';

type CheckOptions = {
  dialect?: string;
  project?: string;
  json?: boolean;
};

function violationEnvelope(report: DbCheckReport): ResultEnvelope<DbCheckReport> {
  if (report.violations.length === 0) {
    return { ...ok('db.check', report), code: 'DB_CHECK_OK' };
  }
  return fail(
    'db.check',
    'DB_CHECK_VIOLATIONS',
    `${report.violations.length} database violation(s) found`,
    report,
    ['Fix each listed violation in the migration tree, then run the check again.']
  );
}

function runCheck(io: ProgramIO, dirPath: string | undefined, options: CheckOptions): void {
  const asJson = options.json ?? false;
  const projectRoot = options.project ?? process.cwd();
  try {
    const report = checkDatabase({ projectRoot, dirPath, dialect: options.dialect });
    if (asJson) printResult(io, violationEnvelope(report), true);
    else io.stdout(`${formatDbCheckReport(report)}\n`);
    process.exitCode = report.violations.length === 0 ? 0 : 1;
  } catch (error) {
    const inputError =
      error instanceof DbCheckInputError
        ? error
        : new DbCheckInputError('CHECK_FAILED', getErrorMessage(error));
    const data = {
      migrations: { dir: dirPath ?? null, fileCount: 0, pairCount: 0 },
      dialect: 'sqlite',
      // A skipped check is NOT a clean one: null (not an empty array) so a
      // consumer summing `violations` cannot read "0" as a pass.
      skipped: true as const,
      violations: null,
      rulesEvaluated: null,
      candidates: inputError.candidates
    };
    if (asJson) {
      printResult(
        io,
        fail('db.check', inputError.code, inputError.message, data, [UNEVALUABLE_NEXT_ACTION]),
        true
      );
    } else {
      io.stderr(`${inputError.code}: ${inputError.message}`);
      io.stderr(`- ${UNEVALUABLE_NEXT_ACTION}`);
    }
    process.exitCode = 2;
  }
}

export function registerDbCheckCommands(program: Command, io: ProgramIO): void {
  const db = program
    .command('db')
    .description(
      'Database migration checks (SQLite migrations against the fixed DB001-DB024 rule set)'
    );

  addJsonOption(
    db
      .command('check')
      .description(
        'Check a SQLite migration tree against DB001-DB024. ' +
          'Exit 0 = clean, 1 = violations, 2 = unevaluable (DB_CHECK_UNEVALUABLE). ' +
          'Read-only: writes no file outside a temporary database.'
      )
      .argument('[dir]', 'path to the migrations directory (absolute or CWD-relative)')
      .option(
        '--dialect <name>',
        'SQL dialect to check; only sqlite is implemented (default: sqlite)'
      )
      .option('--project <path>', 'project root for discovery and display paths (default: cwd)')
      // Commander 12 defaults to `allowExcessArguments: true`, which silently
      // drops a second positional (`db check dir-a dir-b`). A gate must refuse
      // an argument it did not evaluate.
      .allowExcessArguments(false)
      .addHelpText('after', `\n${CHECK_HELP}\n`)
  ).action((dirPath: string | undefined, options: CheckOptions) => {
    runCheck(io, dirPath, options);
  });
}
