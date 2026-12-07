// src/services/scan/orphan-export-orphans.ts
//
// The export-orphan phase (a declared symbol with no consumer), the
// de-duplication the report applies, and the final report assembly.

import type {
  CliSubcommandOrphan,
  DocEndpointOrphan,
  ExportOrphan,
  ExportedSymbol,
  ImportOrphan,
  OrphanReport,
  OrphanScope
} from './orphan-types.js';

function uniqueByName<T extends { name: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.name)) continue;
    seen.add(item.name);
    out.push(item);
  }
  return out;
}

function dedupeImportOrphans(items: ImportOrphan[]): ImportOrphan[] {
  const seen = new Set<string>();
  const out: ImportOrphan[] = [];
  for (const item of items) {
    const key = `${item.importer}::${item.symbol}::${item.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function dedupeDocEndpointOrphans(items: DocEndpointOrphan[]): DocEndpointOrphan[] {
  const seen = new Set<string>();
  const out: DocEndpointOrphan[] = [];
  for (const item of items) {
    if (seen.has(item.endpoint)) continue;
    seen.add(item.endpoint);
    out.push(item);
  }
  return out;
}

export function findExportOrphans(input: {
  readonly allExports: ExportedSymbol[];
  readonly importedNameCount: Map<string, number>;
  readonly scope: OrphanScope;
  readonly strict: boolean;
  readonly changedSet: ReadonlySet<string>;
}): ExportOrphan[] {
  const orphans: ExportOrphan[] = [];
  for (const symbol of input.allExports) {
    if (input.scope !== 'all' && !input.strict && !input.changedSet.has(symbol.sourceFile)) {
      continue;
    }
    const count = input.importedNameCount.get(symbol.name) ?? 0;
    if (count === 0) {
      orphans.push({
        name: symbol.name,
        kind: symbol.kind,
        sourceFile: symbol.sourceFile,
        line: symbol.line
      });
    }
  }
  return orphans;
}

export type OrphanReportInput = {
  readonly projectRoot: string;
  readonly scannedAt: string;
  readonly scope: OrphanScope;
  readonly strict: boolean;
  readonly warnings: string[];
  readonly exportOrphans: ExportOrphan[];
  readonly importOrphans: ImportOrphan[];
  readonly cliSubcommandOrphans: CliSubcommandOrphan[];
  readonly docEndpointOrphans: DocEndpointOrphan[];
};

export function buildOrphanReport(input: OrphanReportInput): OrphanReport {
  const exports = uniqueByName(input.exportOrphans);
  const imports = dedupeImportOrphans(input.importOrphans);
  const cli = uniqueByName(input.cliSubcommandOrphans);
  const docs = dedupeDocEndpointOrphans(input.docEndpointOrphans);
  return {
    projectRoot: input.projectRoot,
    scannedAt: input.scannedAt,
    scope: input.scope,
    strict: input.strict,
    counts: {
      export: exports.length,
      import: imports.length,
      cliSubcommand: cli.length,
      docEndpoint: docs.length
    },
    exportOrphans: exports.sort((a, b) => a.name.localeCompare(b.name)),
    importOrphans: imports.sort((a, b) => a.importer.localeCompare(b.importer) || a.line - b.line),
    cliSubcommandOrphans: cli.sort((a, b) => a.name.localeCompare(b.name)),
    docEndpointOrphans: docs.sort((a, b) => a.endpoint.localeCompare(b.endpoint)),
    warnings: input.warnings
  };
}
