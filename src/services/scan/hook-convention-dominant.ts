// src/services/scan/hook-convention-dominant.ts
//
// A tie has no dominant. Saying so beats picking one arbitrarily, so the
// selector returns `null` when nothing is STRICTLY most frequent.

/** Most frequent value, or null when nothing is strictly most frequent. */
export function strictDominantOf<T>(values: T[]): T | null {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: T | null = null;
  let bestCount = 0;
  let tied = false;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
      tied = false;
    } else if (count === bestCount) {
      tied = true;
    }
  }
  return tied ? null : best;
}
