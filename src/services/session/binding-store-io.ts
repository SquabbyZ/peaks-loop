/**
 * Binding store — filesystem IO, path helpers and caller identity.
 *
 * Read / write of the persisted binding plus the small helpers they and the
 * instance operations share. Extracted verbatim from `binding-store.ts` so that
 * module stays under the raw-line cap; the public functions are re-exported from
 * the parent module.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';
import { BindingSchema, type Binding } from './binding-store-schema.js';

const LEGACY_SESSION_FILE = '.session.json';

export function getCanonicalPath(projectRoot: string): string {
  return join(defaultStateRoot(projectRoot), 'session.json');
}

function getLegacyPath(projectRoot: string): string {
  return join(projectRoot, '.peaks', LEGACY_SESSION_FILE);
}

function getCurrentOuterSessionId(): string {
  const peaks = process.env.PEAKS_OUTER_SESSION_ID;
  if (typeof peaks === 'string' && peaks.length > 0) return peaks;
  const claude = process.env.CLAUDE_CODE_SESSION_ID;
  if (typeof claude === 'string' && claude.length > 0) return claude;
  return 'unknown';
}

/**
 * Build the *real* caller identity for the current process.
 *
 * v2.18.0 P0 fix: `getCurrentOuterSessionId()` alone is not a
 * process-unique signal — two Claude Code windows on the same
 * host share the same `CLAUDE_CODE_SESSION_ID` (it is bound to
 * the IDE / app session, not the window), and a CI runner with
 * both env vars unset returns the literal `'unknown'` sentinel
 * for every process. Suffixing with `process.pid` makes the
 * callerId process-unique without changing the surface (no new
 * that "one Claude instance keeps one sid across multiple
 * peaks-* skill activations" — a single process keeps a constant
 * pid across the whole run, including `/compact`.
 *
 * The `#` separator is safe here: `InstanceRecord.callerId` uses
 * `z.string().min(1)` (no regex), and the v2.16.0 binding schema
 * has no path-embedding constraint on callerId (unlike the
 * platform D1 `CALLER_ID_REGEX` which only applies to the CLI
 * surface in `caller-id-types.ts`).
 *
 * The resulting string is stored on `InstanceRecord.callerId`
 * AND on `Binding.ownerHint` (advisory metadata; kept for
 * back-compat reads of the v2.16.0 schema).
 */
export function getCurrentCallerId(): string {
  const envSignal = getCurrentOuterSessionId();
  return `${envSignal}#${process.pid}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

function backupCorruptFile(projectRoot: string): void {
  const canonical = getCanonicalPath(projectRoot);
  if (!existsSync(canonical)) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = `${canonical}.bak.${stamp}`;
  try {
    copyFileSync(canonical, backup);
  } catch (err) {
    // best-effort backup; do not block rebuild. Surface a warning so
    // silent-warning-detector does not flag this branch.
    process.stderr.write(
      `[binding-store] backup ${canonical} → ${backup} failed: ${String(err)}\n`
    );
  }
}

/**
 * Read the project-level binding.
 *
 * Returns null if no binding exists. Returns a migrated v2.16.0 binding
 * when legacy schema is detected (one-shot auto-migration; original
 * legacy file is NOT deleted — caller decides retention policy).
 *
 * On schema violation (corrupt JSON or missing required field), the file
 * is backed up as `<path>.bak.<ISO>` and null is returned. The next
 * write call will recreate the binding from scratch.
 */
export function readBinding(projectRoot: string): Binding | null {
  const canonical = getCanonicalPath(projectRoot);
  const legacy = getLegacyPath(projectRoot);
  const pathToRead = existsSync(canonical) ? canonical : existsSync(legacy) ? legacy : null;
  if (pathToRead === null) return null;

  let raw: string;
  try {
    raw = readFileSync(pathToRead, 'utf8');
  } catch (err) {
    // IO failure is indistinguishable from "no binding" to the caller;
    // log the cause for forensics and return null so ensureSession can
    // rebuild from scratch.
    process.stderr.write(`[binding-store] read ${pathToRead} failed: ${String(err)}\n`);
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    backupCorruptFile(projectRoot);
    return null;
  }

  // v2.16.0 schema hit.
  const validated = BindingSchema.safeParse(parsed);
  if (validated.success) {
    return validated.data;
  }

  // Legacy schema (single-session): auto-migrate to one-instance registry.
  const migrated = migrateLegacyBinding(parsed);
  if (migrated !== null) return migrated;

  // Unrecognised shape: back up and return null.
  backupCorruptFile(projectRoot);
  return null;
}

/**
 * Auto-migrate a legacy single-session binding to the one-instance registry.
 * Returns null for any non-object or missing-field shape (including JSON null).
 */
function migrateLegacyBinding(parsed: unknown): Binding | null {
  if (parsed === null || typeof parsed !== 'object') return null;
  const legacyShape = parsed as {
    sessionId?: unknown;
    createdAt?: unknown;
    projectRoot?: unknown;
  };
  if (
    typeof legacyShape.sessionId !== 'string' ||
    typeof legacyShape.createdAt !== 'string' ||
    typeof legacyShape.projectRoot !== 'string'
  ) {
    return null;
  }
  // Auto-migrate marks lastHeartbeat as `now` (not `createdAt`) so the
  // Legacy bindings date from the pre-v2.16.0 single-session era;
  // their createdAt predates the binding sentinel concept entirely.
  const migratedAt = nowIso();
  return {
    ownerHint: getCurrentCallerId(),
    pid: process.pid,
    lastHeartbeat: migratedAt,
    scope: legacyShape.projectRoot,
    instances: {
      [legacyShape.sessionId]: {
        startedAt: legacyShape.createdAt,
        roles: [],
        callerId: getCurrentCallerId(),
        lastHeartbeat: migratedAt
      }
    }
  };
}

/**
 * Persist the binding atomically. Caller passes the full binding object;
 * the store does NOT merge — pass the result of `readBinding` (or
 * `withInstance`) and modify in place.
 */
export function writeBinding(projectRoot: string, binding: Binding): void {
  const canonical = getCanonicalPath(projectRoot);
  const dir = dirname(canonical);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const validated = BindingSchema.parse(binding);
  writeFileSync(canonical, JSON.stringify(validated, null, 2), 'utf8');
}

const SID_RADIX = 36;
const SID_RANDOM_START = 2;
const SID_RANDOM_LENGTH = 6;

export function generateSid(): string {
  const now = new Date();
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const rand = Math.random()
    .toString(SID_RADIX)
    .slice(SID_RANDOM_START, SID_RANDOM_START + SID_RANDOM_LENGTH);
  return `${yyyy}-${mm}-${dd}-session-${rand}`;
}
