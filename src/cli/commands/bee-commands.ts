/**
 *
 * Adds:
 *   peaks bee export --bee <id> --out <path.tar.gz>
 *   peaks bee import --in <path.tar.gz> [--as <bee-name>]
 *
 * The bee-side counterparts of the loop-side `peaks loop export /
 * import`. Same hard rules:
 *
 *   - source `shareable=false` blocks export at the CLI layer.
 *   - bundle lands as `candidate`; promotion to `stable` requires
 *     an `evolution_evaluation` row with an independent
 *     `evaluator_id` (see `peaks evolution evaluate`).
 *
 * The bee bundle captures the bee's inline manifest/segment/file/change
 * rows so the receiver can re-materialize the full bee + any
 * loop↔bee relations that referenced it + any evidence briefs that
 * touched it.
 *
 * The `peaks skill sediment export / import` alias lives in
 */

import type { Command } from 'commander';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import { fail, ok } from 'peaks-loop-shared/result';

import { findProjectRoot } from '../../services/config/config-safety.js';
import { openStateDb } from '../../services/skillhub/sqlite-store.js';
import {
  writeBundle,
  BundleNotShareableError,
  BundleAssetNotFoundError
} from '../../services/share/bundle-writer.js';
import {
  readBundle,
  BundleMajorVersionMismatchError,
  BundleSchemaVersionsMismatchError,
  BundleImportToStableForbiddenError,
  BundleMalformedError
} from '../../services/share/bundle-reader.js';

export function registerBeeCommands(program: Command, io: ProgramIO): void {
  // Reuse the existing `bee` parent if one is registered; the
  // add-a-new-subcommand-check-for-existing-top-level-first rule.
  const existing = program.commands.find((c) => c.name() === 'bee');
  const bee =
    existing ??
    program.command('bee').description('M7: peaks bee export / import (spec §7A.2 / §10 RL-9)');

  // ---------- peaks bee export ----------
  addJsonOption(
    bee
      .command('export')
      .description(
        'M7: export a bee_release as a peaks.bundle/1 tarball (spec §7A.2). Refuses to export when shareable=false.'
      )
      .requiredOption(
        '--bee <id>',
        'bee_release numeric id (use `peaks asset status --bee <name>` to find the id)'
      )
      .requiredOption('--out <path>', 'output .tar.gz path')
      .option('--project <path>', 'target project root (defaults to cwd)')
  ).action((options: { bee: string; out: string; project?: string; json?: boolean }) =>
    runBeeExport(io, options)
  );

  // ---------- peaks bee import ----------
  addJsonOption(
    bee
      .command('import')
      .description(
        'M7: import a peaks.bundle/1 tarball. Lands as candidate only — promotion requires an evolution_evaluation row (spec §7A.2 / AC-25 / AC-26).'
      )
      .requiredOption('--in <path>', 'input .tar.gz path')
      .option('--as <name>', 'optional rename for the bee name when landing')
      .option('--project <path>', 'target project root (defaults to cwd)')
  ).action((options: { in: string; as?: string; project?: string; json?: boolean }) =>
    runBeeImport(io, options)
  );
}

function runBeeExport(
  io: ProgramIO,
  options: { bee: string; out: string; project?: string; json?: boolean }
): void {
  const asJson = options.json === true;
  const beeId = Number(options.bee);
  if (!Number.isInteger(beeId) || beeId <= 0) {
    printResult(
      io,
      fail(
        'bee.export',
        'INVALID_BEE_ID',
        `--bee must be a positive integer (got '${options.bee}')`,
        { bee: options.bee },
        ['Re-run with --bee <numeric-id>.']
      ),
      asJson
    );
    process.exitCode = 1;
    return;
  }
  try {
    exportBeeBundle(io, beeId, options, asJson);
  } catch (error: unknown) {
    reportBeeExportError(io, options, error, asJson);
  }
}

function exportBeeBundle(
  io: ProgramIO,
  beeId: number,
  options: { bee: string; out: string; project?: string },
  asJson: boolean
): void {
  const projectRoot = options.project ?? findProjectRoot(process.cwd()) ?? process.cwd();
  if (!existsSync(join(projectRoot, '.peaks'))) {
    mkdirSync(join(projectRoot, '.peaks'), { recursive: true });
  }
  const db = openStateDb(join(projectRoot, '.peaks', 'state.db'));
  try {
    const result = writeBundle({
      db,
      blobsDir: join(projectRoot, '.peaks', 'blobs'),
      kind: 'bee',
      id: beeId,
      outPath: options.out
    });
    printResult(
      io,
      ok(
        'bee.export',
        {
          outPath: result.outPath,
          kind: result.kind,
          assetId: result.assetId,
          importedAs: 'candidate' as const
        },
        [],
        [
          `Receiver must run \`peaks bee import --in ${result.outPath}\` to land this bundle, then run an independent evolution_evaluation before any promote.`
        ]
      ),
      asJson
    );
  } finally {
    db.close();
  }
}

function failBeeExport(
  ...args: [
    io: ProgramIO,
    asJson: boolean,
    code: string,
    message: string,
    data: Record<string, unknown>,
    nextActions: string[]
  ]
): void {
  const [io, asJson, code, message, data, nextActions] = args;
  printResult(io, fail('bee.export', code, message, data, nextActions), asJson);
  process.exitCode = 1;
}

function reportBeeExportError(
  io: ProgramIO,
  options: { bee: string },
  error: unknown,
  asJson: boolean
): void {
  if (error instanceof BundleNotShareableError) {
    failBeeExport(io, asJson, error.code, error.message, { bee: options.bee }, [
      'Set shareable=true on the bee_release row, or stop sharing.'
    ]);
    return;
  }
  if (error instanceof BundleAssetNotFoundError) {
    failBeeExport(io, asJson, error.code, error.message, { bee: options.bee }, [
      'Verify the bee id with `peaks asset status --bee <name>`.'
    ]);
    return;
  }
  failBeeExport(io, asJson, 'BEE_EXPORT_FAILED', getErrorMessage(error), { bee: options.bee }, [
    'Verify --bee id and --out path.'
  ]);
}

function runBeeImport(
  io: ProgramIO,
  options: { in: string; as?: string; project?: string; json?: boolean }
): void {
  const asJson = options.json === true;
  try {
    importBeeBundle(io, options, asJson);
  } catch (error: unknown) {
    reportBeeImportError(io, options, error, asJson);
  }
}

function importBeeBundle(
  io: ProgramIO,
  options: { in: string; as?: string; project?: string },
  asJson: boolean
): void {
  const projectRoot = options.project ?? findProjectRoot(process.cwd()) ?? process.cwd();
  if (!existsSync(join(projectRoot, '.peaks'))) {
    mkdirSync(join(projectRoot, '.peaks'), { recursive: true });
  }
  const db = openStateDb(join(projectRoot, '.peaks', 'state.db'));
  try {
    const result = readBundle({
      db,
      blobsDir: join(projectRoot, '.peaks', 'blobs'),
      inPath: options.in,
      ...(options.as !== undefined ? { asName: options.as } : {})
    });
    printResult(
      io,
      ok(
        'bee.import',
        {
          assetId: result.assetId,
          kind: result.kind,
          importedAs: result.importedAs,
          warnings: result.warnings,
          evidenceBriefCount: result.evidenceBriefCount
        },
        result.warnings,
        [
          `Run an independent evaluation against this release before promoting; peaks bee promote refuses without an evolution_evaluation row.`
        ]
      ),
      asJson
    );
  } finally {
    db.close();
  }
}

function failBeeImport(
  ...args: [
    io: ProgramIO,
    asJson: boolean,
    code: string,
    message: string,
    data: Record<string, unknown>,
    nextActions: string[]
  ]
): void {
  const [io, asJson, code, message, data, nextActions] = args;
  printResult(io, fail('bee.import', code, message, data, nextActions), asJson);
  process.exitCode = 1;
}

function reportBeeImportError(
  io: ProgramIO,
  options: { in: string },
  error: unknown,
  asJson: boolean
): void {
  if (error instanceof BundleMajorVersionMismatchError) {
    failBeeImport(io, asJson, error.code, error.message, { receivedMajor: error.receivedMajor }, [
      'Use the matching peaks.bundle/<major> reader; this peaks build only supports major=1.'
    ]);
    return;
  }
  if (error instanceof BundleSchemaVersionsMismatchError) {
    failBeeImport(io, asJson, error.code, error.message, {}, [
      'Source bundle did not declare the canonical schema versions; refuse the bundle.'
    ]);
    return;
  }
  if (error instanceof BundleImportToStableForbiddenError) {
    failBeeImport(io, asJson, error.code, error.message, {}, [
      'Bundles always land as candidate; promotion to stable requires an evolution_evaluation row (AC-26).'
    ]);
    return;
  }
  if (error instanceof BundleMalformedError) {
    failBeeImport(io, asJson, error.code, error.message, { inPath: options.in }, [
      'Re-export from the source via `peaks bee export`.'
    ]);
    return;
  }
  failBeeImport(io, asJson, 'BEE_IMPORT_FAILED', getErrorMessage(error), { inPath: options.in }, [
    'Verify the bundle path and integrity.'
  ]);
}
