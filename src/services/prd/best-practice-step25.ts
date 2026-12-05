/**
 * Step 2.5 evidence: a PRD `handed-off` transition must leave a best-practice /
 * co-design record, or the skip must be a RECORD, not a silence.
 *
 * `peaks best-practice-scan` writes one of two shapes under `<project>/best-practice/`:
 *   - a recommendation table at `best-practice/<date>-<slug>.md` (a real scan), or
 *   - a refusal carrying a `SKIPPED` marker — the build's synthetic lookup, a
 *     slug collision, or an explicit skip — either at the primary path or under
 *     `best-practice/skipped/`.
 *
 * Both satisfy the check (the PRD allows "a scan artifact OR a recorded skip").
 * The check is a NAMED WARNING, not a hard gate: the risk note in the PRD says
 * to prefer a named warning + skip record unless the product explicitly asks
 * for a gate, and a hard gate would deadlock every PRD written before the scan
 * ran. The warning code is the stable name a consumer branches on.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export type BestPracticeStep25Kind = 'scan' | 'skip' | 'absent';

export type BestPracticeStep25Evidence = {
  readonly kind: BestPracticeStep25Kind;
  /** The artifact that satisfied the check, or null when absent. */
  readonly path: string | null;
};

/** The stable warning code `checkPrerequisites` emits when no record exists. */
export const BEST_PRACTICE_STEP25_MISSING_CODE = 'PRD_BEST_PRACTICE_SCAN_MISSING';

const BEST_PRACTICE_DIR = 'best-practice';
const SKIPPED_DIR_SEGMENT = 'skipped';
const SKIP_MARKER_RE = /\bSKIPPED\b/;
/** Depth guard for the (small, flat) best-practice tree; deeper is not a scan. */
const MAX_SCAN_DEPTH = 4;

function collectMarkdown(dir: string, found: string[], depth: number): void {
  if (depth > MAX_SCAN_DEPTH) return;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectMarkdown(full, found, depth + 1);
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      found.push(full);
    }
  }
}

/** A file under `skipped/`, or one whose body carries the SKIPPED marker, is a recorded skip. */
function isSkipRecord(path: string): boolean {
  if (path.split(/[\\/]/).includes(SKIPPED_DIR_SEGMENT)) return true;
  try {
    return SKIP_MARKER_RE.test(readFileSync(path, 'utf8'));
  } catch {
    return false;
  }
}

/**
 * The Step 2.5 evidence under `<project>/best-practice/`, or `absent`.
 * Deterministic: files are sorted so the reported path does not depend on the
 * filesystem's enumeration order.
 */
export function findBestPracticeStep25Evidence(projectRoot: string): BestPracticeStep25Evidence {
  const root = join(projectRoot, BEST_PRACTICE_DIR);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    return { kind: 'absent', path: null };
  }
  const files: string[] = [];
  collectMarkdown(root, files, 0);
  files.sort();
  if (files.length === 0) return { kind: 'absent', path: null };
  const skip = files.find(isSkipRecord);
  if (skip !== undefined) return { kind: 'skip', path: skip };
  return { kind: 'scan', path: files[0] ?? null };
}
