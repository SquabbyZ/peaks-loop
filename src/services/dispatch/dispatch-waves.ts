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

/**
 * Held back for the OS and the orchestrator before any agent is planned.
 *
 * 2048 MB: the orchestrator plus the IDE host routinely hold ~1 GB, and a
 * machine driven to within 2 GB of zero swap-thrashes the whole wave, so the
 * last 2 GB is not counted as available for leaves.
 */
export const RESERVE_MB = 2048;

/**
 * Planning unit for one leaf sub-agent and its scoped test run.
 *
 * 1024 MB: one RD/QA agent plus its scoped test run routinely holds 1-2 GB
 * on this project's host. 1 GB is the optimistic per-agent unit, so a short
 * machine is told to run fewer agents rather than more.
 */
export const PER_AGENT_MB = 1024;

/**
 * Ceiling on parallel agents whatever the memory and core count.
 *
 * 8: past eight leaves the wall time is dominated by the slowest leaf and by
 * shared model quota, so extra concurrency buys little and costs memory.
 */
export const HARD_CAP = 8;

/**
 * Free-memory floor below which a wave is tight whatever the machine size.
 *
 * 6144 MB: this project's host was killed by memory pressure at ~6.8 GB free
 * with 16.9 GB total, and one leaf plus its scoped test run holds 1-2 GB, so
 * below 6 GB free there is no room for a wave to finish.
 */
export const TIGHT_FREE_MB = 6144;

/**
 * Free/total ratio below which a machine reads as memory-pressure tight even
 * when the absolute free figure looks sufficient.
 *
 * 20%: a 64 GB host with 8 GB free has 56 GB in use by work the dispatch does
 * not own, so the same 8 GB is far less safe there than on a 16 GB host with
 * 8 GB free. This is the arm that makes the free figure alone insufficient.
 */
export const TIGHT_FREE_RATIO_PCT = 20;

/** How much room a host has for a wave: the operator's decision signal. */
export type MemoryPressure = 'ok' | 'tight' | 'critical';

/** The total-and-free assessment a wave size is suggested from. */
export interface MemoryAssessment {
  readonly freeMemMb: number;
  readonly totalMemMb: number;
  readonly cpuCount: number;
  /** Free memory as a percentage of total; 0 when the total is unmeasured. */
  readonly freeRatioPct: number;
  /** Free memory left after `RESERVE_MB`, never negative. */
  readonly headroomMb: number;
  /** The wave size the host can hold, clamped to 1..min(cpuCount, HARD_CAP). */
  readonly suggestedMaxConcurrent: number;
  readonly pressure: MemoryPressure;
}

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
 * Classify the host from TOTAL and FREE memory. The ratio arm is why both
 * numbers are needed: a fixed free figure means a different thing on a 16 GB
 * machine than on a 64 GB one. `critical` wins over `tight` — a host below the
 * reserve has no wave room whatever its ratio.
 */
function pressureFor(freeMemMb: number, totalMemMb: number, freeRatioPct: number): MemoryPressure {
  if (freeMemMb < RESERVE_MB) return 'critical';
  if (freeMemMb < TIGHT_FREE_MB) return 'tight';
  // An unmeasured total has no meaningful ratio; only the absolute floor speaks.
  if (totalMemMb > 0 && freeRatioPct < TIGHT_FREE_RATIO_PCT) return 'tight';
  return 'ok';
}

/**
 * Assess a host and suggest the wave size it can hold. Pure arithmetic over
 * the caller's sample; advice only, never a cap the caller cannot raise.
 *
 * Coercion: non-finite or negative measurements are zeroed by
 * `systemSnapshot`, so no field can be `NaN`. An unmeasured CPU count (0) is
 * read as one core so the suggestion stays at least one.
 */
export function assessMemory(input: SystemSnapshot): MemoryAssessment {
  const snapshot = systemSnapshot(input.freeMemMb, input.totalMemMb, input.cpuCount);
  const headroomMb = Math.max(0, snapshot.freeMemMb - RESERVE_MB);
  const parallelCap = Math.max(1, Math.min(snapshot.cpuCount, HARD_CAP));
  const freeRatioPct =
    snapshot.totalMemMb > 0 ? (snapshot.freeMemMb / snapshot.totalMemMb) * 100 : 0;
  return {
    ...snapshot,
    freeRatioPct,
    headroomMb,
    suggestedMaxConcurrent: Math.min(
      parallelCap,
      Math.max(1, Math.floor(headroomMb / PER_AGENT_MB))
    ),
    pressure: pressureFor(snapshot.freeMemMb, snapshot.totalMemMb, freeRatioPct)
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
