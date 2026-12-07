/**
 * Disk-file collectors for `peaks memory reindex`: unclassified files and
 * files that resolve to the same memory name. The report types are re-exported
 * by `reindex.ts` for the public surface.
 */

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

import { parseMemoryFrontmatter, parseStoredMemoryFile } from '../parsers/frontmatter.js';

export interface ReindexUnclassified {
  name: string;
  filePath: string;
  /** The first raw type/kind value found in the frontmatter (null when absent). */
  rawKind: string | null;
  reason: string;
}

/**
 * Two or more different files resolve to the same memory name (after the
 * `name:` → `title:` → filename-stem fallback chain). Reported, never resolved
 * by overwriting.
 */
export interface ReindexNameConflict {
  name: string;
  /** Every file that resolves to this name, sorted. Always length >= 2. */
  filePaths: string[];
}

export function collectUnclassified(diskFiles: readonly string[]): ReindexUnclassified[] {
  const unclassified: ReindexUnclassified[] = [];
  for (const filePath of diskFiles) {
    let parsed;
    try {
      parsed = parseMemoryFrontmatter(readFileSync(filePath, 'utf8'));
    } catch {
      // Unreadable file: still report it rather than dropping it silently.
      unclassified.push({
        name: basename(filePath, '.md'),
        filePath,
        rawKind: null,
        reason: 'file could not be read'
      });
      continue;
    }
    if (parsed.kind.kind !== null) continue;
    const rawKind = parsed.kind.rawKind;
    unclassified.push({
      name: parsed.name ?? basename(filePath, '.md'),
      filePath,
      rawKind,
      reason:
        rawKind === null
          ? 'no metadata.type / kind / type field in frontmatter'
          : `unrecognized kind value: ${rawKind}`
    });
  }
  return unclassified.sort((left, right) => left.filePath.localeCompare(right.filePath));
}

/**
 * Detect files that resolve to the same memory name. Only files the read path
 * actually indexes participate; the collision is reported, never resolved.
 */
export function collectNameConflicts(diskFiles: readonly string[]): ReindexNameConflict[] {
  const byName = new Map<string, string[]>();
  for (const filePath of diskFiles) {
    let parsed;
    try {
      parsed = parseStoredMemoryFile(readFileSync(filePath, 'utf8'), filePath);
    } catch {
      continue; // unreadable files are reported by collectUnclassified
    }
    if (parsed === null) continue;
    const bucket = byName.get(parsed.name);
    if (bucket === undefined) byName.set(parsed.name, [filePath]);
    else if (!bucket.includes(filePath)) bucket.push(filePath);
  }

  return [...byName.entries()]
    .filter(([, filePaths]) => filePaths.length > 1)
    .map(([name, filePaths]) => ({
      name,
      filePaths: [...filePaths].sort((left, right) => left.localeCompare(right))
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
}
