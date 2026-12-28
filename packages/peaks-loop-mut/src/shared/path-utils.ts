/**
 * Package-local subset of the main repo's `src/shared/path-utils.ts`.
 *
 * Copied for the OCR family that now lives in this package: a published
 * package cannot import the main repo, and only these helpers are used.
 * Behaviour is identical to the canonical implementations.
 */
import { realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

export function normalizePath(p: string): string {
  return p.replace(/\\/g, '/');
}

export function pathsEqual(a: string, b: string): boolean {
  return normalizePath(a) === normalizePath(b);
}

export function isInsidePath(childPath: string, parentPath: string): boolean {
  const relativePath = relative(parentPath, childPath);
  return relativePath === '' || (!relativePath.startsWith('..') && !isAbsolute(relativePath));
}

export function isWindowsAbsolutePath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path);
}

export function resolveInputPath(path: string): string {
  return isWindowsAbsolutePath(path) ? normalizePath(path) : resolve(path);
}

export function stableRealPath(path: string): string {
  return realpathSync(resolveInputPath(path));
}
