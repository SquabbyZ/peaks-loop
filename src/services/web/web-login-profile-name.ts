/**
 * The persistent-login profile NAME GUARD.
 *
 * A profile lives at `~/.peaks/web-profiles/<name>/`. `<name>` must match
 * `PROFILE_NAME_RE` after lower-case folding, must not be a dot segment, must
 * not BEGIN with a dot, must not end in a dot or a space, must not be a Windows
 * device name, and must resolve under the profile root. The charset test alone
 * is not the guard: `..` matches the regex, so the dot-segment rejection is
 * what catches it.
 */

import { join } from 'node:path';

import { assertUnder, userWebProfilesDir } from './web-artifact-paths.js';

/**
 * A profile name is ONE path component: lower-case letters, digits, dot,
 * underscore and hyphen, 1–64 of them. `..` matches this charset, which is
 * exactly why `resolveProfileName`'s dot-segment rejection is not redundant.
 */
export const PROFILE_NAME_RE = /^[a-z0-9._-]{1,64}$/;

/** `.` would collide with the profile ROOT; `..` would climb out of it. */
const DOT_SEGMENTS: ReadonlySet<string> = new Set(['.', '..']);

/**
 * Windows device names, reserved as a path component even with an extension
 * (`con.json` opens the device). A profile that lands on one writes nothing, so
 * a "successful" login would silently persist no session at all.
 */
const RESERVED_DEVICE_NAMES: ReadonlySet<string> = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  ...Array.from({ length: 9 }, (_unused, index) => `com${String(index + 1)}`),
  ...Array.from({ length: 9 }, (_unused, index) => `lpt${String(index + 1)}`)
]);

/**
 * How much of an unvalidated or caller-typed name a message may echo back. A
 * refusal is not a place to reproduce a 1 MB `--profile`, so both the guard here
 * and the CLI's gate refusal cap it with the SAME function.
 */
const MAX_ECHOED_NAME_CHARS = 64;

/** Bound a caller-supplied name before it is embedded in a message. */
export function cappedEcho(raw: string): string {
  return raw.length > MAX_ECHOED_NAME_CHARS ? `${raw.slice(0, MAX_ECHOED_NAME_CHARS)}…` : raw;
}

/**
 * Whether `raw` ends in a dot or a space.
 *
 * Windows strips both, so `work.` has no stable name of its own there — it is
 * the `work` directory. Unlike case, which folds into a name the caller plainly
 * meant, trimming would silently rewrite the name, so this is REJECTED rather
 * than folded.
 */
function hasTrailingDotOrSpace(raw: string): boolean {
  return raw !== raw.replace(/[. ]+$/, '');
}

/** `<homedir>/.peaks/web-profiles/<name>/`. The name must be resolved first. */
export function webProfileDir(name: string): string {
  return join(userWebProfilesDir(), name);
}

/**
 * Validate a caller-supplied `--profile` and return the CANONICAL name — the
 * input lower-cased, which is the one name the filesystem will actually store.
 * `--profile Work` resolves to `work`.
 *
 * The fold is deliberate and is never silent: the call site compares what it
 * typed with what came back and reports the difference. What has no sensible
 * canonical form is still refused — see `hasTrailingDotOrSpace`.
 *
 * Two refusals are DELIBERATE rather than incidental:
 *
 *   - a LEADING dot is refused, because it makes `folded.split('.')[0]` empty.
 *     `.con` is the Windows device under a name the stem test cannot see, and
 *     `..foo` is a dot segment that `PROFILE_NAME_RE` accepts.
 *   - the caller's input is echoed CAPPED, like the CLI's gate refusal, so a
 *     huge `--profile` cannot be reproduced whole in a message.
 *
 * Throws `WEB_PROFILE_NAME_INVALID`, and returns the NAME rather than a path so
 * a call site cannot mistake one for the other.
 */
export function resolveProfileName(raw: string): string {
  const folded = raw.toLowerCase();
  const deviceName = folded.split('.')[0] ?? '';
  if (
    !PROFILE_NAME_RE.test(folded) ||
    DOT_SEGMENTS.has(folded) ||
    deviceName === '' ||
    hasTrailingDotOrSpace(raw) ||
    RESERVED_DEVICE_NAMES.has(deviceName)
  ) {
    throw new Error(
      `WEB_PROFILE_NAME_INVALID: ${JSON.stringify(cappedEcho(raw))} must match ` +
        `${PROFILE_NAME_RE.source} after lower-casing and must not begin with a dot, be a dot ` +
        'segment, be a Windows device name, or end in a dot or a space'
    );
  }
  assertUnder(webProfileDir(folded), userWebProfilesDir());
  return folded;
}

/**
 * `<homedir>/.peaks/web-profiles/<name>/storageState.json` — the persisted
 * artifact, and the only thing `login` writes.
 */
export function loginStorageStatePath(name: string): string {
  return join(webProfileDir(resolveProfileName(name)), 'storageState.json');
}
