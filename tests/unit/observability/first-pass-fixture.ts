// tests/unit/observability/first-pass-fixture.ts
//
// Shared fixture for the role first-pass suite: the three event shapes the
// slice-transition category really carries (a prerequisite CHECK, a state
// MOVE, a legacy record with no marker) and the seeded stream/root helpers
// both test files use. Not a test file, so the unit config does not collect it.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ObservabilityEvent } from '~/src/services/observability/observability-service.js';
import type {
  FirstPassBaselineRole,
  FirstPassStream
} from '~/src/services/observability/first-pass-projection.js';

export const SESSION_ID = '2026-12-02-session-first-pass';

const roots: string[] = [];

export function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-first-pass-'));
  roots.push(root);
  return root;
}

export function cleanupRoots(): void {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
}

type CheckOptions = {
  role?: string;
  sessionId?: string;
  ts?: string;
  missing?: Array<{ path: string; ownerSkill?: string | null }>;
};

/** A prerequisite CHECK event: the only shape that can measure first pass. */
export function check(
  rid: string,
  to: string,
  ok: boolean,
  options: CheckOptions = {}
): ObservabilityEvent {
  return {
    schemaVersion: 1,
    ts: options.ts ?? '2026-12-02T00:00:00.000Z',
    sessionId: options.sessionId ?? SESSION_ID,
    category: 'slice-transition',
    sliceRid: rid,
    detail: {
      artifactRole: options.role ?? 'rd',
      to,
      prereqEvaluated: true,
      prereqOk: ok,
      missingCount: options.missing?.length ?? 0,
      missing: (options.missing ?? []).map((item) => ({
        path: item.path,
        ownerSkill: item.ownerSkill ?? null
      }))
    }
  };
}

type EventOptions = {
  role?: string;
  sessionId?: string;
};

/** A state MOVE event: explicitly not evaluated, no `prereqOk`. */
export function move(
  rid: string,
  to: string,
  ts = '2026-12-02T00:00:00.000Z',
  options: EventOptions = {}
): ObservabilityEvent {
  return {
    schemaVersion: 1,
    ts,
    sessionId: options.sessionId ?? SESSION_ID,
    category: 'slice-transition',
    sliceRid: rid,
    detail: {
      from: 'draft',
      to,
      artifactRole: options.role ?? 'rd',
      prereqEvaluated: false
    }
  };
}

type LegacyOptions = {
  role?: string;
  ts?: string;
};

/** A legacy check event: boolean `prereqOk`, no `prereqEvaluated` marker. */
export function legacy(
  rid: string,
  to: string,
  ok: boolean,
  options: LegacyOptions = {}
): ObservabilityEvent {
  return {
    schemaVersion: 1,
    ts: options.ts ?? '2026-12-02T00:00:00.000Z',
    sessionId: SESSION_ID,
    category: 'slice-transition',
    sliceRid: rid,
    detail: { artifactRole: options.role ?? 'rd', to, prereqOk: ok, missingCount: 0, missing: [] }
  };
}

export function streamOf(events: readonly ObservabilityEvent[], id = SESSION_ID): FirstPassStream {
  return { streamId: id, events };
}

/** Write a session's metrics stream under a real temp project root. */
export function seedStream(
  root: string,
  events: readonly ObservabilityEvent[],
  sessionId = SESSION_ID
): string {
  const dir = join(root, '.peaks', '_runtime', sessionId, 'metrics');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'slices.jsonl');
  writeFileSync(path, `${events.map((event) => JSON.stringify(event)).join('\n')}\n`, 'utf8');
  return path;
}

/**
 * Replay the 2026-12-02 recorded window as a frozen fixture.
 *
 * The original streams predate the `prereqEvaluated` marker, so every
 * measurable event here is legacy-shaped, and the 179 move-only keys are the
 * ones the design record counted as unmeasured. The per-role table this
 * fixture must reproduce is qa 131/128, rd 88/62, prd 17/17.
 */
export function frozenHistoricStream(): FirstPassStream {
  const events: ObservabilityEvent[] = [];
  let index = 0;
  const pushPass = (rid: string, role: string): void => {
    events.push(legacy(rid, 'qa-handoff', true, { role, ts: stamp(index) }));
    index += 1;
  };
  const pushBlocked = (rid: string, role: string): void => {
    events.push(check(rid, 'qa-handoff', false, { role, ts: stamp(index) }));
    // A later event for the same key and stream: the session did not end on
    // the block, so the key stays measured rather than session-ended.
    events.push(legacy(rid, 'qa-handoff', true, { role, ts: stamp(index, 1) }));
    index += 1;
  };
  for (let i = 0; i < 131; i += 1) {
    const rid = `historic-qa-${String(i)}`;
    if (i < 3) pushBlocked(rid, 'qa');
    else pushPass(rid, 'qa');
  }
  for (let i = 0; i < 88; i += 1) {
    const rid = `historic-rd-${String(i)}`;
    if (i < 26) pushBlocked(rid, 'rd');
    else pushPass(rid, 'rd');
  }
  for (let i = 0; i < 17; i += 1) {
    pushPass(`historic-prd-${String(i)}`, 'prd');
  }
  for (let i = 0; i < 179; i += 1) {
    events.push(move(`historic-move-${String(i)}`, 'implemented', stamp(index)));
    index += 1;
  }
  return streamOf(events);
}

function stamp(index: number, offset = 0): string {
  return new Date(Date.UTC(2026, 11, 1, 0, 0, 0, index * 1000 + offset)).toISOString();
}

/** Baseline role rows for the verdict tests. */
export function baselineOf(roles: readonly FirstPassBaselineRole[]): {
  roles: readonly FirstPassBaselineRole[];
} {
  return { roles };
}
