// tests/unit/observability/benchmark-fixture.ts
//
// Shared fixture for the longitudinal benchmark suite: deterministic
// slice-transition streams where every measured key is `(bench-key-<n>,
// 'qa-handoff')`. A blocked key carries a later move event for the same key,
// so the first-pass rule measures it instead of reporting session-ended. Not a
// test file, so the unit config does not collect it.

import type { ObservabilityEvent } from '~/src/services/observability/observability-service.js';
import type { FirstPassStream } from '~/src/services/observability/first-pass-projection.js';
import { check, move, streamOf } from './first-pass-fixture.js';

export const BENCHMARK_START_MS = Date.UTC(2026, 10, 1, 0, 0, 0);
export const BENCHMARK_STEP_MS = 60_000;

export type KeyEventsOptions = {
  readonly count: number;
  /** Indices that record a blocked check; every other index passes. */
  readonly failing?: readonly number[];
  readonly role?: string;
  readonly sessionId?: string;
  readonly startMs?: number;
  readonly stepMs?: number;
  readonly toState?: string;
  readonly ridPrefix?: string;
};

/** A stream of measured keys with a deterministic first measurable instant. */
export function keyEvents(options: KeyEventsOptions): ObservabilityEvent[] {
  const events: ObservabilityEvent[] = [];
  const failing = new Set(options.failing ?? []);
  const startMs = options.startMs ?? BENCHMARK_START_MS;
  const stepMs = options.stepMs ?? BENCHMARK_STEP_MS;
  const toState = options.toState ?? 'qa-handoff';
  const ridPrefix = options.ridPrefix ?? 'bench-key';
  for (let index = 0; index < options.count; index += 1) {
    const rid = `${ridPrefix}-${String(index)}`;
    const atMs = startMs + index * stepMs;
    const ts = new Date(atMs).toISOString();
    const ok = !failing.has(index);
    events.push(
      check(rid, toState, ok, {
        ...(options.role !== undefined ? { role: options.role } : {}),
        ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
        ts
      })
    );
    if (!ok) {
      events.push(
        move(rid, toState, new Date(atMs + 1).toISOString(), {
          ...(options.role !== undefined ? { role: options.role } : {}),
          ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {})
        })
      );
    }
  }
  return events;
}

export function benchmarkStream(options: KeyEventsOptions): FirstPassStream {
  return streamOf(keyEvents(options));
}

/** Move-only keys: each forms a key with no measurable event. */
export function unmeasuredKeys(count: number, startMs = BENCHMARK_START_MS): ObservabilityEvent[] {
  const events: ObservabilityEvent[] = [];
  for (let index = 0; index < count; index += 1) {
    events.push(
      move(
        `move-only-${String(index)}`,
        'implemented',
        new Date(startMs + index * BENCHMARK_STEP_MS).toISOString()
      )
    );
  }
  return events;
}

/**
 * Check-bearing keys that cannot be scored: each event carries a boolean
 * result under a malformed `prereqEvaluated` marker, so the key stays in the
 * population as unmeasured rather than being read as a pass.
 */
export function malformedCheckKeys(
  count: number,
  startMs = BENCHMARK_START_MS
): ObservabilityEvent[] {
  const events: ObservabilityEvent[] = [];
  for (let index = 0; index < count; index += 1) {
    events.push({
      schemaVersion: 1,
      ts: new Date(startMs + index * BENCHMARK_STEP_MS).toISOString(),
      sessionId: '2026-12-02-session-first-pass',
      category: 'slice-transition',
      sliceRid: `malformed-${String(index)}`,
      detail: {
        artifactRole: 'rd',
        to: 'qa-handoff',
        prereqEvaluated: 'invalid',
        prereqOk: true
      }
    });
  }
  return events;
}
