/**
 *
 * Per-slice ephemeral runtime state, keyed by rid. Lives under
 * `.peaks/_runtime/<sessionId>/workflow-state/<rid>.json` (gitignored
 * alongside the rest of `.peaks/_runtime/`).
 *
 * Today only the skip-marker shape is persisted. Future workflow-edit
 * primitives (e.g. `peaks workflow inject`, `peaks workflow unskip`)
 * can extend the schema additively.
 *
 * Design:
 *   - Synchronous read (the state file is tiny, < 200 bytes; not worth
 *     an async I/O layer for it).
 *   - Synchronous write (same rationale; the file is in the user's
 *     own `.peaks/_runtime/` and the write is bounded by the
 *     dispatcher that already has the file handle).
 *   - Tolerate malformed JSON: returns null on parse error so the
 *     caller can treat "no state" as "no skip applied" rather than
 *     blowing up the workflow.
 */
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { getSessionDir, tryGetSessionDir } from '../session/getSessionDir.js';

export type WorkflowSkipState = {
  rid: string;
  skippedGates: string[];
  skipReason: string;
  skipAppliedAt: string; // ISO 8601 UTC
  skipAppliedBy: string;
  callerKind: 'human' | 'llm' | 'script';
};

/** C0/C1 controls and DEL. A newline or escape in a printed field is a spoofed line. */
export function hasControlChars(value: string): boolean {
  for (const char of value) {
    if (char < ' ' || char === '\u007f' || (char >= '\u0080' && char <= '\u009f')) return true;
  }
  return false;
}

/**
 * The state file, or `null` when the session id cannot name a session dir.
 * The TOTAL entry: the read and delete frames answer "no state" for it; the
 * write frame cannot proceed and takes the throwing entry instead.
 */
function stateFilePath(projectRoot: string, sessionId: string, rid: string): string | null {
  const resolved = tryGetSessionDir(projectRoot, sessionId);
  return resolved.ok ? join(resolved.dir, 'workflow-state', `${rid}.json`) : null;
}

/**
 * Read the skip-state for a rid, or `null` if no state file exists or
 * the file is malformed. The caller is expected to treat `null` as
 * "no skip applied; evaluate all gates normally".
 *
 * A NULL IS SILENCE, AND SILENCE MEANS "NO SKIP HONOURED". The shape check refuses
 * a record the write path could not have produced — an empty reason, or no gate
 * named — so a hand-planted file that satisfies field PRESENCE but not the write
 * rules lands here as `null` and the gates are evaluated. That is the safe
 * direction: the cost is a skip that stops applying, stated in the RD artifact,
 * not a bypass that starts applying.
 */
export function readSkipState(
  projectRoot: string,
  sessionId: string,
  rid: string
): WorkflowSkipState | null {
  const path = stateFilePath(projectRoot, sessionId, rid);
  if (path === null || !existsSync(path)) {
    return null;
  }
  try {
    const raw = readFileSync(path, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!isWorkflowSkipState(parsed)) {
      return null;
    }
    return parsed;
  } catch (error: unknown) {
    // Missing or malformed skip state: treat as absent.
    void error;
    return null;
  }
}

/**
 * Write (or overwrite) the skip-state for a rid. Returns the absolute
 * path to the file that was written. Caller is responsible for
 * surfacing this in the envelope as `persistedTo`.
 */
export function writeSkipState(
  projectRoot: string,
  sessionId: string,
  state: WorkflowSkipState
): string {
  const path = join(getSessionDir(projectRoot, sessionId), 'workflow-state', `${state.rid}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  return path;
}

/**
 * Delete the skip-state file for a rid. Idempotent: missing file is
 * a no-op (returns false). Used by `peaks workflow unskip` (v2) and
 * by the rollback path of `applySkip` if the caller passes
 * `--dry-run` and we want to clean up any preview state.
 */
export function deleteSkipState(projectRoot: string, sessionId: string, rid: string): boolean {
  const path = stateFilePath(projectRoot, sessionId, rid);
  if (path === null || !existsSync(path)) {
    return false;
  }
  unlinkSync(path);
  return true;
}

function isCleanGate(g: unknown): boolean {
  return typeof g === 'string' && g.trim().length > 0 && g === g.trim() && !hasControlChars(g);
}

function isCleanString(value: unknown): value is string {
  return typeof value === 'string' && !hasControlChars(value);
}

function isNonEmptyCleanString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !hasControlChars(value);
}

function isCallerKind(value: unknown): boolean {
  return value === 'human' || value === 'llm' || value === 'script';
}

function hasCleanAuditFields(v: Partial<WorkflowSkipState>): boolean {
  return (
    typeof v.rid === 'string' && isCleanString(v.skipAppliedAt) && isCleanString(v.skipAppliedBy)
  );
}

function isWorkflowSkipState(value: unknown): value is WorkflowSkipState {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const v = value as Partial<WorkflowSkipState>;
  if (!hasCleanAuditFields(v)) return false;
  if (!Array.isArray(v.skippedGates)) return false;
  if (v.skippedGates.length === 0) return false;
  if (!v.skippedGates.every(isCleanGate)) return false;
  if (!isNonEmptyCleanString(v.skipReason)) return false;
  if (!isCallerKind(v.callerKind)) return false;
  return true;
}
