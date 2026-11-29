/**
 * Atomic JSON write for a dispatch record.
 *
 * The parent directory is created first, the serialised record goes to a pid-
 * and clock-unique temporary sibling, and the rename puts it in place in one
 * step, so a crash mid-write cannot leave a half-truncated record behind.
 */
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import type { DispatchRecord } from './dispatch-record-types.js';

export function writeAtomic(path: string, record: DispatchRecord): void {
  const dir = dirname(path);
  // exists (every heartbeat + every dispatch read-modify-write).
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  const safeTmp = resolve(dir, tmp.split(/[\\/]/).pop() as string);
  writeFileSync(safeTmp, JSON.stringify(record, null, 2) + '\n', 'utf8');
  renameSync(safeTmp, path);
}
