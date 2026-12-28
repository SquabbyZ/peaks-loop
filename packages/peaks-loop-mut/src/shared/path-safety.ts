/**
 * Package-local copy of `isUnsafePathInput` from the main repo's
 * `src/shared/path-safety.ts`; the OCR family uses only this guard.
 */
import { normalizePath } from './path-utils.js';

function hasUnsafePathShape(input: string): boolean {
  const normalized = normalizePath(input);

  if (input.includes('\\')) return true;
  if (!normalized || normalized === '.' || normalized === '..') return true;
  if (normalized.startsWith('/') || normalized.startsWith('//')) return true;
  if (/^[A-Za-z]:/.test(normalized)) return true;
  if (normalized.includes('://')) return true;
  if (/^[^@\s]+@[^:\s]+:.+/.test(normalized)) return true;

  return normalized
    .split('/')
    .some((segment) => segment.length === 0 || segment === '.' || segment === '..');
}

export function isUnsafePathInput(input: string): boolean {
  return hasUnsafePathShape(input);
}
