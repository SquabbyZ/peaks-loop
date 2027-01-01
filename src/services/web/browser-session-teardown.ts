import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { getErrorMessage } from 'peaks-loop-shared/result';

import { assertUnder, webContextStatePath, webProfilesDir } from './web-artifact-paths.js';
import type {
  CloseAllResult,
  DispatchSession,
  StateWriteFailure
} from './browser-session-types.js';

/**
 * Total budget for one teardown, and the budget for any single step inside it.
 *
 * `stopDaemon` waits `STOP_EXIT_TIMEOUT_MS = 10 s` for the daemon to leave and
 * then falls back to `SIGTERM`, which on Windows is `TerminateProcess`: it kills
 * the daemon mid-teardown and orphans its chromium. An unbounded `closeAll` /
 * `browser.close` therefore converts a SLOW teardown into a LEAKED browser — so
 * every step is bounded, and the whole thing finishes inside the waiter.
 *
 * Retuned after the S3 acceptance run recorded
 * `teardown step failed: WEB_TEARDOWN_TIMEOUT: browser.close did not finish
 * within 1500 ms` on a loaded machine. Measured here: an idle `browser.close()`
 * on the headless shell takes **102 ms**, so the old step budget left only ~15×
 * on a quiet box and ran out when the machine was busy. The step budget is now
 * 2 000 ms.
 *
 * The loop budget stays ABOVE the step budget — that ordering is a separate
 * guarantee, tested by its own case: after ONE wedged step is abandoned, the
 * loop must still reach the remaining contexts. So the constant that moved to
 * pay for the larger step is the waiter, not the loop:
 *
 *     loop 3 000 + 4 x step 2 000 = 11 000 ms  <  STOP_EXIT_TIMEOUT_MS = 15 000 ms
 *
 * (worst case: the loop's last iteration starts just under its deadline and
 * runs two steps, then `browser.close`, then `stopListening`). The waiter polls,
 * so a normal teardown returns as soon as the process exits and pays nothing for
 * the larger ceiling; what it buys is that a slow-but-bounded teardown is no
 * longer SIGTERM'd mid-way, which is what orphans a chromium (AC6). The failure
 * stays visible either way: `reportTeardownFailure` writes every overrun to
 * `daemon.log`, which is how this one was found.
 */
const TEARDOWN_BUDGET_MS = 3_000;
const TEARDOWN_STEP_TIMEOUT_MS = 2_000;

/**
 * Resolve with `work`, or reject once the step has taken longer than the step
 * budget. The late settlement of `work` is consumed here, so a step that
 * finishes after its deadline cannot become an unhandled rejection.
 */
export function boundedTeardownStep<T>(work: Promise<T>, label: string): Promise<T> {
  return new Promise<T>((settle, reject) => {
    const timer = setTimeout(() => {
      reject(
        new Error(
          `WEB_TEARDOWN_TIMEOUT: ${label} did not finish within ${String(TEARDOWN_STEP_TIMEOUT_MS)} ms`
        )
      );
    }, TEARDOWN_STEP_TIMEOUT_MS);
    work.then(
      (value) => {
        clearTimeout(timer);
        settle(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        // The step's own rejection reason is forwarded unchanged.
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        reject(error);
      }
    );
  });
}

/**
 * Persist each dispatch's storage state, then close every context exactly
 * once. A state file that cannot be written must not block shutdown — but it
 * must be reported: a silent skip here kills S4's persistence with no signal
 * anywhere (R1).
 */
export async function closeSessions(
  sessions: Map<string, DispatchSession>,
  projectRoot: string,
  sessionId: string
): Promise<CloseAllResult> {
  let closedContexts = 0;
  const stateWriteFailures: StateWriteFailure[] = [];
  const deadline = Date.now() + TEARDOWN_BUDGET_MS;
  for (const [dispatchId, session] of sessions) {
    if (Date.now() >= deadline) {
      // Out of budget: `browser.close()` below is what reaps the remaining
      // contexts, and it must still get its turn before the caller's
      // SIGTERM. `closedContexts` keeps counting only what really closed.
      break;
    }
    const statePath = webContextStatePath(projectRoot, sessionId, dispatchId);
    try {
      assertUnder(statePath, webProfilesDir(projectRoot, sessionId));
      mkdirSync(dirname(statePath), { recursive: true });
      await boundedTeardownStep(
        session.context.storageState({ path: statePath }),
        `storageState for dispatch ${dispatchId}`
      );
    } catch (error) {
      stateWriteFailures.push({ dispatchId, reason: getErrorMessage(error) });
    }
    try {
      await boundedTeardownStep(
        session.context.close(),
        `context close for dispatch ${dispatchId}`
      );
      closedContexts += 1;
    } catch (error: unknown) {
      // Already closed, or wedged past its budget: teardown must still reach
      // the remaining dispatches and the final `browser.close()`.
      void error;
    }
  }
  sessions.clear();
  return { closedContexts, stateWriteFailures };
}
