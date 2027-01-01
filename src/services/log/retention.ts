/**
 * 7-day log rotation for peaks-loop.
 *
 * daily files are named by UTC date, so a "new day" automatically
 * means a new file. The retention sweep runs at the start of every
 * peaks-loop invocation and removes any `peaks-loop-*.log` whose
 * UTC date is more than `retentionDays` days behind today.
 *
 * No external dep — `fs.readdirSync` + `statSync.mtimeMs` (or, for
 * the name-derived path, parse the YYYY-MM-DD from the file name).
 * We prefer the file NAME (not mtime) so a user who copies an old
 * log back into the directory does not have it re-deleted on the
 * next sweep.
 */

import { readdirSync, statSync, unlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { resolveLogDir } from './logger.js';

const LOG_FILE_NAME_PATTERN = /^peaks-loop-(\d{4}-\d{2}-\d{2})\.log$/;
const MS_PER_DAY = 86_400_000;
const DEFAULT_RETENTION_DAYS = 7;

function dayDiffUtc(nowUtcMidnightMs: number, fileDateUtcMs: number): number {
  return Math.floor((nowUtcMidnightMs - fileDateUtcMs) / MS_PER_DAY);
}

function utcMidnightMs(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export type ApplyRetentionOptions = {
  /** Number of days to keep. Defaults to 7. */
  retentionDays?: number;
  /** Wall-clock for tests. Defaults to `Date.now()`. */
  nowMs?: number;
  /** Override log dir (used by tests). */
  dirOverride?: string;
};

/**
 * Delete any `peaks-loop-YYYY-MM-DD.log` file in the log dir whose
 * UTC date is more than `retentionDays` days older than today.
 * Returns the absolute paths of the deleted files (for tests +
 * observability).
 *
 * The function is best-effort: a per-file unlink failure is
 * silently swallowed (the file may have been removed by another
 * process between the `readdir` and the `unlink`).
 */
function isExpiredLogName(name: string, nowUtcMidnight: number, retentionDays: number): boolean {
  const match = LOG_FILE_NAME_PATTERN.exec(name);
  if (match === null) return false;
  const dateStr = match[1];
  if (dateStr === undefined) return false;
  const fileDateUtcMs = Date.parse(`${dateStr}T00:00:00.000Z`);
  if (Number.isNaN(fileDateUtcMs)) return false;
  return dayDiffUtc(nowUtcMidnight, fileDateUtcMs) > retentionDays;
}

function removeExpiredLogFile(logDir: string, name: string): boolean {
  const fullPath = join(logDir, name);
  try {
    const stat = statSync(fullPath);
    if (!stat.isFile()) return false;
    unlinkSync(fullPath);
    return true;
  } catch (error: unknown) {
    /* best-effort: file removed by another process or perms denied */
    void error;
    return false;
  }
}

export function applyRetention(opts: ApplyRetentionOptions = {}): string[] {
  const retentionDays = opts.retentionDays ?? DEFAULT_RETENTION_DAYS;
  const now = opts.nowMs ?? Date.now();
  const logDir = opts.dirOverride ?? resolveLogDir();

  if (!existsSync(logDir)) return [];

  let names: string[];
  try {
    names = readdirSync(logDir);
  } catch {
    return [];
  }

  const nowUtcMidnight = utcMidnightMs(new Date(now));
  const removed: string[] = [];

  for (const name of names) {
    if (!isExpiredLogName(name, nowUtcMidnight, retentionDays)) continue;
    if (removeExpiredLogFile(logDir, name)) removed.push(join(logDir, name));
  }

  return removed;
}
