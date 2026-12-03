/**
 * Shared CLI plumbing for `peaks session 24h-mode` sub-actions: the parent
 * options, the JSON envelope writers and the session-id resolver. They live
 * here so the sub-action modules stay inside the repository's file cap while
 * writing one envelope shape.
 */

import { resolveCanonicalProjectRoot } from '../../services/config/config-service.js';
import type { DriverConflict } from '../../services/24h-mode/index.js';
import type { ProgramIO } from '../cli-helpers.js';

export type Session24hParentOptions = {
  json?: boolean;
  project?: string;
  sessionId?: string;
};

export function printJson(io: ProgramIO, payload: unknown, options: { json?: boolean }): void {
  if (options.json === true) {
    io.stdout(JSON.stringify(payload) + '\n');
  } else {
    io.stdout(JSON.stringify(payload, null, 2) + '\n');
  }
}

export function printError(
  io: ProgramIO,
  code: string,
  message: string,
  options: { json?: boolean }
): void {
  if (options.json === true) {
    io.stderr(JSON.stringify({ ok: false, code, error: message }) + '\n');
  } else {
    io.stderr(`${code}: ${message}\n`);
  }
}

/** A refused driver change, carrying the one action that resolves it. */
export function printDriverConflict(
  io: ProgramIO,
  conflict: DriverConflict,
  options: { json?: boolean }
): void {
  if (options.json === true) {
    io.stderr(
      JSON.stringify({
        ok: false,
        code: conflict.code,
        error: conflict.message,
        nextActions: [conflict.nextAction]
      }) + '\n'
    );
  } else {
    io.stderr(`${conflict.code}: ${conflict.message}\n→ ${conflict.nextAction}\n`);
  }
}

/**
 * Resolve the session id from the parent options; falls back to the
 * canonical session-manager binding if `--session-id` is not set.
 * The dynamic import keeps the static dependency graph clean (no
 * top-level cycle with `session-manager.ts`).
 */
export async function resolveSessionIdAsync(opts: Session24hParentOptions): Promise<string | null> {
  if (opts.sessionId) return opts.sessionId;
  const projectRoot = resolveCanonicalProjectRoot(opts.project ?? process.cwd());
  const { getSessionIdCanonical } = await import('../../services/session/session-manager.js');
  return getSessionIdCanonical(projectRoot);
}
