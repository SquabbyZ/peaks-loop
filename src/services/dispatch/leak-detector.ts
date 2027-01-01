/**
 * Slice #009 / G5 RL-7 — dispatch record leak detector.
 *
 * After peaks-code's reducer consumes a batch, any dispatch record that
 * is still `disposed === false` AND was created more than `thresholdMs`
 * ago is a **leak**. This helper scans the on-disk records under
 * `.peaks/_sub_agents/<sid>/` and returns the leaked ones. The CLI or
 * the reducer's next-batch step emits a user-visible warning when the
 * list is non-empty.
 *
 * Threshold: 1h (configurable). Rationale: the longest empirical
 * peaks-rd / peaks-qa fan-out + reducer cycle is < 60s; the threshold
 * gives slow slices margin without hiding leaks for the next session.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDispatchStatus, isOutcome, type DispatchRecord } from './dispatch-record-writer.js';

export const DEFAULT_LEAK_THRESHOLD_MS = 3_600_000; // 1 hour

export interface LeakedRecord {
  readonly path: string;
  readonly record: DispatchRecord;
  readonly ageMs: number;
}

function isDispatchRecordFileName(entry: string): boolean {
  return entry.startsWith('dispatch-') && entry.endsWith('.json');
}

type ReadRecordResult =
  { readonly ok: true; readonly record: DispatchRecord } | { readonly ok: false };

function readDispatchRecord(fullPath: string): ReadRecordResult {
  let raw: string;
  try {
    raw = readFileSync(fullPath, 'utf8');
  } catch {
    return { ok: false }; // skip unreadable files
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false }; // skip malformed files
  }
  return isRecordShape(parsed) ? { ok: true, record: parsed } : { ok: false };
}

export function findLeakedDispatchRecords(
  projectRoot: string,
  sessionId: string,
  options: { now?: () => Date; thresholdMs?: number } = {}
): readonly LeakedRecord[] {
  const now = options.now ?? (() => new Date());
  const thresholdMs = options.thresholdMs ?? DEFAULT_LEAK_THRESHOLD_MS;
  const nowMs = now().getTime();

  const dir = join(projectRoot, '.peaks', '_sub_agents', sessionId);
  if (!existsSync(dir)) return [];

  const out: LeakedRecord[] = [];
  for (const entry of readdirSync(dir)) {
    if (!isDispatchRecordFileName(entry)) continue;
    const fullPath = join(dir, entry);
    const read = readDispatchRecord(fullPath);
    if (!read.ok) continue;
    const record = read.record;
    if (record.disposed === true) continue;
    const createdMs = Date.parse(record.createdAt);
    if (Number.isNaN(createdMs)) continue;
    const ageMs = nowMs - createdMs;
    if (ageMs < thresholdMs) continue;
    out.push({ path: fullPath, record, ageMs });
  }
  return out;
}

function isDispatchRecordBody(obj: Record<string, unknown>): boolean {
  const stringFields = ['createdAt', 'role', 'requestId', 'sessionId', 'prompt'];
  return (
    stringFields.every((key) => typeof obj[key] === 'string') &&
    isOutcome(obj.outcome) &&
    isDispatchStatus(obj.status) &&
    typeof obj.disposed === 'boolean' &&
    Array.isArray(obj.artifactPaths)
  );
}

function isRecordShape(v: unknown): v is DispatchRecord {
  if (typeof v !== 'object' || v === null) return false;
  const obj = v as Record<string, unknown>;
  return isDispatchRecordBody(obj);
}
