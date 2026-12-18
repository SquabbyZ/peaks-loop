/**
 * The skill-presence shape and its mode vocabulary.
 *
 * `full-auto` is the current default; the legacy `swarm` and `standard` tokens
 * are normalized on read / CLI input to `'full-auto'` (never crash, never drop
 * the presence).
 */

import type { PresenceRoleTier } from './presence-role.js';

export type SkillPresenceMode = 'full-auto' | 'assisted' | 'strict' | '24h';

export const VALID_SKILL_PRESENCE_MODES: ReadonlyArray<SkillPresenceMode> = [
  'full-auto',
  'assisted',
  'strict',
  '24h'
];

export const LEGACY_SKILL_PRESENCE_MODE_ALIASES: Readonly<Record<string, SkillPresenceMode>> = {
  swarm: 'full-auto',
  // The context verdict labels every non-24h profile "standard"; accepting that
  // label here keeps `--mode standard` from failing after a probe returned it.
  standard: 'full-auto'
};

export function isSkillPresenceMode(value: string): value is SkillPresenceMode {
  return (VALID_SKILL_PRESENCE_MODES as ReadonlyArray<string>).includes(value);
}

/**
 * Normalize a raw on-disk / CLI mode token to a current `SkillPresenceMode`.
 * Current values pass through; the legacy `'swarm'` alias maps to `'full-auto'`;
 * anything else returns `undefined` so the caller can decide. Never throws.
 */
export function normalizeSkillPresenceMode(
  value: string | undefined | null
): SkillPresenceMode | undefined {
  if (typeof value !== 'string' || value.length === 0) return undefined;
  if (isSkillPresenceMode(value)) return value;
  return LEGACY_SKILL_PRESENCE_MODE_ALIASES[value];
}

export type SkillPresence = {
  skill: string;
  mode?: SkillPresenceMode;
  gate?: string;
  /** The skill's role tier (`orchestrator` | `bee`; `null` for an unknown skill). */
  role?: PresenceRoleTier | null;
  sessionId?: string;
  /**
   * Identifier of the *outer* session — the harness session that is currently
   * driving the LLM. Sourced from `PEAKS_OUTER_SESSION_ID` when set, with
   * `CLAUDE_CODE_SESSION_ID` as a fallback for Claude Code. Stamped onto the
   * presence file so the status line can tell whether the recorded skill belongs
   * to the live outer session (show it) or a previous one (render idle).
   */
  outerSessionId?: string;
  /**
   * Set when the outer session id changed between the last presence write and
   * this one AND the bound peaks session has a different (or no) recorded outer
   * session id. Informational only; it tells consumers that an outer-session
   * swap was observed on the previous heartbeat.
   */
  outerSessionMismatch?: {
    previous?: string;
    current: string;
    boundSessionId: string;
    boundOuterSessionId?: string;
  };
  setAt: string;
  lastHeartbeat?: string;
};
