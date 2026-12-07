/**
 * Coercion and small I/O helpers shared by the bundle reader's kind-specific
 * importers. Every value here comes from an untrusted bundle payload, so each
 * helper narrows `unknown` to the column shape the receiver writes.
 */

import { readdirSync, readFileSync } from 'node:fs';

import {
  BundleImportToStableForbiddenError,
  BundleMalformedError
} from './bundle-reader-errors.js';

/** SHA-256 content-hash filename pattern. */
export const SHA256_RE = /^[0-9a-f]{64}$/;

/** Coerce a possibly-unknown value to a string lifecycle status, defaulting to "candidate". */
export function readSourceLifecycle(release: Record<string, unknown>): string {
  return typeof release.lifecycle_status === 'string' ? release.lifecycle_status : 'candidate';
}

/**
 * The reader always lands as `candidate`; any other source status is refused.
 * Layered at every import site for defense in depth.
 */
export function enforceImportAsCandidate(status: string): void {
  if (status !== 'candidate') {
    throw new BundleImportToStableForbiddenError(status);
  }
}

/** Coerce an unknown value to a boolean-ish 0/1 column value. */
export function bool01(value: unknown, defaultValue: 0 | 1): 0 | 1 {
  if (value === undefined) return defaultValue;
  return value ? 1 : 0;
}

/** Coerce an unknown value to a string column value (empty string default). */
export function str(value: unknown, defaultValue = ''): string {
  return typeof value === 'string' ? value : defaultValue;
}

/** Coerce an unknown value to a string-or-null column value. */
export function strOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** Coerce an unknown value to a JSON-stringified column value. */
export function jsonArr(value: unknown): string {
  return JSON.stringify((value as unknown[]) ?? []);
}

/** Coerce an unknown value to an ISO-8601 string (now() default). */
export function isoOrNow(value: unknown): string {
  return typeof value === 'string' ? value : new Date().toISOString();
}

/** Now as an ISO string. */
export function nowIso(): string {
  return new Date().toISOString();
}

/** Safe directory listing (returns [] on error). */
export function readDirEntries(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** Read and JSON.parse a file, throwing BundleMalformedError on parse failure. */
export function readJsonOrThrow(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf-8'));
  } catch (err: unknown) {
    throw new BundleMalformedError(
      `manifest.json could not be parsed: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}
