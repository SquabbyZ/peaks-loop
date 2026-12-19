import type { Command } from 'commander';
import {
  runPreferencesGet,
  runPreferencesMigrate,
  runPreferencesReset,
  runPreferencesSet,
  type GetOptions,
  type MigrateOptions,
  type ResetOptions,
  type SetOptions
} from './preferences-commands-run.js';

const SET_DESCRIPTION =
  'Override a preference value (writes to .peaks/preferences.json). ' +
  'Border budgets: subtaskMaxSteps is a positive integer (default 24); ' +
  'subtaskMaxCostUsd is a finite number >= 0 in USD (default 5).';

export function registerPreferencesCommands(program: Command): void {
  const prefs = program
    .command('preferences')
    .description('Manage project-local preferences (`.peaks/preferences.json`)');

  prefs
    .command('get')
    .description('Get a preference value (from override or default)')
    .requiredOption('--key <key>', 'preference key')
    .option('--project <path>', 'project root', process.cwd())
    .option('--json', 'JSON envelope output')
    .action((opts: GetOptions) => {
      runPreferencesGet(opts);
    });

  prefs
    .command('set')
    .description(SET_DESCRIPTION)
    .requiredOption('--key <key>', 'preference key')
    .requiredOption('--value <value>', 'value (parsed as JSON, or string if not JSON)')
    .option('--project <path>', 'project root', process.cwd())
    .option('--json', 'JSON envelope output')
    .action((opts: SetOptions) => {
      runPreferencesSet(opts);
    });

  prefs
    .command('reset')
    .description('Remove the override for a key (falls back to default)')
    .requiredOption('--key <key>', 'preference key')
    .option('--project <path>', 'project root', process.cwd())
    .option('--json', 'JSON envelope output')
    .action((opts: ResetOptions) => {
      runPreferencesReset(opts);
    });

  // Schema migration. Default is dry-run (preview the change list + migrated
  // JSON without writing); pass --apply to write. Without this CLI, an old
  // preferences.json makes loadPreferences throw PREFERENCES_SCHEMA_MISMATCH
  // and the LLM is stuck with no recovery path.
  prefs
    .command('migrate')
    .description(
      'Migrate a legacy preferences.json to the current schema_version (v1 → v2; dry-run by default)'
    )
    .option('--project <path>', 'project root', process.cwd())
    .option(
      '--apply',
      'write the migrated JSON to .peaks/preferences.json (default: dry-run preview)'
    )
    .option('--json', 'JSON envelope output')
    .action((opts: MigrateOptions) => {
      runPreferencesMigrate(opts);
    });
}
