// Unified-diff parsing for the pre/post baseline export surface.

import { runGit } from './pre-post-diff-git.js';
import { type ExportEntry } from './pre-post-diff-scan.js';
import {
  API_SOURCE_GLOBS,
  EXPORT_LIST_OPEN_RE,
  extractExportedNames
} from './pre-post-diff-surface.js';

type OpenExportList = { sign: '-' | '+'; text: string } | null;

function accumulateOpenStatement(
  open: OpenExportList,
  sign: '-' | '+',
  text: string,
  record: (sign: '-' | '+', text: string) => void
): OpenExportList {
  if (open !== null && sign === open.sign) {
    const combined = `${open.text} ${text.trim()}`;
    if (text.includes('}')) {
      record(sign, combined);
      return null;
    }
    return { sign, text: combined };
  }
  if (open !== null) record(open.sign, open.text);
  if (EXPORT_LIST_OPEN_RE.test(text)) return { sign, text: text.trim() };
  record(sign, text);
  return null;
}

function parseDiffExportNames(diffText: string): {
  namesAddedByPath: Map<string, Set<string>>;
  namesRemovedByPath: Map<string, Set<string>>;
} {
  let currentPath = '';
  const namesAddedByPath = new Map<string, Set<string>>();
  const namesRemovedByPath = new Map<string, Set<string>>();

  const recordNames = (sign: '-' | '+', text: string): void => {
    const names = extractExportedNames(text);
    if (names.length === 0) return;
    const byPath = sign === '-' ? namesRemovedByPath : namesAddedByPath;
    const bucket = byPath.get(currentPath) ?? new Set<string>();
    for (const name of names) bucket.add(name);
    byPath.set(currentPath, bucket);
  };

  let open: OpenExportList = null;
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('+++ ')) {
      currentPath = line.slice('+++ '.length).replace(/^b\//, '');
      continue;
    }
    if (line.length === 0 || line.startsWith('--- ')) continue;
    if (!line.startsWith('-') && !line.startsWith('+')) continue;
    const sign: '-' | '+' = line.startsWith('-') ? '-' : '+';
    open = accumulateOpenStatement(open, sign, line.slice(1), recordNames);
  }
  if (open !== null) recordNames(open.sign, open.text);

  return { namesAddedByPath, namesRemovedByPath };
}

function diffExportSets(
  namesAddedByPath: Map<string, Set<string>>,
  namesRemovedByPath: Map<string, Set<string>>
): { addedExports: ExportEntry[]; removedExports: ExportEntry[] } {
  const addedExports: ExportEntry[] = [];
  const removedExports: ExportEntry[] = [];
  for (const [path, names] of namesRemovedByPath) {
    const rewritten = namesAddedByPath.get(path) ?? new Set<string>();
    for (const name of names) if (!rewritten.has(name)) removedExports.push({ name, path });
  }
  for (const [path, names] of namesAddedByPath) {
    const preexisting = namesRemovedByPath.get(path) ?? new Set<string>();
    for (const name of names) if (!preexisting.has(name)) addedExports.push({ name, path });
  }
  return { addedExports, removedExports };
}

export function collectChangedExports(
  repoRoot: string,
  baseRef: string
): { addedExports: ExportEntry[]; removedExports: ExportEntry[] } {
  const diffText = runGit(repoRoot, [
    'diff',
    '--no-color',
    '-U0',
    baseRef,
    '--',
    ...API_SOURCE_GLOBS
  ]).stdout;
  const { namesAddedByPath, namesRemovedByPath } = parseDiffExportNames(diffText);
  return diffExportSets(namesAddedByPath, namesRemovedByPath);
}
