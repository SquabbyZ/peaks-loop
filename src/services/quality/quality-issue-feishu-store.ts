/**
 * The Feishu outbox: idempotency state on disk.
 *
 * One entry per issue fingerprint. A published entry makes a repeat publish a
 * duplicate; a failed write leaves a pending entry that a later publish
 * retries. The file lives in the session quality directory.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { qualityDir, writeQualityFile } from './quality-evidence.js';

export const FEISHU_OUTBOX_FILE = 'feishu-outbox.json';

export type OutboxEntry = {
  readonly status: 'published' | 'pending';
  readonly recordId: string | null;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly updatedAt: string;
};

export type Outbox = Readonly<Record<string, OutboxEntry>>;

export type OutboxResult =
  | { readonly ok: true; readonly outbox: Record<string, OutboxEntry> }
  | { readonly ok: false; readonly reason: string };

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function readOutbox(projectRoot: string): OutboxResult {
  const file = join(qualityDir(projectRoot), FEISHU_OUTBOX_FILE);
  if (!existsSync(file)) return { ok: true, outbox: {} };
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ok: false, reason: 'outbox is not a JSON object' };
    }
    return { ok: true, outbox: parsed as Record<string, OutboxEntry> };
  } catch (error) {
    return { ok: false, reason: `outbox is unreadable: ${reasonOf(error)}` };
  }
}

export function writeOutbox(projectRoot: string, outbox: Outbox): string {
  return writeQualityFile(projectRoot, FEISHU_OUTBOX_FILE, `${JSON.stringify(outbox, null, 2)}\n`);
}
