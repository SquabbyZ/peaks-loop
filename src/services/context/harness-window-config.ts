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
export function syncHarnessWindow(input: {
  readonly location: HarnessWindowLocation;
  readonly tokens: number | null;
  readonly env?: NodeJS.ProcessEnv | undefined;
  /**
   * True for a PROBE-driven call: fill an empty slot, never replace a value the
   * file already configures. The observed window is an observation, so it must
   * not become the project's configuration. Omitted by explicit callers (init).
   */
  readonly onlyFillEmptySlot?: boolean;
}): HarnessWindowSyncResult {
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

  if (current.optedOut) {
    return { ...base, action: 'skipped', reason: 'opted-out', tokens: current.tokens };
  }
  // The H1 guard: never target the user's own home directory. See
  // `HarnessWindowLocation.projectRoot` for the trigger (`--project .` from a
  // fresh terminal, whose cwd is `$HOME`). Refused here rather than by
  // narrowing the shared project-root resolver: `findProjectRoot` deliberately
  // stops below `$HOME` and `resolveCanonicalProjectRoot` is called from every
  // command in the CLI, so a change there would move behaviour for all of them
  // to close one writer's hazard. The check is exact-home only — `~/my-project`
  // is a perfectly good project and is still written.
  if (input.location.projectRoot !== undefined && isUserHome(input.location.projectRoot)) {
    return { ...base, action: 'skipped', reason: 'unsafe-project-root', tokens: current.tokens };
  }
  if (input.tokens === null) {
    return { ...base, action: 'skipped', reason: 'no-window-resolved', tokens: current.tokens };
  }
  // THE E1 BAND CHECK — before the idempotence and ownership gates, so an
  // out-of-band request is refused whatever the file happens to hold. Writing it
  // would be worse than useless: the harness ignores or caps it, so the file
  // would carry a number that LOOKS managed while the ratio divides by a number
  // the harness is not using. See `HARNESS_WINDOW_MIN_TOKENS`.
  if (!isHarnessWindowInRange(input.tokens)) {
    return { ...base, action: 'skipped', reason: 'out-of-harness-range', tokens: current.tokens };
  }
  // THE LINK GUARD, before the editability test: a symlinked file — or a linked
  // `.claude` directory above an ordinary one — parses fine, so `isEditable`
  // would pass and the write below would follow the link.
  if (isLinkedSettingsFile(settingsPath)) {
    return { ...base, action: 'skipped', reason: 'symlinked-settings', tokens: current.tokens };
  }
  if (!isEditable(settingsPath)) {
    return { ...base, action: 'skipped', reason: 'unreadable-settings', tokens: current.tokens };
  }
  // Idempotence is a property of the FILE, not of the process env. A running
  // session keeps the value it captured at start-up, so comparing against the
  // read (env first) would report "changed" on every probe of that session and
  // rewrite a byte-identical file each time.
  if (fileTokens === input.tokens) {
    return { ...base, action: 'unchanged', tokens: input.tokens };
  }
  // THE B1 GUARD. peaks-loop may update a value it wrote itself, and it may
  // FILL an empty slot — but it must never overwrite a value it did not write.
  //
  // Round 2 decided this gate by comparing the file against the resolved
  // window, and the resolved window is read env-first. So provenance gated the
  // 1M *bump* but never the *write*: a human hand-edited the key from the
  // 200000 peaks-loop wrote to 150000, a stale process env still said 200000,
  // and the next probe reverted the human's edit and re-armed the marker — the
  // marker then authorising the very rescue that raised the human's key to
  // 1000000. No human was even needed: another session's stale env downgraded a
  // 1M file the same way. Comparing the file against its own marker is the only
  // question that has an answer stable across a frozen env.
  const peakOwned = fileRaw === undefined || current.peakWritten;
  if (!peakOwned) {
    return { ...base, action: 'skipped', reason: 'not-peaks-owned', tokens: current.tokens };
  }
  // THE FILE WINS OVER A PROBE. `onlyFillEmptySlot` marks the calls a context
  // probe makes: they may FILL an absent key (the write below) but never
  // replace a value the file already configures — the file is the project's
  // configuration and the probe is an observation. Placed AFTER the B1 guard
  // so a human pin still reports `not-peaks-owned`; this reason is only for a
  // peaks-owned value the probe would otherwise have replaced.
  if (input.onlyFillEmptySlot === true && fileRaw !== undefined) {
    return { ...base, action: 'skipped', reason: 'file-configures-window', tokens: current.tokens };
  }

  const settings = fileSettings ?? {};
  const env =
    typeof settings.env === 'object' && settings.env !== null && !Array.isArray(settings.env)
      ? settings.env
      : {};
  const next = {
    ...settings,
    // A JSON env block is string-valued. `String(tokens)` is the plain token
    // count the harness documents — never a `500k`-style suffix. The provenance
    // marker is written in the SAME object, so value and provenance can never
    // be split across two writes (see `HARNESS_WINDOW_WRITTEN_KEY`).
    env: {
      ...env,
      [input.location.envVar]: String(input.tokens),
      [HARNESS_WINDOW_WRITTEN_KEY]: String(input.tokens)
    }
  };
  const dir = dirname(settingsPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  // 2-space JSON + trailing newline matches the other writer of this file
  // (`.claude/settings.local.json`), so a diff after a sync stays minimal.
  writeFileSync(settingsPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  // `peakWritten` describes the file AFTER this call, and this call is what
  // armed the marker — the pre-write read necessarily said `false`, because a
  // write only happens when the file did not already hold the wanted value
  // under a matching marker.
  return { ...base, action: 'written', tokens: input.tokens, peakWritten: true };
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
