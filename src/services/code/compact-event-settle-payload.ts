import type { CompactTrigger } from './compact-event-settle-types.js';

/**
 * Read `trigger` out of an already-parsed `PostCompact` payload.
 *
 * Anything that is not exactly `'manual'` or `'auto'` yields `undefined` — a
 * missing field, a `null`, a number, another string, a payload that is not an
 * object at all. This function never throws and never guesses.
 */
export function readTriggerFromHookPayload(payload: unknown): CompactTrigger | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined;
  const raw = (payload as { trigger?: unknown }).trigger;
  return raw === 'manual' || raw === 'auto' ? raw : undefined;
}

/**
 * Read the harness session id out of an already-parsed `PostCompact` payload.
 *
 * Same contract as `readTriggerFromHookPayload`: a missing field, an empty
 * string, a number, a non-object payload — every one of those is `undefined`,
 * and "absent" is an expected input rather than an error.
 */
export function readSessionIdFromHookPayload(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined;
  const raw = (payload as { session_id?: unknown }).session_id;
  return typeof raw === 'string' && raw.length > 0 ? raw : undefined;
}
