/**
 * Harness auto-compact window — reader.
 *
 * Reads the window in force and the window configured in the settings file. Split
 * out of `harness-window-config.ts` so that module stays under the raw-line cap;
 * the split is a verbatim move and the config module re-exports the function.
 */

import { boundedRawNote } from './harness-percent-ownership.js';
import type { HarnessWindowLocation, HarnessWindowReadResult } from './harness-window-types.js';
import {
  envString,
  HARNESS_WINDOW_SYNC_OPTOUT_KEY,
  HARNESS_WINDOW_SYNC_OPTOUT_VALUE,
  HARNESS_WINDOW_WRITTEN_KEY,
  parseHarnessWindowTokens,
  readSettingsObject
} from './harness-window-values.js';

/**
 * Read the window the harness is currently using for auto-compact.
 *
 * Order: the process env FIRST (that is the value the RUNNING session
 * captured at start-up, so it is what the harness is actually compacting
 * against right now), then the settings file (what the next session will
 * read). When the two disagree, the FILE is the configured value; a probe
 * reports the disagreement rather than replacing it, and the process env
 * cannot be changed from inside a running session.
 */
export function readHarnessWindow(input: {
  readonly location: HarnessWindowLocation;
  readonly env?: NodeJS.ProcessEnv | undefined;
}): HarnessWindowReadResult {
  const settings = readSettingsObject(input.location.settingsPath);
  const optedOut =
    envString(settings, HARNESS_WINDOW_SYNC_OPTOUT_KEY) === HARNESS_WINDOW_SYNC_OPTOUT_VALUE;

  // Provenance is a property of the KEY — "is peaks-loop the current writer of
  // this key?" — so it is decided by the FILE's value against the marker,
  // never by whichever copy happens to be in force.
  //
  // That distinction is load-bearing. A running session freezes the process
  // env at start-up, so after peaks-loop refreshes the file the env still
  // carries the PREVIOUS value. Comparing the marker against the in-force copy
  // would then report "a human set this" for peaks-loop's own superseded
  // number, switch the late 1M rescue off, and re-pin the ratio at 1.0 on the
  // very next probe — the self-lock, restored through the back door. Against
  // the file value the answer is stable: still ours, so still correctable.
  const marker = parseHarnessWindowTokens(envString(settings, HARNESS_WINDOW_WRITTEN_KEY));
  const fileRaw = envString(settings, input.location.envVar);
  const fileTokens = parseHarnessWindowTokens(fileRaw);
  const peakWritten = fileTokens !== null && marker === fileTokens;
  // Bounded at the source (MED-2): no result here can carry the plaintext, and
  // the note's presence is what says the file's slot was not empty.
  const fileRawNote = fileRaw === undefined ? undefined : boundedRawNote(fileRaw);

  const fromEnv = input.env?.[input.location.envVar];
  if (fromEnv !== undefined)
    return {
      tokens: parseHarnessWindowTokens(fromEnv),
      source: 'process-env',
      optedOut,
      peakWritten,
      fileTokens,
      ...(fileRawNote === undefined ? {} : { fileRawNote }),
      rawNote: boundedRawNote(fromEnv)
    };
  if (fileRaw !== undefined)
    return {
      tokens: fileTokens,
      source: 'settings-file',
      optedOut,
      peakWritten,
      fileTokens,
      fileRawNote: boundedRawNote(fileRaw),
      rawNote: boundedRawNote(fileRaw)
    };
  return { tokens: null, source: null, optedOut, peakWritten: false, fileTokens: null };
}
