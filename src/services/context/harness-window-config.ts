/**
 * Harness auto-compact window ownership
 *
 * The two sides must agree on ONE number. The harness accepts a window override
 * (`IdeCompactProfile.autoCompactWindowEnvVar`, declared per adapter), so
 * peaks-loop writes the very number it computes its ratio against into the
 * harness's own machine-local settings file. Reader and writer reference one
 * artifact, not two resolutions that must "remember" to agree.
 *
 * Vendor neutrality: this module knows about a JSON file with an `env` block
 * and nothing else. The settings path and the env-var name are BOTH passed in
 * by the caller, from the IDE adapter's declarations: no IDE id, no `.claude`
 * literal, no registry import.
 *
 * Types live in `harness-window-types.ts`, the constants and pure helpers in
 * `harness-window-values.ts`; this module keeps the read / sync / reset
 * operations and re-exports the rest so every existing specifier resolves.
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// The link guard — the FILE and the DIRECTORY holding it — lives beside
// `assertSafeSettingsFile`, the module this slice already trusts for settings
// path safety. Imported for the write paths below and re-exported so every
// existing specifier still resolves.
import { isLinkedSettingsFile } from '../ide/shared/safe-path.js';
// The bounded vocabulary below (MED-2); one-way import, no cycle.
import { boundedRawNote } from './harness-percent-ownership.js';
import type {
  HarnessWindowLocation,
  HarnessWindowResetResult,
  HarnessWindowSyncResult
} from './harness-window-types.js';
import { readHarnessWindow } from './harness-window-read.js';
import {
  envString,
  HARNESS_WINDOW_SYNC_OPTOUT_KEY,
  HARNESS_WINDOW_SYNC_OPTOUT_VALUE,
  HARNESS_WINDOW_WRITTEN_KEY,
  isEditable,
  isHarnessWindowInRange,
  isUserHome,
  parseHarnessWindowTokens,
  readSettingsObject
} from './harness-window-values.js';

export { isLinkedSettingsFile };

/**
 * Write `tokens` as the harness's auto-compact window. Idempotent: a re-run
 * with the same value performs no write at all, so repeated calls (the sync
 * runs on every context probe) cannot churn the file or duplicate the entry.
 *
 * Everything else in the file is preserved verbatim — the caller's own `env`
 * entries, every `hooks` entry, and any unknown top-level key. This is the
 * same read-modify-write discipline `auto-compact-hook-install.ts` already
 * applies to this file; there are now two writers, and both must leave the
 * other's rows alone.
 */
type SyncHarnessWindowInput = {
  readonly location: HarnessWindowLocation;
  readonly tokens: number | null;
  readonly env?: NodeJS.ProcessEnv | undefined;
  /**
   * True for a PROBE-driven call: fill an empty slot, never replace a value the
   * file already configures. The observed window is an observation, so it must
   * not become the project's configuration. Omitted by explicit callers (init).
   */
  readonly onlyFillEmptySlot?: boolean;
};

type SyncGate =
  | { readonly action: 'skipped'; readonly reason: string; readonly tokens: number | null }
  | { readonly action: 'unchanged'; readonly tokens: number };

/**
 * Every refusal gate, evaluated in the original order. Returns null when the
 * write should proceed. The H1 guard never targets the user's home directory;
 * the E1 band check runs before idempotence/ownership; the link guard runs
 * before editability; idempotence compares the FILE, not the process env; the
 * B1 guard never overwrites a value peaks-loop did not write; and a
 * `onlyFillEmptySlot` probe may fill an empty slot but never replace a
 * configured one.
 */
function skippedGate(reason: string, current: ReturnType<typeof readHarnessWindow>): SyncGate {
  return { action: 'skipped', reason, tokens: current.tokens };
}

function evaluateEarlySyncGates(
  input: SyncHarnessWindowInput,
  current: ReturnType<typeof readHarnessWindow>
): SyncGate | null {
  if (current.optedOut) return skippedGate('opted-out', current);
  if (input.location.projectRoot !== undefined && isUserHome(input.location.projectRoot)) {
    return skippedGate('unsafe-project-root', current);
  }
  if (input.tokens === null) return skippedGate('no-window-resolved', current);
  const tokens = input.tokens;
  if (!isHarnessWindowInRange(tokens)) return skippedGate('out-of-harness-range', current);
  return null;
}

function evaluateSyncGates(
  input: SyncHarnessWindowInput,
  current: ReturnType<typeof readHarnessWindow>,
  fileRaw: unknown,
  fileTokens: number | null
): SyncGate | null {
  const early = evaluateEarlySyncGates(input, current);
  if (early !== null) return early;
  if (isLinkedSettingsFile(input.location.settingsPath)) {
    return skippedGate('symlinked-settings', current);
  }
  if (!isEditable(input.location.settingsPath)) {
    return skippedGate('unreadable-settings', current);
  }
  if (input.tokens === null) return skippedGate('no-window-resolved', current);
  if (fileTokens === input.tokens) {
    return { action: 'unchanged', tokens: input.tokens };
  }
  const peakOwned = fileRaw === undefined || current.peakWritten;
  if (!peakOwned) {
    return skippedGate('not-peaks-owned', current);
  }
  if (input.onlyFillEmptySlot === true && fileRaw !== undefined) {
    return skippedGate('file-configures-window', current);
  }
  return null;
}

/** Build the settings object carrying the window and its provenance marker. */
function buildSyncedSettings(
  settings: ReturnType<typeof readSettingsObject>,
  envVar: string,
  tokens: number
): ReturnType<typeof readSettingsObject> {
  const base = settings ?? {};
  const env =
    typeof base.env === 'object' && base.env !== null && !Array.isArray(base.env) ? base.env : {};
  return {
    ...base,
    // A JSON env block is string-valued. `String(tokens)` is the plain token
    // count the harness documents — never a `500k`-style suffix. The provenance
    // marker is written in the SAME object, so value and provenance can never
    // be split across two writes (see `HARNESS_WINDOW_WRITTEN_KEY`).
    env: {
      ...env,
      [envVar]: String(tokens),
      [HARNESS_WINDOW_WRITTEN_KEY]: String(tokens)
    }
  };
}

export function syncHarnessWindow(input: SyncHarnessWindowInput): HarnessWindowSyncResult {
  const settingsPath = input.location.settingsPath;
  const current = readHarnessWindow({ location: input.location, env: input.env });
  const fileSettings = readSettingsObject(settingsPath);
  const fileRaw = envString(fileSettings, input.location.envVar);
  const fileTokens = parseHarnessWindowTokens(fileRaw);
  // Every branch spreads this, so `requestedTokens` and the bounded note about
  // the file's previous value travel with the outcome. Bounded HERE (MED-2).
  const base = {
    settingsPath,
    key: input.location.envVar,
    previousTokens: fileTokens,
    ...(fileRaw === undefined ? {} : { previousRawNote: boundedRawNote(fileRaw) }),
    requestedTokens: input.tokens,
    peakWritten: current.peakWritten
  };

  const gate = evaluateSyncGates(input, current, fileRaw, fileTokens);
  if (gate?.action === 'skipped') {
    return { ...base, action: 'skipped', reason: gate.reason, tokens: gate.tokens };
  }
  if (gate?.action === 'unchanged') {
    return { ...base, action: 'unchanged', tokens: gate.tokens };
  }
  const { tokens } = input;
  if (tokens === null) {
    return { ...base, action: 'skipped', reason: 'no-window-resolved', tokens: current.tokens };
  }

  const settings = buildSyncedSettings(fileSettings, input.location.envVar, tokens);
  const dir = dirname(settingsPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  // 2-space JSON + trailing newline matches the other writer of this file
  // (`.claude/settings.local.json`), so a diff after a sync stays minimal.
  writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  // `peakWritten` describes the file AFTER this call, and this call is what
  // armed the marker — the pre-write read necessarily said `false`, because a
  // write only happens when the file did not already hold the wanted value
  // under a matching marker.
  return { ...base, action: 'written', tokens, peakWritten: true };
}

/**
 * Rollback: remove the window key and record the opt-out so the next sync
 * does not put it straight back. Both edits land in the same
 * read-modify-write, so there is no window in which the key is gone but the
 * opt-out is not yet on disk.
 *
 * Idempotent: a second call reports `action: 'absent'` and rewrites nothing
 * unless the opt-out row is missing.
 */
export function resetHarnessWindow(input: {
  readonly location: HarnessWindowLocation;
  readonly env?: NodeJS.ProcessEnv | undefined;
}): HarnessWindowResetResult {
  const settingsPath = input.location.settingsPath;
  const settings = readSettingsObject(settingsPath);
  const previousTokens = parseHarnessWindowTokens(envString(settings, input.location.envVar));
  const markerPresent = envString(settings, HARNESS_WINDOW_WRITTEN_KEY) !== undefined;

  // THE LINK GUARD, before the editability test: a symlinked file — or a linked
  // `.claude` directory above an ordinary one — parses fine, so `isEditable`
  // would pass and the reset below would follow the link.
  if (isLinkedSettingsFile(settingsPath)) {
    // `absent` rather than a throw: the caller renders the `wrote`-nothing case.
    return { settingsPath, action: 'absent', previousTokens };
  }
  if (settings === null || !isEditable(settingsPath)) {
    // Nothing to remove and nothing we can safely edit.
    return { settingsPath, action: 'absent', previousTokens };
  }
  // NOTHING OF PEAKS-LOOP'S TO REMOVE → WRITE NOTHING.
  //
  // The old form short-circuited only when the opt-out was ALREADY recorded
  // (`... && priorOptOut`), so `--reset` on a file peaks-loop had never touched
  // still wrote `PEAKS_HARNESS_WINDOW_SYNC: "off"` into it. When that file is
  // the user's PERSONAL `$HOME/.claude/settings.local.json` — a fresh terminal
  // plus `--project .`, i.e. the ordinary case — the rollback inserted a
  // peaks-loop row into a file with no peaks content at all: litter in the
  // user's own settings, written by the command they ran to REMOVE something.
  //
  // A no-op is the honest outcome. There is no window to remove and no
  // provenance marker to disarm, so there is nothing to make durable; the
  // caller reports `absent` and says that nothing was written. A key the user
  // deletes by hand but whose marker survives still falls through below, so the
  // stale marker is still cleaned up — that is why the test is `markerPresent`
  // and not `!priorOptOut`.
  if (previousTokens === null && !markerPresent) {
    return { settingsPath, action: 'absent', previousTokens };
  }

  const env =
    typeof settings.env === 'object' && settings.env !== null && !Array.isArray(settings.env)
      ? { ...settings.env }
      : {};
  delete env[input.location.envVar];
  // The provenance marker goes with the value it describes — a marker left
  // behind would claim ownership of whatever the user writes next.
  delete env[HARNESS_WINDOW_WRITTEN_KEY];
  env[HARNESS_WINDOW_SYNC_OPTOUT_KEY] = HARNESS_WINDOW_SYNC_OPTOUT_VALUE;

  const next = { ...settings, env };
  writeFileSync(settingsPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return { settingsPath, action: 'removed', previousTokens };
}

/**
 * The OPT-OUT verbs live in `harness-window-opt-out.ts` — split out when this
 * file's gated excess grew again. Re-exported so every import path stays put.
 */
export { disableHarnessWindowSync, reenableHarnessWindowSync } from './harness-window-opt-out.js';

/**
 * The WINDOW notices live in `harness-window-opt-out.ts` — the same file-size
 * cause as the verbs there. Re-exported so every import path stays put.
 */
export { describeHarnessWindowSync, harnessWindowSyncWarning } from './harness-window-opt-out.js';

export { readHarnessWindow } from './harness-window-read.js';

export type {
  HarnessWindowLocation,
  HarnessWindowReadResult,
  HarnessWindowResetResult,
  HarnessWindowSyncAction,
  HarnessWindowSyncResult,
  HarnessWindowValueSource,
  SettingsFileShape
} from './harness-window-types.js';

export {
  HARNESS_WINDOW_MAX_TOKENS,
  HARNESS_WINDOW_MIN_TOKENS,
  HARNESS_WINDOW_SYNC_OPTOUT_KEY,
  HARNESS_WINDOW_SYNC_OPTOUT_VALUE,
  HARNESS_WINDOW_WRITTEN_KEY,
  isHarnessWindowInRange,
  parseHarnessWindowTokens,
  readSettingsObject
} from './harness-window-values.js';
