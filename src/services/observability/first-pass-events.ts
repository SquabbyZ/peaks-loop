/**
 * `src/services/observability/first-pass-events.ts`
 *
 * The event-shape readers the first-pass projection is built on: what a
 * `slice-transition` record says about its role, its target state, its
 * prerequisite result and its missing artifacts, plus the ordering rules that
 * make the projection deterministic. Split from the projection so each module
 * stays inside the file-size cap; behavior is unchanged.
 */

import type { ObservabilityEvent } from './observability-service.js';

export type LocatedEvent = {
  readonly event: ObservabilityEvent;
  readonly streamId: string;
  readonly seq: number;
};

export type KeyGroup = {
  readonly rid: string;
  readonly to: string;
  readonly events: LocatedEvent[];
};

export function detailString(event: ObservabilityEvent, field: string): string | null {
  const value = event.detail[field];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * A `slice-transition` event measures first pass when it carries a boolean
 * `detail.prereqOk` AND is not explicitly marked as an un-evaluated move.
 * A malformed marker (`prereqEvaluated` neither boolean nor absent) is not
 * measurable, so it lands in the unmeasured bucket rather than being read as
 * a pass.
 */
export function isMeasurable(event: ObservabilityEvent): boolean {
  const evaluated = event.detail['prereqEvaluated'];
  if (evaluated === false) return false;
  if (evaluated !== undefined && evaluated !== true) return false;
  return typeof event.detail['prereqOk'] === 'boolean';
}

export function passed(event: ObservabilityEvent): boolean {
  return event.detail['prereqOk'] === true;
}

export function artifactRole(event: ObservabilityEvent): string {
  return detailString(event, 'artifactRole') ?? 'unknown';
}

export function missingArtifacts(
  event: ObservabilityEvent
): Array<{ path: string; ownerSkill: string | null }> {
  const missing = event.detail['missing'];
  if (!Array.isArray(missing)) return [];
  const out: Array<{ path: string; ownerSkill: string | null }> = [];
  for (const item of missing) {
    if (typeof item !== 'object' || item === null) continue;
    const path = (item as { path?: unknown }).path;
    if (typeof path !== 'string' || path.length === 0) continue;
    const owner = (item as { ownerSkill?: unknown }).ownerSkill;
    out.push({ path, ownerSkill: typeof owner === 'string' ? owner : null });
  }
  return out;
}

/** The event's instant in milliseconds, or null when its timestamp is invalid. */
export function timestampMs(event: ObservabilityEvent): number | null {
  const ms = Date.parse(event.ts);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Order by the timestamp's numeric value, not its string spelling: an offset
 * timestamp (`+08:00`) can sort after a `Z` one that is actually later. Equal
 * instants keep their input order (the collected index is the tiebreaker), and
 * invalid timestamps go last so they never split a valid pair.
 */
export function sortLocated(events: readonly LocatedEvent[]): LocatedEvent[] {
  return [...events].sort((a, b) => {
    const aMs = timestampMs(a.event);
    const bMs = timestampMs(b.event);
    if (aMs !== null && bMs !== null && aMs !== bMs) return aMs - bMs;
    if (aMs === null && bMs !== null) return 1;
    if (aMs !== null && bMs === null) return -1;
    return a.seq - b.seq;
  });
}

/**
 * Compare two strings by UTF-16 code unit. Ordering that enters a content
 * hash must not depend on the host's locale, which `localeCompare` does.
 */
export function compareCodeUnits(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function firstMeasurable(group: KeyGroup): LocatedEvent | null {
  for (const located of group.events) {
    if (isMeasurable(located.event)) return located;
  }
  return null;
}

/**
 * True when the stream that carried the blocked check recorded a later event
 * for the same slice. When it did not, the session ended on the block and the
 * outcome is reported as `session-ended` instead of asserting a failure the
 * stream cannot confirm.
 *
 * "Later" is the numeric instant with the input index as the tiebreaker, so a
 * continuation in the same millisecond still counts.
 */
export function continuedAfterBlock(
  blocked: LocatedEvent,
  byStream: ReadonlyMap<string, readonly LocatedEvent[]>
): boolean {
  const rid = blocked.event.sliceRid;
  if (typeof rid !== 'string' || rid.length === 0) return false;
  const blockedMs = timestampMs(blocked.event);
  if (blockedMs === null) return false;
  const stream = byStream.get(blocked.streamId) ?? [];
  return stream.some((located) => {
    if (located.event.sliceRid !== rid) return false;
    const ms = timestampMs(located.event);
    if (ms === null) return false;
    return ms > blockedMs || (ms === blockedMs && located.seq > blocked.seq);
  });
}
