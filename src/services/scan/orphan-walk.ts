// src/services/scan/orphan-walk.ts
//
// The project walk and file reads behind the orphan scan. Read-only;
// unreadable files become warnings in the report rather than failures.

import type { Dirent } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { SKIP_DIRS } from './orphan-scan-config.js';

async function readDirEntries(dir: string): Promise<Dirent[]> {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function walkDir(dir: string, projectRoot: string, out: string[]): Promise<void> {
  for (const entry of await readDirEntries(dir)) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkDir(full, projectRoot, out);
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      // Normalize to POSIX separators: downstream filters (e.g.
      // `f.startsWith('src/cli/commands/')`) expect forward slashes regardless
      // of host OS.
      out.push(relative(projectRoot, full).split(sep).join('/'));
    }
  }
}

export async function walkProject(projectRoot: string, includeDirs: string[]): Promise<string[]> {
  const files: string[] = [];
  for (const rel of includeDirs) {
    const abs = join(projectRoot, rel);
    if (!(await isDir(abs))) continue;
    await walkDir(abs, projectRoot, files);
  }
  return files;
}

export async function isDir(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

export function lineOf(content: string, matchIndex: number): number {
  return content.slice(0, matchIndex).split('\n').length;
}

/** Read every walked file, recording an unreadable one as a warning. */
export async function readProjectContents(
  projectRoot: string,
  files: string[],
  warnings: string[]
): Promise<Map<string, string>> {
  const contents = new Map<string, string>();
  for (const rel of files) {
    const full = join(projectRoot, rel);
    try {
      contents.set(rel, await readFile(full, 'utf8'));
    } catch (error) {
      warnings.push(`unreadable: ${rel}: ${(error as Error).message}`);
    }
  }
  return contents;
}
