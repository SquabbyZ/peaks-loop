/**
 * Timing and filesystem constants shared by the headed web login and its
 * capture / teardown helpers. Each bound is named so a reader can see what the
 * number limits without tracing the call site.
 */

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const LOGIN_TIMEOUT_MINUTES = 10;

/** How long one headed login may stay open, covering launch through teardown. */
export const LOGIN_TIMEOUT_MS = LOGIN_TIMEOUT_MINUTES * SECONDS_PER_MINUTE * MS_PER_SECOND;

/** How often the live session is read into memory while the window is open. */
export const LOGIN_SNAPSHOT_MS = 1_000;

/** How long teardown may take before it is reported instead of waited on. */
export const TEARDOWN_TIMEOUT_MS = 5_000;

/** Owner-only mode for the profile directory, which holds live session cookies. */
export const PROFILE_DIR_MODE = 0o700;

/** The code an `ok` outcome carries when the capture could not be read back. */
export const STATE_UNREADABLE_CODE = 'WEB_LOGIN_STATE_UNREADABLE';
