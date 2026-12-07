// src/services/scan/hook-convention-files.ts
//
// Walks a hook directory and reads every `.ts` / `.js` file into hook
// observations. Read-only and best-effort: an unreadable file is skipped.

import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { readText } from 'peaks-loop-shared/fs';
import type { HookObservation } from './scan-types.js';
import { maskNonCode } from './hook-convention-text-scan.js';
import { fileImportsMapper, readHooksFromMasked } from './hook-convention-declarations.js';

/** Mirrors the extension set the existing-system hook sampler already uses. */
const HOOK_FILE_EXTS = /\.(ts|js)$/i;

/** A hook file, with the file-level mapper observation that belongs to it. */
export type HookFileReport = { file: string; importsMapper: boolean };

async function listHookFiles(dir: string): Promise<string[]> {
  const found: string[] = [];
  const queue: string[] = [dir];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) queue.push(full);
      else if (HOOK_FILE_EXTS.test(entry.name)) found.push(full);
    }
  }
  return found;
}

export async function readHooksInDirectory(
  absoluteDir: string,
  projectRoot: string
): Promise<{ hooks: HookObservation[]; files: HookFileReport[] }> {
  const paths = await listHookFiles(absoluteDir);
  paths.sort();
  const hooks: HookObservation[] = [];
  const files: HookFileReport[] = [];
  for (const path of paths) {
    let text: string;
    try {
      text = await readText(path);
    } catch {
      continue; // unreadable file — this scan is read-only and best-effort
    }
    const masked = maskNonCode(text);
    const declared = readHooksFromMasked(
      masked,
      relative(projectRoot, path).split(/[\\/]/).join('/')
    );
    if (declared.length === 0) continue;
    hooks.push(...declared);
    // Mapper delegation is observed per FILE: an import belongs to a module,
    // so attributing it to each hook that module exports would over-claim.
    files.push({ file: declared[0]?.file ?? '', importsMapper: fileImportsMapper(text, masked) });
  }
  return { hooks, files };
}
