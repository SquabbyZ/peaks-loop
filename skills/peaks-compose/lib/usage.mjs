/**
 * Local lane-affinity: the read API over the append-only usage store.
 *
 * The store is `.peaks/_runtime/usage.jsonl`, written only by the presence
 * handoff. This module never writes it and never reads a file: the caller hands
 * it the text and its own `now`, so two runs over the same events answer the
 * same. That is why there is no clock read here — `Date.parse` turns the stored
 * timestamp into milliseconds and nothing else consults the wall clock.
 *
 * The ranking is a permutation of the lane ids the caller passes. It never
 * adds, removes or hides a lane, and it is used only to order lanes that are
 * already independent in a plan; an edge always wins.
 *
 * Dependency-free by design: no imports, no I/O, no network.
 */

/** The one schema version this module reads. A newer event is ignored. */
export const USAGE_SCHEMA_VERSION = 1;

/** The decay half-life: an event this many days old weighs half as much. */
export const USAGE_HALF_LIFE_DAYS = 14;

/** Events older than this many days are not read. */
export const USAGE_MAX_AGE_DAYS = 180;

/** An explicit named pick. */
export const EXPLICIT_WEIGHT = 1;

/** A lane in a confirmed plan. */
export const PLAN_WEIGHT = 0.5;

const KINDS = Object.freeze(['explicit', 'plan-confirmed']);
const SCHEMA_KEYS = Object.freeze(['v', 'at', 'lane', 'kind']);
const DAY_MS = 86400000;

/** Milliseconds for an ISO timestamp or epoch millis, or `NaN`. Pure. */
function toMillis(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value !== 'string') return NaN;
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? millis : NaN;
}

/**
 * Is `value` one valid event? Exactly the four keys, a known version, a known
 * kind and a parseable timestamp. A newer `v`, an extra key or a bad timestamp
 * is refused, which is what lets `parseUsageLines` skip it in isolation.
 */
export function isUsageEvent(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  if (Object.keys(value).length !== SCHEMA_KEYS.length) return false;
  if (!SCHEMA_KEYS.every((key) => Object.hasOwn(value, key))) return false;
  if (value.v !== USAGE_SCHEMA_VERSION) return false;
  if (typeof value.lane !== 'string' || value.lane.trim().length === 0) return false;
  if (!KINDS.includes(value.kind)) return false;
  return Number.isFinite(toMillis(value.at));
}

/**
 * Parse the store text into valid events.
 *
 * Every line stands alone, so a malformed or half-written trailing line is
 * skipped without losing an earlier one. The function never throws.
 */
export function parseUsageLines(text) {
  const events = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (isUsageEvent(parsed)) {
      events.push({ v: USAGE_SCHEMA_VERSION, at: parsed.at, lane: parsed.lane, kind: parsed.kind });
    }
  }
  return events;
}

/**
 * Rank `laneIds` by the decayed weight of their events.
 *
 * `score` descends, ties keep the input position, and every id comes back
 * exactly once even when the store ranks it last. An absent, empty or corrupt
 * store scores zero everywhere and reproduces the input order.
 */
export function rankLanes({ events, laneIds, now } = {}) {
  const nowMs = toMillis(now);
  const rows = [];
  const seen = new Set();
  for (const laneId of Array.isArray(laneIds) ? laneIds : []) {
    if (typeof laneId !== 'string' || seen.has(laneId)) continue;
    seen.add(laneId);
    rows.push({ laneId, index: rows.length, score: 0, explicitCount: 0, planCount: 0 });
  }
  const byId = new Map(rows.map((row) => [row.laneId, row]));
  for (const event of Array.isArray(events) ? events : []) {
    if (!isUsageEvent(event)) continue;
    const row = byId.get(event.lane);
    if (row === undefined) continue;
    const ageDays = Math.max(0, (nowMs - toMillis(event.at)) / DAY_MS);
    if (!Number.isFinite(ageDays) || ageDays > USAGE_MAX_AGE_DAYS) continue;
    const decay = 0.5 ** (ageDays / USAGE_HALF_LIFE_DAYS);
    row.score += (event.kind === 'explicit' ? EXPLICIT_WEIGHT : PLAN_WEIGHT) * decay;
    if (event.kind === 'explicit') row.explicitCount += 1;
    else row.planCount += 1;
  }
  return rows
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map(({ laneId, score, explicitCount, planCount }) => ({
      laneId,
      score,
      explicitCount,
      planCount
    }));
}
