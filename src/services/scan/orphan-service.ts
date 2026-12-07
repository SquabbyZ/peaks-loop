/**
 * Orphan scan service.
 *
 * Detects four kinds of orphans that RD/QA should clean up before merge:
 *  - exportOrphan:     declared export with no in-repo importer
 *  - importOrphan:     import whose source no longer exports the symbol
 *                      (working-tree vs HEAD diff focus)
 *  - cliSubcommandOrphan: `.command('x')` registered but never wired
 *                      into the group registration call
 *  - docEndpointOrphan: tech-doc declares an endpoint / subcommand
 *                      that the codebase does not implement
 *
 * The scan is a read-only text analysis: file discovery, diff scope, symbol
 * indexing, the four phases and the markdown renderer are siblings. This entry
 * point re-exports the complete public surface.
 */

import { DEFAULT_DIRS } from './orphan-scan-config.js';
import { changedFileSet } from './orphan-diff.js';
import { readProjectContents, walkProject } from './orphan-walk.js';
import { buildExportIndex, exportSourceIndex } from './orphan-symbols.js';
import { countImportedNames, findImportOrphans } from './orphan-import-orphans.js';
import { buildOrphanReport, findExportOrphans } from './orphan-export-orphans.js';
import { declaredCommandsOf, findCliSubcommandOrphans } from './orphan-cli-orphans.js';
import { findDocEndpointOrphans } from './orphan-doc-orphans.js';
import type {
  ExportedSymbol,
  OrphanReport,
  OrphanScanOptions,
  OrphanScope
} from './orphan-types.js';

export type {
  OrphanScope,
  OrphanScanOptions,
  ExportOrphan,
  ImportOrphan,
  CliSubcommandOrphan,
  DocEndpointOrphan,
  OrphanReport
} from './orphan-types.js';
export { formatOrphanMarkdown } from './orphan-format.js';

type ScanPopulation = {
  files: string[];
  fileContents: Map<string, string>;
  changedSet: Set<string>;
  warnings: string[];
};

async function readScanPopulation(
  projectRoot: string,
  scope: OrphanScope,
  baseRef: string | undefined
): Promise<ScanPopulation> {
  const files = await walkProject(projectRoot, [...DEFAULT_DIRS]);
  const warnings: string[] = [];
  const fileContents = await readProjectContents(projectRoot, files, warnings);
  const changedSet = changedFileSet({ files, scope, baseRef, projectRoot });
  return { files, fileContents, changedSet, warnings };
}

function buildSymbolIndexes(
  files: string[],
  fileContents: Map<string, string>
): { allExports: ExportedSymbol[]; exportBySource: Map<string, ExportedSymbol[]> } {
  const allExports = buildExportIndex(files, fileContents);
  return { allExports, exportBySource: exportSourceIndex(allExports) };
}

type ImportSideInput = ScanPopulation & {
  readonly exportBySource: Map<string, ExportedSymbol[]>;
  readonly allExports: ExportedSymbol[];
  readonly scope: OrphanScope;
  readonly strict: boolean;
  readonly projectRoot: string;
};

function scanImportSide(input: ImportSideInput): {
  importOrphans: ReturnType<typeof findImportOrphans>;
  exportOrphans: ReturnType<typeof findExportOrphans>;
} {
  const importOrphans = findImportOrphans(input);
  const importedNameCount = countImportedNames(input);
  const exportOrphans = findExportOrphans({
    allExports: input.allExports,
    importedNameCount,
    scope: input.scope,
    strict: input.strict,
    changedSet: input.changedSet
  });
  return { importOrphans, exportOrphans };
}

/**
 * Scan the project for orphan symbols. Read-only. Never throws; failures
 * surface as warnings in the report.
 */
export async function scanOrphans(options: OrphanScanOptions): Promise<OrphanReport> {
  const scope = options.scope ?? 'working-tree';
  const strict = options.strict ?? false;
  const projectRoot = options.projectRoot;

  const population = await readScanPopulation(projectRoot, scope, options.baseRef);
  const { allExports, exportBySource } = buildSymbolIndexes(
    population.files,
    population.fileContents
  );
  const { importOrphans, exportOrphans } = scanImportSide({
    ...population,
    allExports,
    exportBySource,
    scope,
    strict,
    projectRoot
  });
  const declaredCommands = declaredCommandsOf(population.files, population.fileContents);
  const cliSubcommandOrphans = findCliSubcommandOrphans(declaredCommands, population.fileContents);
  const docEndpointOrphans = findDocEndpointOrphans({
    files: population.files,
    fileContents: population.fileContents,
    declaredCommands,
    scope,
    strict
  });

  return buildOrphanReport({
    projectRoot,
    scannedAt: new Date().toISOString(),
    scope,
    strict,
    warnings: population.warnings,
    exportOrphans,
    importOrphans,
    cliSubcommandOrphans,
    docEndpointOrphans
  });
}
