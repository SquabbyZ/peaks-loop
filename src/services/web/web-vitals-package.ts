/**
 * Reads the pinned `web-vitals` package assets used by peaks.
 *
 * The package exports the browser ESM module at its root but not the IIFE
 * bundle path, so resolution goes through the package entry and then its
 * sibling `web-vitals.iife.js`. Both values come from the installed production
 * dependency; no CDN or network read happens here.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const PACKAGE_ENTRY = require.resolve('web-vitals');
const PACKAGE_ROOT = resolve(dirname(PACKAGE_ENTRY), '..');

/** Absolute path to the browser IIFE bundle shipped by `web-vitals`. */
export function webVitalsIifePath(): string {
  return join(dirname(PACKAGE_ENTRY), 'web-vitals.iife.js');
}

/** The browser IIFE source, without a trailing newline. */
export function readWebVitalsIifeSource(): string {
  return readFileSync(webVitalsIifePath(), 'utf8').trimEnd();
}

/** The installed `web-vitals` version, validated as a non-empty string. */
export function readWebVitalsPackageVersion(): string {
  const raw = readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('WEB_VITALS_PACKAGE_INVALID: installed web-vitals package.json is malformed');
  }
  const version = (parsed as Record<string, unknown>)['version'];
  if (typeof version !== 'string' || version === '') {
    throw new Error('WEB_VITALS_PACKAGE_INVALID: installed web-vitals package.json has no version');
  }
  return version;
}
