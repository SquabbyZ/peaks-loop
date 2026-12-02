/**
 * `src/services/observability/first-pass-key-scan.ts`
 *
 * The key-scan primitives the first-pass projection and the longitudinal
 * benchmark share: collect the `slice-transition` events of every stream,
 * order them, group them by `(sliceRid, detail.to)`, and count the events that
 * cannot form a key. One scan keeps the benchmark's keying rule from drifting
 * away from the projection's.
 */

import {
  detailString,
  isMeasurable,
  timestampMs,
  type KeyGroup,
  type LocatedEvent
} from './first-pass-events.js';
import type { FirstPassStream } from './first-pass-types.js';

export type KeyScan = {
  readonly groups: Map<string, KeyGroup>;
  readonly ridMissing: number;
  readonly unkeyable: number;
  readonly invalidTimestamp: number;
  readonly measurableEvents: number;
};

export function collectLocated(streams: readonly FirstPassStream[]): LocatedEvent[] {
  const located: LocatedEvent[] = [];
  for (const stream of streams) {
    for (const event of stream.events) {
      if (event.category !== 'slice-transition') continue;
      located.push({ event, streamId: stream.streamId, seq: located.length });
    }
  }
  return located;
}

export function groupByStream(ordered: readonly LocatedEvent[]): Map<string, LocatedEvent[]> {
  const byStream = new Map<string, LocatedEvent[]>();
  for (const item of ordered) {
    const stream = byStream.get(item.streamId) ?? [];
    stream.push(item);
    byStream.set(item.streamId, stream);
  }
  return byStream;
}

/** Group the ordered events into `(sliceRid, detail.to)` keys. */
export function buildKeyGroups(ordered: readonly LocatedEvent[]): KeyScan {
  const groups = new Map<string, KeyGroup>();
  let ridMissing = 0;
  let unkeyable = 0;
  let invalidTimestamp = 0;
  let measurableEvents = 0;
  for (const item of ordered) {
    if (timestampMs(item.event) === null) {
      invalidTimestamp += 1;
      continue;
    }
    const rid = typeof item.event.sliceRid === 'string' ? item.event.sliceRid : '';
    if (rid.length === 0) {
      ridMissing += 1;
      continue;
    }
    const to = detailString(item.event, 'to');
    if (to === null) {
      unkeyable += 1;
      continue;
    }
    if (isMeasurable(item.event)) measurableEvents += 1;
    const key = `${rid}\u0000${to}`;
    const group = groups.get(key) ?? { rid, to, events: [] };
    group.events.push(item);
    groups.set(key, group);
  }
  return { groups, ridMissing, unkeyable, invalidTimestamp, measurableEvents };
}
