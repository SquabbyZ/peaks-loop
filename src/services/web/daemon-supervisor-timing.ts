/** Timeouts and poll intervals shared by cold start, stop and readiness waits. */

export const READY_TIMEOUT_MS = 20_000;
export const READY_POLL_MS = 250;

/**
 * How long the daemon gets to answer the stop op / leave the process table.
 *
 * `STOP_EXIT_TIMEOUT_MS` must outlast the daemon's own bounded teardown, or the
 * fallback `SIGTERM` (= `TerminateProcess` on Windows) lands mid-teardown and
 * orphans the browser it was closing (AC6). That teardown is
 * `TEARDOWN_BUDGET_MS + 4 x TEARDOWN_STEP_TIMEOUT_MS = 11 000 ms` after the S3
 * repair raised the per-step budget; 15 s is that with margin. The wait POLLS,
 * so a normal stop returns as soon as the process is gone and pays nothing.
 */
export const STOP_REQUEST_TIMEOUT_MS = 5_000;
export const STOP_EXIT_TIMEOUT_MS = 15_000;
export const STOP_POLL_MS = 100;

export function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => {
    setTimeout(resolveDelay, ms);
  });
}
