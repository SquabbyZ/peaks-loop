/**
 * `peaks reviewer run|status` — CLI surface for the G4 third-party reviewer.
 * `peaks reviewer config` lives in reviewer-config-commands.ts and the `run`
 * producer lives in reviewer-run-commands.ts (file-size cap).
 *
 *   peaks reviewer run    --rid <rid> [--write] [--session-id <id>] [--project <path>] [--json]
 *   peaks reviewer status [--project <path>] [--json]
 *
 * The CLI never silently prompts for API keys. When `~/.peaks/config.json`
 * has no usable `reviewer` section, `run` emits the skip envelope (which is
 * NOT a pass) and exits 0, consistent with fallbackOnError=skip.
 */
import type { Command } from 'commander';
import {
  defaultReviewerConfigPath,
  loadReviewerConfig,
  MIN_REVIEWER_PROVIDERS,
  resolveReviewerSchema,
  type ReviewerConfig,
  type ReviewerConfigStatus
} from '../../services/reviewer/reviewer-config.js';
import { DISPATCHABLE_PROVIDER_NAMES } from '../../services/reviewer/reviewer-config-write.js';
import { deriveModelFamily } from '../../services/reviewer/model-family.js';
import { resolveCanonicalProjectRoot } from '../../services/config/config-service.js';
import { registerReviewerConfigCommand } from './reviewer-config-commands.js';
import { registerRunCommand } from './reviewer-run-commands.js';
import { registerUnitsCommand } from './reviewer-units-commands.js';
import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import { isJson, type ConfigPathOptions } from './reviewer-command-types.js';
import { ok } from 'peaks-loop-shared/result';

function unconfiguredData(
  status: Extract<ReviewerConfigStatus, { ok: false }>,
  path: string
): Record<string, unknown> {
  return {
    configured: false,
    state: status.reason === 'insufficient-providers' ? 'insufficient-providers' : 'no-section',
    reason: status.reason,
    configPath: path,
    providerCount: status.providerCount,
    requiredProviders: status.requiredProviders
  };
}

function unconfiguredActions(
  status: Extract<ReviewerConfigStatus, { ok: false }>,
  path: string
): string[] {
  const first =
    status.reason === 'insufficient-providers'
      ? `Only ${String(status.providerCount)} valid provider(s); at least ${String(status.requiredProviders)} are required. Add one with: peaks reviewer config --provider <name:model>`
      : `No reviewer section at ${path}. Write one with: peaks reviewer config --provider <name:model> --provider <name:model>`;
  return [first, `Accepted providers: ${DISPATCHABLE_PROVIDER_NAMES.join(', ')}.`];
}

function configuredData(
  config: ReviewerConfig,
  path: string,
  projectRoot: string
): Record<string, unknown> {
  const families = config.providers.map((p) => ({
    name: p.name,
    model: p.model,
    modelFamily: deriveModelFamily(p.model).modelFamily
  }));
  const schema = resolveReviewerSchema(projectRoot, config.schemaPath);
  return {
    configured: true,
    state: 'configured',
    configPath: path,
    providerCount: families.length,
    requiredProviders: MIN_REVIEWER_PROVIDERS,
    selection: config.selection,
    requireDistinctModelFamily: config.requireDistinctModelFamily,
    fallbackOnError: config.fallbackOnError,
    schemaPath: config.schemaPath,
    schemaPathExists: schema.ok,
    schemaPathSource: schema.ok ? schema.source : null,
    schemaPathResolved: schema.ok ? schema.path : null,
    rdProviderName: config.rdProviderName,
    providers: families
  };
}

function handleStatus(options: ConfigPathOptions, io: ProgramIO): void {
  const path = options.config ?? defaultReviewerConfigPath();
  // Same promotion as `run`: the diagnostic must agree with the run decision.
  const projectRoot = resolveCanonicalProjectRoot(options.project ?? process.cwd());
  const status = loadReviewerConfig(options.config !== undefined ? { path } : {});
  if (!status.ok) {
    printResult(
      io,
      ok('reviewer.status', unconfiguredData(status, path), [], unconfiguredActions(status, path)),
      isJson(options)
    );
    return;
  }
  printResult(
    io,
    ok('reviewer.status', configuredData(status.config, path, projectRoot)),
    isJson(options)
  );
}

function registerStatusCommand(reviewer: Command, io: ProgramIO): void {
  addJsonOption(
    reviewer
      .command('status')
      .description(
        'Show whether the reviewer is configured and which selection mode + provider families are active.'
      )
      .option('--config <path>', 'reviewer config path (defaults to ~/.peaks/config.json)')
      .option('--project <path>', 'project root for schema resolution (promotes to the git root)')
  ).action((options: ConfigPathOptions) => handleStatus(options, io));
}

export function registerReviewerCommands(program: Command, io: ProgramIO): void {
  const reviewer = program
    .command('reviewer')
    .description(
      'Third-party reviewer (v2.14.0 G4 anti-fake-green) — runs an out-of-band model on the slice and emits a schema-validated ReviewerEnvelope.'
    );
  registerReviewerConfigCommand(reviewer, io);
  registerRunCommand(reviewer, io);
  registerUnitsCommand(reviewer, io);
  registerStatusCommand(reviewer, io);
}
