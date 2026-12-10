/**
 * The local half of the OpenDesign catalog: scan each `design-systems/<slug>/`
 * `manifest.json` (or `design-templates/<slug>/SKILL.md`) and turn each valid package
 * into a catalog entry. An invalid package is a named skip; the scan writes
 * nothing.
 */
import { readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

import { normalizePath } from '../../../shared/path-utils.js';
import { readTextFileBounded } from './cache.js';
import type { CatalogEntry, CatalogScan, CatalogSkip } from './catalog-model.js';
import { extractDesignMd } from './design-md.js';
import { parseOpenDesignManifest, type OpenDesignManifest } from './manifest.js';
import type { OpenDesignKind } from './remote.js';

type LocalRead = { ok: true; entry: CatalogEntry } | { ok: false; reason: string };
type LocalReadManifest = { ok: true; manifest: OpenDesignManifest } | { ok: false; reason: string };

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function subdirectories(root: string): string[] {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

function localRoot(dir: string, kind: OpenDesignKind): string {
  const nested = join(dir, kind === 'system' ? 'design-systems' : 'design-templates');
  return isDirectory(nested) ? nested : dir;
}

function readLocalManifest(packageDir: string): LocalReadManifest {
  const read = readTextFileBounded(packageDir, 'manifest.json');
  if (!read.ok) return { ok: false, reason: `manifest.json: ${read.reason}` };
  const parsed = parseOpenDesignManifest(read.text);
  if (!parsed.ok) {
    return { ok: false, reason: `manifest.json is invalid: ${parsed.errors.join('; ')}` };
  }
  return { ok: true, manifest: parsed.manifest };
}

function localSystemEntry(packageDir: string): LocalRead {
  const read = readLocalManifest(packageDir);
  if (!read.ok) return read;
  const manifest = read.manifest;
  return {
    ok: true,
    entry: {
      id: manifest.id,
      name: manifest.name,
      category: manifest.category,
      description: manifest.description ?? '',
      path: normalizePath(packageDir),
      source: 'local'
    }
  };
}

function localTemplateEntry(packageDir: string): LocalRead {
  const read = readTextFileBounded(packageDir, 'SKILL.md');
  if (!read.ok) return { ok: false, reason: `SKILL.md: ${read.reason}` };
  const extract = extractDesignMd(read.text);
  const id = basename(packageDir);
  return {
    ok: true,
    entry: {
      id,
      name: extract.title ?? id,
      category: 'Template',
      description: extract.summary ?? '',
      path: normalizePath(packageDir),
      source: 'local'
    }
  };
}

/** Scan one local tree; an unreadable package is a skip, not a thrown error. */
export function scanLocal(kind: OpenDesignKind, dir: string): CatalogScan {
  const root = localRoot(dir, kind);
  const entries: CatalogEntry[] = [];
  const skipped: CatalogSkip[] = [];
  for (const name of subdirectories(root)) {
    const packageDir = join(root, name);
    const read = kind === 'system' ? localSystemEntry(packageDir) : localTemplateEntry(packageDir);
    if (read.ok) entries.push(read.entry);
    else skipped.push({ id: name, reason: read.reason });
  }
  return { entries, skipped };
}
