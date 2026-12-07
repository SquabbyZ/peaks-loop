// src/services/scan/orphan-symbols.ts
//
// Text-level symbol indexing: declared exports, named imports, re-exports,
// and the tech-doc endpoint list. No AST parsing; the patterns live in the
// config sibling.

import { join, relative } from 'node:path';
import { lineOf } from './orphan-walk.js';
import {
  EXPORT_CLASS_RE,
  EXPORT_CONST_RE,
  EXPORT_DEFAULT_CLASS_RE,
  EXPORT_DEFAULT_FUNCTION_RE,
  EXPORT_ENUM_RE,
  EXPORT_FUNCTION_RE,
  EXPORT_INTERFACE_RE,
  EXPORT_TYPE_RE,
  NAMED_IMPORT_RE,
  RE_EXPORT_NAMED_RE,
  RE_EXPORT_TYPE_RE,
  TECH_DOC_API_SECTION_RE
} from './orphan-scan-config.js';
import type { ExportOrphan, ExportedSymbol } from './orphan-types.js';

type ExportPattern = { readonly re: RegExp; readonly kind: ExportOrphan['kind'] };

/** Pattern order is the order `scanExportsInFile` reports its matches in. */
const EXPORT_PATTERNS: readonly ExportPattern[] = [
  { re: EXPORT_FUNCTION_RE, kind: 'function' },
  { re: EXPORT_CLASS_RE, kind: 'class' },
  { re: EXPORT_INTERFACE_RE, kind: 'interface' },
  { re: EXPORT_TYPE_RE, kind: 'type' },
  { re: EXPORT_ENUM_RE, kind: 'enum' },
  { re: EXPORT_CONST_RE, kind: 'const' },
  { re: EXPORT_DEFAULT_FUNCTION_RE, kind: 'function' },
  { re: EXPORT_DEFAULT_CLASS_RE, kind: 'class' }
];

function collectExportMatches(
  pattern: ExportPattern,
  content: string,
  sourceFile: string,
  out: ExportedSymbol[]
): void {
  pattern.re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = pattern.re.exec(content)) !== null) {
    out.push({
      name: m[1] as string,
      kind: pattern.kind,
      sourceFile,
      line: lineOf(content, m.index)
    });
  }
}

export function scanExportsInFile(content: string, sourceFile: string): ExportedSymbol[] {
  const out: ExportedSymbol[] = [];
  for (const pattern of EXPORT_PATTERNS) {
    collectExportMatches(pattern, content, sourceFile, out);
  }
  return out;
}

export function buildExportIndex(
  files: string[],
  fileContents: Map<string, string>
): ExportedSymbol[] {
  const all: ExportedSymbol[] = [];
  for (const rel of files) {
    const content = fileContents.get(rel);
    if (content === undefined) continue;
    for (const symbol of scanExportsInFile(content, rel)) {
      all.push(symbol);
    }
  }
  return all;
}

/** Group the export index by the file that declares each symbol. */
export function exportSourceIndex(all: ExportedSymbol[]): Map<string, ExportedSymbol[]> {
  const bySource = new Map<string, ExportedSymbol[]>();
  for (const symbol of all) {
    const list = bySource.get(symbol.sourceFile) ?? [];
    list.push(symbol);
    bySource.set(symbol.sourceFile, list);
  }
  return bySource;
}

export function scanNamedImportsInFile(
  content: string
): Array<{ symbols: string[]; from: string; line: number }> {
  const out: Array<{ symbols: string[]; from: string; line: number }> = [];
  NAMED_IMPORT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NAMED_IMPORT_RE.exec(content)) !== null) {
    const raw = m[1] as string;
    const from = m[2] as string;
    const symbols = raw
      .split(',')
      .map(
        (s) =>
          s
            .trim()
            .split(/\s+as\s+/)[0]
            ?.trim() ?? ''
      )
      .filter((s) => s.length > 0);
    out.push({ symbols, from, line: lineOf(content, m.index) });
  }
  return out;
}

export function resolveImportPath(
  importer: string,
  fromSpec: string,
  projectRoot: string
): string | null {
  if (!fromSpec.startsWith('.')) return null;
  const importerAbs = join(projectRoot, importer);
  const dirAbs = join(importerAbs, '..');
  // Normalize: ESM .ts projects import with .js extension; try .ts first.
  const specNoExt = fromSpec.replace(/\.(js|ts)$/, '');
  const baseCandidates = [specNoExt, `${specNoExt}/index`];
  const candidates: string[] = [];
  for (const base of baseCandidates) {
    candidates.push(join(dirAbs, `${base}.ts`));
    candidates.push(join(dirAbs, base));
  }
  for (const c of candidates) {
    const rel = relative(projectRoot, c);
    if (rel.startsWith('..')) continue;
    return rel;
  }
  return null;
}

type ReExportEntry = {
  readonly symbol: string;
  readonly from: string;
  readonly line: number;
  readonly resolvedFrom: string | null;
};

/**
 * Scan a file for re-export statements of the form
 *   export { a, b, c } from './source';
 *   export type { T } from './source';
 * The entries tell the orphan scanner that those symbols are consumed
 * (re-exported) and should not be flagged when the source file is the only
 * declared source of them.
 */
export function scanReExportsInFile(
  content: string,
  sourceFile: string,
  projectRoot: string
): ReExportEntry[] {
  const out: ReExportEntry[] = [];
  for (const re of [RE_EXPORT_NAMED_RE, RE_EXPORT_TYPE_RE]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(content)) !== null) {
      const raw = m[1] as string;
      const from = m[2] as string;
      const resolved = from.startsWith('.')
        ? resolveImportPath(sourceFile, from, projectRoot)
        : null;
      const symbols = raw
        .split(',')
        .map(
          (s) =>
            s
              .trim()
              .split(/\s+as\s+/)[0]
              ?.trim() ?? ''
        )
        .filter((s) => s.length > 0);
      for (const sym of symbols) {
        out.push({ symbol: sym, from, line: lineOf(content, m.index), resolvedFrom: resolved });
      }
    }
  }
  return out;
}

export function extractTechDocEndpoints(content: string): string[] {
  const out: string[] = [];
  const sectionRe = new RegExp(TECH_DOC_API_SECTION_RE.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = sectionRe.exec(content)) !== null) {
    const block = m[1] as string;
    const peakCallRe = /peaks\s+([a-z][a-z0-9-]+(?:\s+[a-z][a-z0-9-]+)*)/g;
    let pm: RegExpExecArray | null;
    while ((pm = peakCallRe.exec(block)) !== null) {
      const full = pm[1] as string;
      out.push(`peaks ${full}`);
    }
  }
  return Array.from(new Set(out));
}
