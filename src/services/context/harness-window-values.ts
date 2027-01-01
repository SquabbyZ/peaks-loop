/**
 * Harness auto-compact window — constants and pure helpers.
 *
 * Extracted verbatim from `harness-window-config.ts` so that module stays under
 * the raw-line cap. Every declaration here is re-exported from the config module
 * (or imported by it), so no importer outside the pair changes.
 */

import { existsSync, readFileSync } from 'node:fs';

import { isUserHomeProjectRoot } from '../config/config-safety.js';
import type { SettingsFileShape } from './harness-window-types.js';

/**
 * Peaks-owned opt-out flag, read from the SAME machine-local `env` block the
 * window key is written to.
 *
 * Why it exists: `resetHarnessWindow` must be a real rollback. Without a
 * durable opt-out, the next context probe would simply write the key back
 * and the user's "remove it" would last until the next tool call — a
 * rollback in name only. Absent (or any value other than `off`) = sync is
 * enabled, which keeps every project installed by an earlier release
 * unchanged.
 */
export const HARNESS_WINDOW_SYNC_OPTOUT_KEY = 'PEAKS_HARNESS_WINDOW_SYNC';

/** The one value that disables the sync. */
export const HARNESS_WINDOW_SYNC_OPTOUT_VALUE = 'off';

/**
 * Provenance marker: the window value peaks-loop ITSELF last wrote, recorded
 * in the same `env` block as the window key.
 *
 * The window key is shared — the harness reads it, the user may hand-edit it,
 * and peaks-loop writes it. This marker records what peaks-loop wrote, so a
 * mismatch means the human has taken the key over and the late 1M rescue must
 * stand down. Applied to a human's pin that rescue would silently destroy an
 * explicit setting; applied to peaks-loop's own earlier output it is
 * self-correction. It travels in the same write as the value, so the two can
 * never disagree about which write they belong to.
 */
export const HARNESS_WINDOW_WRITTEN_KEY = 'PEAKS_HARNESS_WINDOW_WRITTEN';

/**
 * The harness's OWN accepted band for its auto-compact window (`autoCompactWindow`
 * / its `CLAUDE_CODE_AUTO_COMPACT_WINDOW` shadow: "in tokens from 100000 to
 * 1000000"). Outside it the value is not the window the harness compacts on —
 * below the minimum it is ignored, above it the harness caps it to the model's
 * own window — so peaks-loop would divide its ratio by a number the harness is
 * not using. A positive integer is therefore NOT sufficient; the band is part of
 * what the value means. Clamping was rejected: a clamped write would put a
 * DIFFERENT number in the file from the one the probe divided by.
 */
export const HARNESS_WINDOW_MIN_TOKENS = 100_000;
/** See `HARNESS_WINDOW_MIN_TOKENS`. */
export const HARNESS_WINDOW_MAX_TOKENS = 1_000_000;

/** True when `tokens` is a window the harness will actually compact on. */
export function isHarnessWindowInRange(tokens: number | null): boolean {
  return (
    tokens !== null && tokens >= HARNESS_WINDOW_MIN_TOKENS && tokens <= HARNESS_WINDOW_MAX_TOKENS
  );
}

/**
 * Parse a candidate window value. Positive finite integers only — a number,
 * or a numeric string (the env block is JSON, so the value on disk is always
 * a string there). The harness's own documentation is explicit that the
 * variable "accepts only the plain token count" and NOT a `850k` suffix, so
 * anything non-integral is refused here rather than written and silently
 * ignored downstream.
 */
export function parseHarnessWindowTokens(raw: unknown): number | null {
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  if (typeof raw === 'string' && raw.trim().length === 0) return null;
  const parsed = typeof raw === 'number' ? raw : Number(raw.trim());
  return Number.isFinite(parsed) && Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Read the settings file as a JSON object. Returns null when the file is
 * absent, unparseable, or not an object — the caller treats that as "cannot
 * manage" rather than throwing, because a corrupt local settings file must
 * never break a context probe.
 */
export function readSettingsObject(settingsPath: string): SettingsFileShape | null {
  if (!existsSync(settingsPath)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(settingsPath, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed;
  } catch (error: unknown) {
    void error; // Unreadable settings file: report as absent.
    return null;
  }
}

/** True when the file is absent (editable) or a parseable JSON object. */
export function isEditable(settingsPath: string): boolean {
  if (!existsSync(settingsPath)) return true;
  return readSettingsObject(settingsPath) !== null;
}

/**
 * True when `candidate` is the user's home directory itself.
 *
 * Delegates to the shared `isUserHomeProjectRoot` — this guard used to carry
 * its own copy of the predicate, and `resolveWritableProjectRoot` /
 * `assertWritableProjectRoot` now need the same answer on every write path. Two
 * definitions of "the user's home" is one too many: they are compared against
 * the same `homedir()` under the same case-folding rules or they disagree about
 * some path eventually. Tolerating a probe of a *subdirectory* of `$HOME` is
 * deliberate — `~/proj` is an ordinary project — so this is an exact match, not
 * `isInsidePath`.
 */
export function isUserHome(candidate: string): boolean {
  return isUserHomeProjectRoot(candidate);
}

export function envString(settings: SettingsFileShape | null, key: string): unknown {
  const env = settings?.env;
  if (typeof env !== 'object' || env === null || Array.isArray(env)) return undefined;
  return env[key];
}
