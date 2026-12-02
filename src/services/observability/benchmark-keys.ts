/**
 * `src/services/observability/benchmark-keys.ts`
 *
 * Enumerates the measured `(sliceRid, detail.to)` keys a benchmark freezes.
 * The keying and measurability rules are the shared first-pass scan, so a key
 * is measured only when its first measurable check event exists and, if that
 * check blocked, the same stream recorded a later event for the slice. Keys
 * are ordered by the numeric instant of that first check, then by the order
 * the scan encountered them, so equal instants cannot reorder between hosts.
 *
 * THE BENCHMARK POPULATION. Only check-bearing keys enter the denominator: a
 * key with at least one event that carried a prerequisite result. A key whose
 * events are all state moves never entered the prerequisite metric, so it is
 * counted as `notApplicable` and excluded from the unmeasured share rather
 * than inflating it.
 */

import {
  artifactRole,
  continuedAfterBlock,
  firstMeasurable,
  passed,
  sortLocated,
  timestampMs,
  type KeyGroup
} from './first-pass-events.js';
import { buildKeyGroups, collectLocated, groupByStream } from './first-pass-key-scan.js';
import type { BenchmarkKey } from './benchmark-types.js';
import type { ObservabilityEvent } from './observability-service.js';
import type { FirstPassStream } from './first-pass-types.js';

export type BenchmarkKeyScan = {
  readonly measured: readonly BenchmarkKey[];
  readonly measuredEvents: number;
  readonly unmeasuredKeys: number;
  readonly unmeasuredEvents: number;
  readonly notApplicableKeys: number;
};

export type BenchmarkWindowScan = BenchmarkKeyScan & {
  /** Check-bearing keys only: measured plus unscorable. */
  readonly keyTotal: number;
  readonly unmeasuredShare: number;
};

type TimedKey = { readonly key: BenchmarkKey; readonly atMs: number; readonly index: number };

/**
 * An event is check-bearing when it carried a prerequisite result: an
 * evaluated check or the legacy boolean `prereqOk`. A malformed marker still
 * counts as an attempted check, so its key stays in the population as
 * unscorable instead of being dropped as a pure move.
 */
function isCheckBearing(event: ObservabilityEvent): boolean {
  if (typeof event.detail['prereqOk'] === 'boolean') return true;
  const evaluated = event.detail['prereqEvaluated'];
  return evaluated !== undefined && evaluated !== false;
}

function groupIsCheckBearing(group: KeyGroup): boolean {
  return group.events.some((item) => isCheckBearing(item.event));
}

export function scanBenchmarkKeys(streams: readonly FirstPassStream[]): BenchmarkKeyScan {
  const ordered = sortLocated(collectLocated(streams));
  const byStream = groupByStream(ordered);
  const built = buildKeyGroups(ordered);
  const measured: TimedKey[] = [];
  let unmeasuredKeys = 0;
  let notApplicableKeys = 0;
  for (const group of built.groups.values()) {
    if (!groupIsCheckBearing(group)) {
      notApplicableKeys += 1;
      continue;
    }
    const first = firstMeasurable(group);
    if (first === null) {
      unmeasuredKeys += 1;
      continue;
    }
    if (!passed(first.event) && !continuedAfterBlock(first, byStream)) {
      unmeasuredKeys += 1;
      continue;
    }
    const atMs = timestampMs(first.event);
    if (atMs === null) {
      unmeasuredKeys += 1;
      continue;
    }
    measured.push({
      atMs,
      index: measured.length,
      key: {
        rid: group.rid,
        state: group.to,
        role: artifactRole(first.event),
        firstPass: passed(first.event),
        at: new Date(atMs).toISOString()
      }
    });
  }
  measured.sort((a, b) => a.atMs - b.atMs || a.index - b.index);
  return {
    measured: measured.map((item) => item.key),
    measuredEvents: built.measurableEvents,
    unmeasuredKeys,
    unmeasuredEvents: built.ridMissing + built.unkeyable + built.invalidTimestamp,
    notApplicableKeys
  };
}

/**
 * The same scan plus the key-level unmeasured share the refusal rule reads.
 * The denominator holds check-bearing keys only, so a move-only key can never
 * pull the share below or above its real value.
 */
export function scanBenchmarkWindow(streams: readonly FirstPassStream[]): BenchmarkWindowScan {
  const scan = scanBenchmarkKeys(streams);
  const keyTotal = scan.measured.length + scan.unmeasuredKeys;
  return {
    ...scan,
    keyTotal,
    unmeasuredShare: keyTotal === 0 ? 0 : scan.unmeasuredKeys / keyTotal
  };
}
