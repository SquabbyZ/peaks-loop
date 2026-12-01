/**
 * Memory-aware wave sizing for `peaks sub-agent dispatch --from-dag`.
 *
 * Pure: no I/O, no clock. The caller samples the machine (`node:os`) and
 * passes the numbers in; this module chunks the emitted level into waves and
 * turns a low-memory measurement into advice. It never reduces the cap itself
 * — the cap is the caller's, the warning is only advice.
 */

/** The machine picture a wave is sized against, in whole megabytes. */
export interface SystemSnapshot {
  readonly freeMemMb: number;
  readonly totalMemMb: number;
  readonly cpuCount: number;
}

/**
 * The free-memory floor below which a wave is an operator error, not a gate.
 *
 * 4096 MB: this slice's host was killed by memory pressure at ~6.8 GB free
 * with 16.9 GB total, and one RD/QA sub-agent plus its scoped test run
 * routinely holds 1-2 GB. A wave that leaves less than 4 GB free has no
 * headroom for a single leaf's test run plus the orchestrator, so the
 * dispatch should be split by hand rather than hoped to fit.
 */
export const FREE_MEMORY_FLOOR_MB = 4096;

/** A finite, non-negative measurement rounded to whole megabytes; else 0. */
function nonNegativeInteger(value: number): number {
  return Number.isFinite(value) && value >= 0 ? Math.round(value) : 0;
}

/**
 * Split `items` into consecutive waves of at most `maxConcurrent`.
 *
 * `undefined` / `< 1` keeps the pre-existing single-wave behaviour (all items
 * in one chunk), and an empty input yields no waves. A non-integer positive
 * cap is floored so "at most" stays true.
 */
export function chunkWaves<T>(
  items: readonly T[],
  maxConcurrent: number | undefined
): readonly (readonly T[])[] {
  if (items.length === 0) return [];
  if (maxConcurrent === undefined || !Number.isFinite(maxConcurrent) || maxConcurrent < 1) {
    return [items];
  }
  const size = Math.floor(maxConcurrent);
  const waves: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    waves.push(items.slice(start, start + size));
  }
  return waves;
}

/**
 * Normalise an `os` sample into a plain record. A non-finite or negative
 * measurement is zeroed (not omitted): the envelope always reports the same
 * three keys, and 0 reads as "not measured" rather than inventing a value.
 */
export function systemSnapshot(
  freeMemMb: number,
  totalMemMb: number,
  cpuCount: number
): SystemSnapshot {
  return {
    freeMemMb: nonNegativeInteger(freeMemMb),
    totalMemMb: nonNegativeInteger(totalMemMb),
    cpuCount: nonNegativeInteger(cpuCount)
  };
}

/**
 * Advice when free memory sits below `FREE_MEMORY_FLOOR_MB`; `null` otherwise.
 * A non-finite measurement is unknown, so it does not produce a warning.
 */
export function memoryWarning(freeMemMb: number): string | null {
  if (!Number.isFinite(freeMemMb) || freeMemMb >= FREE_MEMORY_FLOOR_MB) return null;
  return (
    `free memory is ${Math.round(freeMemMb)} MB, below the ${FREE_MEMORY_FLOOR_MB} MB ` +
    'wave floor; split the level with a lower `--max-concurrent` before fanning out.'
  );
}
