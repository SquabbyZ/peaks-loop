/**
 * Core Web Vitals need observers registered BEFORE the page loads
 * (orchestrator decision C4), so this is installed as a context init script
 * rather than run after navigation. The observers come from the official
 * `web-vitals` bundle, injected ahead of the collector that stores the three
 * contract metrics on `globalThis.__peaksWebVitals`.
 */
import { readWebVitalsIifeSource } from './web-vitals-package.js';

const COLLECTOR_SCRIPT = `(() => {
  if (globalThis.__peaksWebVitals) return;
  const vitals = (globalThis.__peaksWebVitals = { lcp: null, cls: 0, inp: null });
  try {
    if (typeof webVitals !== 'object' || webVitals === null) return;
    webVitals.onLCP((metric) => { vitals.lcp = metric.value; }, { reportAllChanges: true });
    webVitals.onCLS((metric) => { vitals.cls = metric.value; }, { reportAllChanges: true });
    webVitals.onINP((metric) => { vitals.inp = metric.value; }, { reportAllChanges: true });
  } catch {
    // Observer types unsupported by this engine: metrics stays unavailable.
  }
})();`;

export const VITALS_INIT_SCRIPT = `${readWebVitalsIifeSource()}\n${COLLECTOR_SCRIPT}`;

/** The only vitals keys `metrics` reports (orchestrator decision C4's contract). */
const VITALS_KEYS = ['lcp', 'cls', 'inp'] as const;

/**
 * The page's vitals, read as DATA we bounded ourselves. `addInitScript`
 * installs the object, but a page may replace it afterwards, so nothing is
 * copied through: only C4's three keys, and only finite numbers. A payload
 * without a single numeric metric is not an observation window at all.
 */
export function readVitals(raw: unknown): Record<string, number | null> | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null;
  }
  const source = raw as Record<string, unknown>;
  const values: Record<string, number | null> = {};
  let observed = false;
  for (const key of VITALS_KEYS) {
    const value = source[key];
    const numeric = typeof value === 'number' && Number.isFinite(value);
    values[key] = numeric ? value : null;
    observed = observed || numeric;
  }
  return observed ? values : null;
}
