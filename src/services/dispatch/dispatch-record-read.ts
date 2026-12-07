/**
 * Read side of a dispatch record: parse the on-disk JSON and run it through the
 * backward-compat upgrade so older records acquire the G5 / G6 fields.
 *
 * Split out of `dispatch-record-writer.ts` so the writer and the heartbeat
 * transition path judge a record through one implementation instead of a
 * private copy each.
 */
import { existsSync, readFileSync } from 'node:fs';

import type { DispatchRecord } from './dispatch-record-types.js';
import { upgradeRecord } from './dispatch-record-upgrade.js';

/**
 * Read a dispatch record with backward-compat defaults. Old records
 * missing G5 / G6 fields are upgraded on read (no error, no overwrite).
 */
export function readRecord(recordPath: string): DispatchRecord {
  if (!existsSync(recordPath)) {
    const err = new Error(`Dispatch record not found: ${recordPath}`) as Error & {
      code: string;
      path: string;
    };
    err.code = 'RECORD_NOT_FOUND';
    (err as unknown as { path: string }).path = recordPath;
    throw err;
  }
  const raw = readFileSync(recordPath, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error: unknown) {
    const err = new Error(`Invalid dispatch record JSON: ${(error as Error).message}`) as Error & {
      code: string;
    };
    err.code = 'INVALID_RECORD_JSON';
    throw err;
  }
  return upgradeRecord(parsed);
}

/** Read multiple records from a list of paths. Tolerates missing files. */
export function readRecords(paths: readonly string[]): DispatchRecord[] {
  const out: DispatchRecord[] = [];
  for (const p of paths) {
    try {
      out.push(readRecord(p));
    } catch (error: unknown) {
      const code = (error as { code?: string }).code;
      if (code === 'RECORD_NOT_FOUND') {
        continue;
      }
      throw error;
    }
  }
  return out;
}
