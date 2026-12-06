// tests/unit/services/compact-visibility/_compact-visibility-helpers.ts
//
// Shared fixtures for the compact-visibility unit tests. Split out of
// compact-visibility.test.ts (5.0.7); the fixture values are unchanged.

import type { CompactHistoryEvent } from '~/src/services/compact-history/compact-history-service';
import type { CompactLifecycleRecord } from '~/src/services/compact-statusline/compact-lifecycle-store';

export const SID = '2026-07-30-compact-vis';
export const LIFECYCLE_SID = '2026-08-01-compact-lifecycle';

export function makeEvent(overrides: Partial<CompactHistoryEvent> = {}): CompactHistoryEvent {
  return {
    schemaVersion: 1,
    ts: '2026-07-30T12:00:00.000Z',
    target: 'main',
    mode: 'standard',
    ide: 'claude-code',
    pathway: 'in-band',
    beforeRatio: 0.85,
    redLine: false,
    ok: true,
    checkpointPath: '/tmp/cp.json',
    dispatchMessage: 'auto-compact dispatched',
    ...overrides
  };
}

export function makeLifecycleRecord(
  overrides: Partial<CompactLifecycleRecord> = {}
): CompactLifecycleRecord {
  return {
    schemaVersion: 1,
    runId: 'run-1',
    stage: 'compacting',
    updatedAt: '2026-08-01T12:00:00.000Z',
    triggerRatio: 0.87,
    redLine: false,
    ...overrides
  };
}

export const NOW_MS = Date.parse('2026-08-01T12:00:00.000Z');

export const EXPECTED_CELLS = {
  queued: 0,
  preparing: 2,
  compacting: 4,
  verifying: 6,
  completed: 8
} as const;
