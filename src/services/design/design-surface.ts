/**
 * Which changed files count as UI surface, and the component directory the
 * change set implicitly names. Split out of `design-check.ts` to keep that
 * module under the file-size cap; the behavior is unchanged.
 */
import { extname } from 'node:path';

import { normalizePath } from '../../shared/path-utils.js';
import { scanExistingSystem } from '../scan/existing-system-service.js';
import type { DesignCheckResult } from './design-check.js';
import type { PavedRoadFile } from './paved-road.js';

const UI_EXTENSIONS = new Set('.tsx .jsx .vue .svelte .css .scss .sass .less .html'.split(' '));

function underDir(file: string, dir: string | null): boolean {
  const normalized = normalizePath(dir ?? '')
    .replace(/^\.\//, '')
    .replace(/\/+$/, '');
  return normalized !== '' && (file === normalized || file.startsWith(`${normalized}/`));
}

function underAny(file: string, dirs: readonly string[]): boolean {
  return dirs.some((dir) => underDir(file, dir));
}

function isUiFile(appFile: string, paved: PavedRoadFile, componentDir: string | null): boolean {
  if (UI_EXTENSIONS.has(extname(appFile).toLowerCase())) return true;
  return underAny(appFile, paved.pageRoots) || underDir(appFile, componentDir);
}

export function surfaceOf(
  files: readonly string[],
  paved: PavedRoadFile,
  componentDir: string | null
): DesignCheckResult['surface'] {
  const reasons: string[] = [];
  for (const file of files) {
    if (isUiFile(file, paved, componentDir)) reasons.push(`changed: ${normalizePath(file)}`);
  }
  return { isUi: reasons.length > 0, reasons };
}

/** The component dir `scanExistingSystem` already detects; only asked when a path needs it. */
export async function detectComponentDir(
  appRoot: string,
  files: readonly string[],
  paved: PavedRoadFile
): Promise<string | null> {
  const needsDetection = files.some(
    (file) => !UI_EXTENSIONS.has(extname(file).toLowerCase()) && !underAny(file, paved.pageRoots)
  );
  if (!needsDetection) return null;
  return (await scanExistingSystem({ projectRoot: appRoot })).conventions.componentDir;
}
