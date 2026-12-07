import { getErrorMessage } from 'peaks-loop-shared/result';

import type { WebOpResponse } from './web-protocol.js';

/**
 * The failure codes that mean "try again later", not "this can never work".
 *
 * `acquireChromium` raises the first when the browser simply is not installed
 * yet and the second when another process holds the install lock — both are
 * facts about this minute, not about this machine (R5). Everything else
 * (`PLAYWRIGHT_NOT_RESOLVABLE`, a broken package) is permanent for the daemon's
 * lifetime and is latched.
 */
const TRANSIENT_ACQUIRE_FAILURE_RE =
  /^(WEB_INSTALL_REQUIRED|WEB_INSTALL_BUSY|WEB_INSTALL_TIMEOUT)\b/;

export function isTransientAcquireFailure(error: unknown): boolean {
  return TRANSIENT_ACQUIRE_FAILURE_RE.test(getErrorMessage(error));
}

/**
 * A bounded teardown step that ran out of budget must not abort the rest of the
 * teardown — the record removal and the exit are what stop a wedged daemon from
 * becoming invisible — but it must not be silent either, so it says so on the
 * daemon's stderr (= `daemon.log`).
 */
export function reportTeardownFailure(error: unknown): void {
  process.stderr.write(`peaks web daemon: teardown step failed: ${getErrorMessage(error)}\n`);
}

/** `{ok:true}` with the op payload as `data`. */
export function succeeded(data: unknown): WebOpResponse {
  return { ok: true, data, code: null, message: null, warnings: [], nextActions: [] };
}

/**
 * Map a thrown error onto the envelope. S1's modules signal their failure code
 * as a `CODE: detail` prefix, so the code survives the trip to the CLI instead
 * of collapsing every daemon failure into one opaque `WEB_OP_FAILED`.
 */
export function failureResponse(error: unknown): WebOpResponse {
  const message = getErrorMessage(error);
  const match = /^([A-Z][A-Z0-9_]{0,63}):\s*([\s\S]*)$/.exec(message);
  return {
    ok: false,
    data: null,
    code: match?.[1] ?? 'WEB_OP_FAILED',
    message: match?.[2] ?? message,
    warnings: [],
    nextActions: []
  };
}
