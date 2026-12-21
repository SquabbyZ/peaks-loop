// Terminal identity helpers shared by the terminal registry/claims and the
// Playwright multi-terminal session store.
//
// A terminal id is derived from the process environment: the platform's own
// terminal-session id when present, otherwise a hash of (ppid, SSH_TTY). A
// claim key is a single path segment so it can name a file under
// `.peaks/_runtime/terminal-claims/` without traversal.
import { createHash } from 'node:crypto';

/** Hex characters kept from the sha256 of (ppid, tty) for the derived id. */
export const TERMINAL_HASH_CHARS = 16;
/** Longest id `sanitizeTerminalId` will emit. */
export const TERMINAL_ID_MAX_CHARS = 64;
const CLAIM_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

export function sanitizeTerminalId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, TERMINAL_ID_MAX_CHARS);
}

/**
 * Derive a stable terminal id from the process environment. Prefers the
 * platform's own terminal-session id (macOS Terminal, Windows Terminal) and
 * falls back to a hash of (ppid, tty).
 */
export function deriveTerminalId(
  env: NodeJS.ProcessEnv = process.env,
  ppid: number = process.ppid
): string {
  const termSession = env.TERM_SESSION_ID;
  if (termSession && termSession.length > 0) {
    return sanitizeTerminalId(termSession);
  }
  const wtSession = env.WT_SESSION;
  if (wtSession && wtSession.length > 0) {
    return sanitizeTerminalId(`wt-${wtSession}`);
  }
  const tty = env.SSH_TTY ?? 'no-tty';
  const hash = createHash('sha256')
    .update(`${ppid}-${tty}`)
    .digest('hex')
    .slice(0, TERMINAL_HASH_CHARS);
  return `tty-${hash}`;
}

/** True when `key` is a safe single-segment claim key (1-80 chars). */
export function isValidClaimKey(key: string): boolean {
  return CLAIM_KEY_PATTERN.test(key);
}
