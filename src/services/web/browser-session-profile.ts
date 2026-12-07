import { existsSync } from 'node:fs';

import { assertUnder, userWebProfilesDir } from './web-artifact-paths.js';
import { loginStorageStatePath } from './web-login-profile.js';

/**
 * The storage state a named profile loads: `~/.peaks/web-profiles/<name>/storageState.json`.
 *
 * READ-ONLY by construction: this function only ever READS the path it returns,
 * and the module never writes one.
 *
 * `name` is already canonical (the caller ran `resolveProfileName`); the
 * resolver inside `loginStorageStatePath` is idempotent on a canonical name, so
 * the path literal stays in one place. The read is anchored with `assertUnder`
 * the same way the write site is, and `resolveProfileName`'s own `assertUnder`
 * has already rejected a name that climbs out of the profile root.
 *
 * A missing profile is a NAMED failure. The `existsSync`-guarded spread in
 * `contextFor` is what it must never become: that pattern silently yields an
 * unauthenticated context, which is the one answer a caller who asked for a
 * profile must not be given.
 */
export function existingProfileStatePath(name: string): string {
  const statePath = loginStorageStatePath(name);
  assertUnder(statePath, userWebProfilesDir());
  if (!existsSync(statePath)) {
    throw new Error(
      `WEB_PROFILE_NOT_FOUND: there is no login profile "${name}" at ${statePath} — create it ` +
        `with \`peaks web login --profile ${name}\``
    );
  }
  return statePath;
}
