/**
 * Small argument helpers for the `peaks prd handoff` commands. Extracted from
 * `prd-commands.ts` so that module stays under the 300 raw-line cap.
 */

import { readFile } from 'node:fs/promises';

/** Split a comma-separated string into a trimmed, non-empty list.
 *  Empty / undefined input → empty array. */
export function splitCsv(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Resolve the `--body` argument: if it starts with `@`, read the
 *  referenced file as UTF-8; otherwise treat as a literal string. */
export async function resolveBody(bodyArg: string): Promise<string> {
  if (bodyArg.startsWith('@')) {
    const filePath = bodyArg.slice(1);
    return readFile(filePath, 'utf8');
  }
  return bodyArg;
}
