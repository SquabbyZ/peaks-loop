/**
 * `peaks design template catalog|fetch` — the local-first OpenDesign template
 * mount. A template is direction/prototype reference material, not a design
 * system: a fetch takes `SKILL.md` and `references/`, and `assets/` only with
 * the explicit `--with-assets` opt-in.
 */
import type { Command } from 'commander';

import { addJsonOption, type ProgramIO } from '../cli-helpers.js';
import { catalogOpenDesign } from '../../services/design/open-design/catalog.js';
import { fetchOpenDesign } from '../../services/design/open-design/fetch.js';
import {
  finishCatalog,
  finishFetch,
  parseCatalogSource,
  prepareFetch,
  refuseCatalog,
  resolveCatalog,
  type DesignCatalogCliOptions
} from './design-catalog-shared.js';

const CATALOG_COMMAND = 'design.template.catalog';
const FETCH_COMMAND = 'design.template.fetch';

export type DesignTemplateFetchCliOptions = DesignCatalogCliOptions & {
  slug: string;
  withAssets?: boolean;
};

export async function runDesignTemplateCatalog(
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
    kind: 'template',
    dir: options.dir,
    source,
    runtimeDir: resolved.runtimeDir
  });
  finishCatalog(io, options, CATALOG_COMMAND, result);
}

export async function runDesignTemplateFetch(
  options: DesignTemplateFetchCliOptions,
  io: ProgramIO
): Promise<void> {
  const ready = prepareFetch(options, io, FETCH_COMMAND);
  if (ready === null) return;
  const result = await fetchOpenDesign({
    kind: 'template',
    slug: options.slug,
    dir: options.dir,
    source: ready.source,
    withAssets: options.withAssets === true,
    projectRoot: ready.projectRoot,
    sessionId: ready.sessionId
  });
  finishFetch(io, options, FETCH_COMMAND, result);
}

export function registerDesignTemplateCommand(program: Command, io: ProgramIO): void {
  // Mount on the existing `design` parent, never a bare second `design` group.
  const design = program.commands.find((command) => command.name() === 'design');
  if (design === undefined) {
    throw new Error(
      'registerDesignTemplateCommand: no `design` command on this program — ' +
        'design-commands must be registered first'
    );
  }
  const template = design.command('template').description('Browse and fetch OpenDesign templates');
  addJsonOption(
    template
      .command('catalog')
      .description('List local OpenDesign templates, or the official GitHub directory')
      .requiredOption('--project <path>', 'project root')
      .option('--dir <path>', 'local folder holding design-templates/ (or the templates)')
      .option('--source <source>', 'local, github or auto (default auto)')
      .option('--session-id <id>', 'session whose runtime cache to use')
  ).action((options: DesignCatalogCliOptions) => runDesignTemplateCatalog(options, io));
  addJsonOption(
    template
      .command('fetch')
      .description('Use a local OpenDesign template or fetch it into the session runtime')
      .requiredOption('--project <path>', 'project root')
      .requiredOption('--slug <slug>', 'template slug from the catalog')
      .option('--dir <path>', 'local folder holding design-templates/ (or the templates)')
      .option('--source <source>', 'local, github or auto (default auto)')
      .option('--with-assets', 'also fetch the template assets, within the size caps')
      .option('--session-id <id>', 'session whose runtime cache to use')
  ).action((options: DesignTemplateFetchCliOptions) => runDesignTemplateFetch(options, io));
}
