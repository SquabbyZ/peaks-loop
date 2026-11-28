/**
 * The readiness gate between navigation and measurement. Three bounded stages
 * run in order — the navigation's network-idle, the optional marker wait, and a
 * mutation-free window — and the gate reports what it observed instead of
 * pretending every page renders synchronously. The report is recorded on a
 * capture and never hashed: two reads of one document must fingerprint the
 * same however long the page took to settle.
 */

/** The identity attribute the optional marker wait watches for. */
export const LAYOUT_MARKER_SELECTOR = '[data-peaks-object]';

/** Bound on the navigation's network-idle wait; a timeout continues the capture. */
export const LAYOUT_NETWORK_IDLE_MS = 5_000;

/** How long the DOM must stay mutation-free before the page counts as settled. */
export const LAYOUT_QUIET_MS = 300;

/** Bound on the settling wait, so a page that never stops mutating still measures. */
export const LAYOUT_SETTLE_TIMEOUT_MS = 5_000;

/** Bound on the optional marker wait; reaching it is recorded, never thrown. */
export const LAYOUT_MARKER_TIMEOUT_MS = 15_000;

/** Poll interval of both waits, short enough to measure soon after a change. */
const POLL_MS = 50;

/** Settle before measuring: webfonts, then one frame; exported for the capture test. */
export const LAYOUT_READY_SCRIPT =
  '(async () => { await document.fonts.ready; await new Promise((done) => ' +
  'requestAnimationFrame(() => done(true))); return true; })()';

/** What the readiness gate waited for; absent on captures that predate it. */
export type LayoutReadiness = {
  /** Milliseconds spent between navigation finishing and the first measurement. */
  settledMs: number;
  /** `[data-peaks-object]` elements in the DOM when the gate finished. */
  markersFound: number;
  /** True only when a requested marker wait reached its bound with no marker. */
  timedOut: boolean;
};

/** The page surface the gate needs; a test injects it without a browser. */
export type ReadinessPage = {
  waitForLoadState?(state: string, options?: { timeout: number }): Promise<unknown>;
  evaluate<T>(expression: string): Promise<T>;
};

/**
 * The settling wait as one injected script: optionally wait for the first
 * marker (bounded), then wait for a mutation-free window (bounded), then report
 * both. The page's own clock and MutationObserver do the timing, so no host
 * duration enters the measurement.
 */
export function layoutSettleScript(waitForMarkers: boolean): string {
  const selector = JSON.stringify(LAYOUT_MARKER_SELECTOR);
  const poll = String(POLL_MS);
  const markerStage = waitForMarkers
    ? `  const markerDeadline = startedAt + ${String(LAYOUT_MARKER_TIMEOUT_MS)};
  while (Date.now() < markerDeadline) {
    if (document.querySelector(${selector}) !== null) break;
    await new Promise((done) => setTimeout(done, ${poll}));
  }
  markersFound = document.querySelectorAll(${selector}).length;
  timedOut = markersFound === 0;
`
    : '';
  return `(async () => {
  const startedAt = Date.now();
  let markersFound = 0;
  let timedOut = false;
${markerStage}  let lastMutation = Date.now();
  const observer = new MutationObserver(() => { lastMutation = Date.now(); });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    characterData: true
  });
  const settleDeadline = Date.now() + ${String(LAYOUT_SETTLE_TIMEOUT_MS)};
  while (Date.now() - lastMutation < ${String(LAYOUT_QUIET_MS)} && Date.now() < settleDeadline) {
    await new Promise((done) => setTimeout(done, ${poll}));
  }
  observer.disconnect();
  return { settledMs: Date.now() - startedAt, markersFound, timedOut };
})()`;
}

/** Trust the page's reported numbers only when they are numbers. */
function readinessOf(reported: unknown, waitForMarkers: boolean): LayoutReadiness {
  const value = (typeof reported === 'object' && reported !== null ? reported : {}) as {
    settledMs?: unknown;
    markersFound?: unknown;
    timedOut?: unknown;
  };
  return {
    settledMs: typeof value.settledMs === 'number' ? value.settledMs : 0,
    markersFound: typeof value.markersFound === 'number' ? value.markersFound : 0,
    timedOut: waitForMarkers && value.timedOut === true
  };
}

/** Run the bounded readiness stages and return what the page reported. */
export async function settlePage(
  page: ReadinessPage,
  waitForMarkers: boolean
): Promise<LayoutReadiness> {
  await page.waitForLoadState?.('networkidle', { timeout: LAYOUT_NETWORK_IDLE_MS }).then(
    () => undefined,
    () => undefined
  );
  await page.evaluate<boolean>(LAYOUT_READY_SCRIPT);
  return readinessOf(
    await page.evaluate<unknown>(layoutSettleScript(waitForMarkers)),
    waitForMarkers
  );
}
