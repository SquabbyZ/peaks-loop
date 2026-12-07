// tests/unit/services/skills/_skill-statusline-renderer-helpers.ts
//
// Shared fixtures for the skill-statusline-renderer unit tests, split out of
// skill-statusline-renderer.test.ts (5.0.8). The fixture values are unchanged;
// every helper is moved verbatim.

import { vi } from 'vitest';
import type { CompactStatuslineState } from '~/src/services/compact-statusline/compact-statusline-service';
import type {
  StatusLineModel,
  StatusLinePresence
} from '~/src/services/skills/skill-statusline-service';

export const ROOT = '/repo/peaks-loop';

export function presenceOf(
  skill: string,
  extras: Partial<StatusLinePresence> = {}
): StatusLinePresence {
  return { skill, ...extras };
}

// Fixture note for the three slice-added fields (sessionId / activeLeaf /
// twentyFourHourState) — derived from the producer `buildStatusLineModel`
// in src/services/skills/skill-statusline-service.ts, NOT guessed:
//
//   - sessionId: `null` in EVERY fixture here. That is the producer's own
//     second null branch ("null when no `.peaks/_runtime/<sid>/` session is
//     on disk"). `ROOT` is the synthetic `/repo/peaks-loop`, which has no
//     session directory, so `getSessionIdCanonical` resolves nothing and the
//     producer sets `null`. For the `projectRoot === null` fixtures the value
//     is additionally pinned by the type's own contract ("the value is `null`
//     whenever `projectRoot === null`"). These fixtures deliberately model the
//     no-session branch because the `[shortSid]` suffix path is covered against
//     the real producer in skill-statusline-sid-only-marker.test.ts (AC1-AC4),
//     not against a hand-built model.
//   - activeLeaf: `null` — the producer only resolves a leaf on the final
//     `state === 'active'` path, and returns `null` on throw; the leaf-rendering
//     path is exercised by its own dedicated fixtures.
//   - twentyFourHourState: `null` — the producer sets it non-null ONLY when
//     `state === 'active'`; `stale` / `idle` / `invalid-presence` always carry
//     `null` (PRD §Non-goals.6).

export function activeModel(
  presence: StatusLinePresence | null,
  projectRoot: string | null = ROOT
): StatusLineModel {
  return {
    state: presence ? 'active' : 'idle',
    projectRoot,
    presence,
    ageMs: null,
    compact: { kind: 'none', filledCells: 0 },
    activeLeaf: null,
    sessionId: null,
    twentyFourHourState: null
  };
}

export function staleModel(presence: StatusLinePresence, ageMs: number): StatusLineModel {
  return {
    state: 'stale',
    projectRoot: ROOT,
    presence,
    ageMs,
    compact: { kind: 'none', filledCells: 0 },
    activeLeaf: null,
    sessionId: null,
    twentyFourHourState: null
  };
}

export function invalidModel(): StatusLineModel {
  return {
    state: 'invalid-presence',
    projectRoot: ROOT,
    presence: null,
    ageMs: null,
    compact: { kind: 'none', filledCells: 0 },
    activeLeaf: null,
    sessionId: null,
    twentyFourHourState: null
  };
}

export function idleModel(projectRoot: string | null = ROOT): StatusLineModel {
  return {
    state: 'idle',
    projectRoot,
    presence: null,
    ageMs: null,
    compact: { kind: 'none', filledCells: 0 },
    activeLeaf: null,
    sessionId: null,
    twentyFourHourState: null
  };
}

export function compactActiveModel(compact: CompactStatuslineState): StatusLineModel {
  return {
    state: 'active',
    projectRoot: ROOT,
    presence: presenceOf('peaks-code'),
    ageMs: null,
    compact,
    activeLeaf: null,
    sessionId: null,
    twentyFourHourState: null
  };
}

// Pin the wall clock so the breathing glyph is deterministic per test.
export function withPinnedClock<T>(nowMs: number, fn: () => T): T {
  vi.spyOn(Date, 'now').mockReturnValue(nowMs);
  try {
    return fn();
  } finally {
    vi.restoreAllMocks();
  }
}

// Strip ANSI escapes for compact expectations — compact glyphs carry
// color escapes, but the relevant contract is the visible text.
export function stripped(out: string): string {
  return out.replace(/\x1b\[[0-9;]*m/g, '');
}
