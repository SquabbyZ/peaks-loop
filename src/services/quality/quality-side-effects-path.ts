/**
 * The JSON-path resolver shared by the side-effect probes. A path is dotted or
 * indexed (`answer`, `$.choices[0].message`, `items[2].status`); the same
 * resolver reads an HTTP body and a command's stdout. An invalid path is a
 * config refusal, so the resolver only ever sees a validated path.
 */

const JSON_PATH = /^\$?[A-Za-z0-9_$]*(\.[A-Za-z0-9_$]+|\[\d+\])*$/;

export function isJsonPath(path: string): boolean {
  if (!JSON_PATH.test(path)) return false;
  // A bare `$` resolves to the whole body/stdout, which must never be stored.
  return normalizedPath(path).length > 0;
}

function normalizedPath(path: string): string {
  const withoutRoot = path.startsWith('$') ? path.slice(1) : path;
  return withoutRoot.startsWith('.') ? withoutRoot.slice(1) : withoutRoot;
}

function segmentsOf(path: string): (string | number)[] {
  const segments: (string | number)[] = [];
  for (const match of normalizedPath(path).matchAll(/\[(\d+)\]|([A-Za-z0-9_$]+)/g)) {
    if (match[1] !== undefined) segments.push(Number(match[1]));
    else if (match[2] !== undefined) segments.push(match[2]);
  }
  return segments;
}

/** The last named segment of a path, lowercased, skipping a trailing index (`tokens[0]` -> tokens). */
export function lastPathSegment(path: string): string {
  const segments = segmentsOf(path);
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index];
    if (typeof segment === 'string') return segment.toLowerCase();
  }
  return '';
}

export function resolveJsonPath(
  root: unknown,
  path: string
): { readonly found: boolean; readonly value: unknown } {
  let current: unknown = root;
  for (const segment of segmentsOf(path)) {
    if (typeof segment === 'number') {
      if (!Array.isArray(current) || segment >= current.length) {
        return { found: false, value: null };
      }
      current = current[segment];
      continue;
    }
    if (current === null || typeof current !== 'object' || Array.isArray(current)) {
      return { found: false, value: null };
    }
    const record = current as Record<string, unknown>;
    if (!Object.hasOwn(record, segment)) return { found: false, value: null };
    current = record[segment];
  }
  return { found: true, value: current };
}

/** A deterministic string for comparison; an object is serialised, never `[object Object]`. */
export function asComparable(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null) return 'null';
  return JSON.stringify(value) ?? '';
}
