// src/services/scan/orphan-import-orphans.ts
//
// Two import-side phases: the import orphans themselves (a symbol imported
// from a file that no longer exports it) and the usage map that decides which
// exports have a consumer.

import { SIDE_EFFECT_IMPORT_RE } from './orphan-scan-config.js';
import {
  resolveImportPath,
  scanNamedImportsInFile,
  scanReExportsInFile
} from './orphan-symbols.js';
import type { ExportedSymbol, ImportOrphan, OrphanScope } from './orphan-types.js';

export type ImportOrphanScan = {
  readonly files: string[];
  readonly fileContents: Map<string, string>;
  readonly exportBySource: Map<string, ExportedSymbol[]>;
  readonly changedSet: ReadonlySet<string>;
  readonly scope: OrphanScope;
  readonly projectRoot: string;
};

export function findImportOrphans(input: ImportOrphanScan): ImportOrphan[] {
  const orphans: ImportOrphan[] = [];
  for (const rel of input.files) {
    if (input.scope !== 'all' && !input.changedSet.has(rel)) continue;
    const content = input.fileContents.get(rel);
    if (!content) continue;
    for (const imp of scanNamedImportsInFile(content)) {
      const resolved = resolveImportPath(rel, imp.from, input.projectRoot);
      if (!resolved) continue;
      const exportedNames = new Set(
        (input.exportBySource.get(resolved) ?? []).map((symbol) => symbol.name)
      );
      for (const sym of imp.symbols) {
        if (!exportedNames.has(sym)) {
          orphans.push({
            importedFrom: imp.from,
            symbol: sym,
            importer: rel,
            line: imp.line
          });
        }
      }
    }
  }
  return orphans;
}

type NameCountInput = {
  readonly content: string;
  readonly rel: string;
  readonly projectRoot: string;
  readonly exportBySource: Map<string, ExportedSymbol[]>;
  readonly counts: Map<string, number>;
};

function countNamedImportNames(content: string, counts: Map<string, number>): void {
  for (const imp of scanNamedImportsInFile(content)) {
    for (const sym of imp.symbols) {
      counts.set(sym, (counts.get(sym) ?? 0) + 1);
    }
  }
}

function countReExportNames(input: NameCountInput): void {
  for (const entry of scanReExportsInFile(input.content, input.rel, input.projectRoot)) {
    input.counts.set(entry.symbol, (input.counts.get(entry.symbol) ?? 0) + 1);
  }
}

function countSideEffectExportNames(input: NameCountInput): void {
  SIDE_EFFECT_IMPORT_RE.lastIndex = 0;
  let sm: RegExpExecArray | null;
  while ((sm = SIDE_EFFECT_IMPORT_RE.exec(input.content)) !== null) {
    const spec = sm[1] as string;
    if (!spec.startsWith('.')) continue;
    const resolved = resolveImportPath(input.rel, spec, input.projectRoot);
    if (!resolved) continue;
    for (const symbol of input.exportBySource.get(resolved) ?? []) {
      input.counts.set(symbol.name, (input.counts.get(symbol.name) ?? 0) + 1);
    }
  }
}

/**
 * Build the usage map: how many times each export name is referenced by an
 * import statement (or a re-export) across the codebase. A side-effect import
 * of a resolved module counts every export of that module once.
 */
export function countImportedNames(input: {
  readonly files: string[];
  readonly fileContents: Map<string, string>;
  readonly exportBySource: Map<string, ExportedSymbol[]>;
  readonly projectRoot: string;
}): Map<string, number> {
  const counts = new Map<string, number>();
  for (const rel of input.files) {
    const content = input.fileContents.get(rel);
    if (!content) continue;
    const base: NameCountInput = {
      content,
      rel,
      projectRoot: input.projectRoot,
      exportBySource: input.exportBySource,
      counts
    };
    countNamedImportNames(content, counts);
    countReExportNames(base);
    countSideEffectExportNames(base);
  }
  return counts;
}
