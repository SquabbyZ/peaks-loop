/**
 * `peaks design system inspect|catalog|fetch` — the CLI mount for the read-only
 * OpenDesign package reader and the local-first catalog/fetch primitives. A
 * refusal exits 2 and writes nothing outside the session runtime; success is
 * advisory.
 */
import type { Command } from 'commander';
import { fail, ok } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import { catalogOpenDesign } from '../../services/design/open-design/catalog.js';
import { fetchOpenDesign } from '../../services/design/open-design/fetch.js';
import { inspectOpenDesignPackage } from '../../services/design/open-design/inspect.js';
import {
  finishCatalog,
  finishFetch,
  parseCatalogSource,
  prepareFetch,
  refuseCatalog,
  resolveCatalog,
  type DesignCatalogCliOptions
} from './design-catalog-shared.js';

const COMMAND = 'design.system.inspect';
const CATALOG_COMMAND = 'design.system.catalog';
const FETCH_COMMAND = 'design.system.fetch';
const REFUSAL_EXIT_CODE = 2;

export type DesignSystemInspectCliOptions = {
  project: string;
  path: string;
  json?: boolean;
};

export type DesignSystemFetchCliOptions = DesignCatalogCliOptions & { slug: string };

/** Inspect one package and print its advisory envelope. */
export async function runDesignSystemInspect(
  options: DesignSystemInspectCliOptions,
  io: ProgramIO
): Promise<void> {
  const result = await inspectOpenDesignPackage({ packageDir: options.path });
  if (!result.ok) {
    printResult(
      io,
      fail(COMMAND, result.code, result.message, { packageDir: options.path }, result.actions),
      options.json === true
    );
    process.exitCode = REFUSAL_EXIT_CODE;
    return;
  }
  printResult(io, ok(COMMAND, result.inspection), options.json === true);
  process.exitCode = 0;
}

/** List the local systems, or the fixed official GitHub directory as a fallback. */
export async function runDesignSystemCatalog(
  options: DesignCatalogCliOptions,
  io: ProgramIO
): Promise<void> {
  const source = parseCatalogSource(options.source);
  if (source === null) {
    refuseCatalog(io, options, {
      command: CATALOG_COMMAND,
      code: 'DESIGN_CATALOG_SOURCE_INVALID',
      message: '--source must be local, github or auto'
    });
    return;
  }
  const resolved = resolveCatalog(options);
  const result = await catalogOpenDesign({
    kind: 'system',
    dir: options.dir,
    source,
    runtimeDir: resolved.runtimeDir
  });
  finishCatalog(io, options, CATALOG_COMMAND, result);
}

/** Use a local package, else fetch the canonical trio into the session runtime. */
export async function runDesignSystemFetch(
  options: DesignSystemFetchCliOptions,
  io: ProgramIO
): Promise<void> {
  const ready = prepareFetch(options, io, FETCH_COMMAND);
  if (ready === null) return;
  const result = await fetchOpenDesign({
    kind: 'system',
    slug: options.slug,
    dir: options.dir,
    source: ready.source,
    projectRoot: ready.projectRoot,
    sessionId: ready.sessionId
  });
  finishFetch(io, options, FETCH_COMMAND, result);
}

export function registerDesignSystemCommand(program: Command, io: ProgramIO): void {
  // Mount on the existing `design` parent, never a bare second `design` group.
  const design = program.commands.find((command) => command.name() === 'design');
  if (design === undefined) {
    throw new Error(
      'registerDesignSystemCommand: no `design` command on this program — ' +
        'design-commands must be registered first'
    );
  }
  const system = design.command('system').description('Read OpenDesign design-system packages');
  addJsonOption(
    system
      .command('inspect')
      .description('Validate and report an OpenDesign package read-only')
      .requiredOption('--project <path>', 'project root')
      .requiredOption('--path <package-dir>', 'OpenDesign package directory')
  ).action((options: DesignSystemInspectCliOptions) => runDesignSystemInspect(options, io));
  addJsonOption(
    system
      .command('catalog')
      .description('List local OpenDesign systems, or the official GitHub directory')
      .requiredOption('--project <path>', 'project root')
      .option('--dir <path>', 'local folder holding design-systems/ (or the packages)')
      .option('--source <source>', 'local, github or auto (default auto)')
      .option('--session-id <id>', 'session whose runtime cache to use')
  ).action((options: DesignCatalogCliOptions) => runDesignSystemCatalog(options, io));
  addJsonOption(
    system
      .command('fetch')
      .description('Use a local OpenDesign system or fetch it into the session runtime')
      .requiredOption('--project <path>', 'project root')
      .requiredOption('--slug <slug>', 'package slug from the catalog')
      .option('--dir <path>', 'local folder holding design-systems/ (or the packages)')
      .option('--source <source>', 'local, github or auto (default auto)')
      .option('--session-id <id>', 'session whose runtime cache to use')
  ).action((options: DesignSystemFetchCliOptions) => runDesignSystemFetch(options, io));
}
