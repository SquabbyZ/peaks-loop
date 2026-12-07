/** Bounded teardown for the headed browser opened by `runHeadedLogin`. */

import { getErrorMessage } from 'peaks-loop-shared/result';

import { TEARDOWN_TIMEOUT_MS } from './web-login-constants.js';
import type { PwBrowser } from './playwright-loader.js';

/**
 * Close the headed browser, but never wait on it forever.
 *
 * `browser.close()` is a promise the browser can fail to settle — a wedged
 * renderer, a process that was killed but not reaped — so it is raced against a
 * timer: `min(timeoutMs, TEARDOWN_TIMEOUT_MS)`. A test that shortens the login
 * bound shortens teardown with it; a production run gets the constant.
 *
 * Losing the race is REPORTED, never silent. The caller has to know a browser
 * process may still be on the machine, and the close is not retried.
 */
export async function closeBounded(
  browser: PwBrowser,
  timeoutMs: number,
  warnings: string[]
): Promise<void> {
  const boundMs = Math.min(timeoutMs, TEARDOWN_TIMEOUT_MS);
  let expired = false;
  const bound = sleep(boundMs).then(() => {
    expired = true;
  });
  try {
    // The call is INSIDE the try: a synchronous throw from `close()` must be
    // reported as a teardown warning, not escape and replace the outcome.
    await Promise.race([browser.close(), bound]);
  } catch (error) {
    warnings.push(`the headed browser did not close cleanly: ${getErrorMessage(error)}`);
    return;
  }
  if (expired) {
    warnings.push(
      `the headed browser did not report closed within ${String(boundMs)} ms; it may still be running`
    );
  }
}

/**
 * The interval timer is `unref`'d: whenever the disconnect wins the race the
 * timeout is orphaned, and an orphan that holds the event loop would keep the
 * `peaks web login` process alive past the command having finished. It still
 * fires normally while the process is alive, which is all the race needs.
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((settle) => {
    const timer = setTimeout(() => {
      settle();
    }, ms);
    timer.unref?.();
  });
}
