/**
 * Human-readable age rendering for the status line, backed by a bounded cache
 * (parity with the short-sid memoization in `skill-statusline-sid-suffix.ts`).
 * en-US strings only; i18n is deferred.
 */

const SECOND_MS = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTE_MS = SECONDS_PER_MINUTE * SECOND_MS;
const HOUR_MS = SECONDS_PER_MINUTE * MINUTE_MS;
const DAY_HOURS = 24;
const DAY_MS = DAY_HOURS * HOUR_MS;
const JUST_NOW_MINUTES = 5;
const JUST_NOW_MS = JUST_NOW_MINUTES * MINUTE_MS;

const HUMAN_AGE_CACHE = new Map<number, string>();
const HUMAN_AGE_CACHE_LIMIT = 16;

export function formatHumanAge(ageMs: number | null): string {
  if (ageMs === null) return 'unknown';
  const cached = HUMAN_AGE_CACHE.get(ageMs);
  if (cached !== undefined) return cached;
  let result: string;
  if (ageMs < JUST_NOW_MS) {
    result = 'just now';
  } else {
    const minutes = Math.round(ageMs / MINUTE_MS);
    if (minutes < SECONDS_PER_MINUTE) {
      result = `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
    } else {
      const hours = Math.round(ageMs / HOUR_MS);
      if (hours < DAY_HOURS) {
        result = `${hours} hour${hours === 1 ? '' : 's'} ago`;
      } else {
        const days = Math.round(ageMs / DAY_MS);
        result = `${days} day${days === 1 ? '' : 's'} ago`;
      }
    }
  }
  if (HUMAN_AGE_CACHE.size >= HUMAN_AGE_CACHE_LIMIT) HUMAN_AGE_CACHE.clear();
  HUMAN_AGE_CACHE.set(ageMs, result);
  return result;
}
