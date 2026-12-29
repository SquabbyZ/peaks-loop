/** Small synchronous filesystem helpers shared by the stack discovery modules. */

import { existsSync, readdirSync, readFileSync, statSync, type Dirent } from 'node:fs';

export const SKIP_DIRS: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  'target',
  'vendor',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  '.peaks',
  '.idea',
  '.vscode',
  'tools',
  'scripts',
  'examples',
  'fixtures',
  'benchmarks',
  'docs',
  'test',
  'tests'
]);

export const SOURCE_EXTENSIONS: ReadonlySet<string> = new Set([
  'ts',
  'tsx',
  'mts',
  'cts',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'vue',
  'svelte',
  'py',
  'go',
  'rs',
  'java',
  'kt',
  'kts',
  'cs',
  'fs',
  'rb',
  'php',
  'swift',
  'dart',
  'c',
  'cc',
  'cpp',
  'h',
  'hpp',
  'ets'
]);

export function isSkippedDir(name: string): boolean {
  return name.startsWith('.') || SKIP_DIRS.has(name);
}

export function isDirectory(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory();
}

export function readTextIfExists(path: string): string | null {
  if (!existsSync(path)) return null;
  return readFileSync(path, 'utf8');
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function readJsonRecord(path: string): Record<string, unknown> | null {
  const raw = readTextIfExists(path);
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch (error: unknown) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export function listDirEntries(dir: string): Dirent[] {
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0
    );
  } catch {
    return [];
  }
}

export function fileNamesFrom(entries: readonly Dirent[]): Set<string> {
  const names = new Set<string>();
  for (const entry of entries) {
    if (!entry.isDirectory()) names.add(entry.name);
  }
  return names;
}

export function joinRel(base: string, name: string): string {
  return base === '' ? name : `${base}/${name}`;
}

export function extensionOf(name: string): string {
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  return dot === -1 ? '' : lower.slice(dot + 1);
}

export function isSourceFile(name: string): boolean {
  return SOURCE_EXTENSIONS.has(extensionOf(name));
}
