/**
 * The runtime-only cache for the OpenDesign catalog and fetch primitives.
 *
 * Everything lives under `.peaks/_runtime/<sessionId>/design/open-design/`;
 * the repository is never written. A read is a bounded value, so an oversized
 * or unreadable cache entry degrades to "refetch" without a catch that hides
 * the reason.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { getSessionDir } from '../../session/getSessionDir.js';
import { OPEN_DESIGN_FILE_CAP_BYTES } from './remote.js';

export type TextFileRead = { ok: true; text: string } | { ok: false; reason: string };

export function openDesignRuntimeDir(projectRoot: string, sessionId: string): string {
  return join(getSessionDir(projectRoot, sessionId), 'design', 'open-design');
}

export function systemPackageDir(runtimeDir: string, slug: string): string {
  return join(runtimeDir, slug);
}

export function templatePackageDir(runtimeDir: string, slug: string): string {
  return join(runtimeDir, 'templates', slug);
}

export function systemCacheDir(runtimeDir: string, slug: string): string {
  return join(runtimeDir, 'cache', 'systems', slug);
}

export function templateCacheDir(runtimeDir: string, slug: string): string {
  return join(runtimeDir, 'cache', 'templates', slug);
}

/** Read one bounded UTF-8 file; a missing or oversized file is a reason, not a throw. */
export function readTextFileBounded(
  dir: string,
  name: string,
  cap: number = OPEN_DESIGN_FILE_CAP_BYTES
): TextFileRead {
  const file = join(dir, name);
  if (!existsSync(file)) return { ok: false, reason: 'the file is not present' };
  try {
    const stats = statSync(file);
    if (!stats.isFile()) return { ok: false, reason: 'the path is not a file' };
    if (stats.size > cap) {
      return { ok: false, reason: `the file is over the ${String(cap)} byte cap` };
    }
    return { ok: true, text: readFileSync(file, 'utf8') };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: `the file could not be read: ${reason}` };
  }
}

/** Write one runtime file, creating its parent directory; never a repository path. */
export function writeRuntimeFile(dir: string, name: string, text: string): void {
  const file = join(dir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, 'utf8');
}
