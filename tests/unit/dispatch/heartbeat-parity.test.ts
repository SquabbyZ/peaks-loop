// tests/unit/dispatch/heartbeat-parity.test.ts
//
// Pins the heartbeat / dispatch status vocabulary: the CLI status list, the
// record status union and the outcome union keep their existing members and
// no new enum value was introduced by the bounded-subtask borders.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { HEARTBEAT_STATUSES } from '../../../src/cli/commands/sub-agent-shared.js';
import {
  isDispatchStatus,
  isOutcome
} from '../../../src/services/dispatch/dispatch-record-upgrade.js';
import type {
  DispatchOutcome,
  DispatchRecordStatus,
  HeartbeatStatus
} from '../../../src/services/dispatch/dispatch-record-types.js';

declareDimensions(
  'tests/unit/dispatch/heartbeat-parity.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the status sets are structured data, not text surfaces' },
    { dim: 'a11y', reason: 'no user-visible text or exit code' }
  ]
);

const EXPECTED_STATUSES = [
  'queued',
  'running',
  'finalizing',
  'done',
  'failed',
  'stale',
  'cancelled',
  'no-execution',
  'never-started',
  'unreadable'
];

const HEARTBEAT_MEMBERS: Record<HeartbeatStatus, true> = {
  queued: true,
  running: true,
  finalizing: true,
  done: true,
  failed: true,
  stale: true,
  cancelled: true,
  'no-execution': true,
  'never-started': true,
  unreadable: true
};

const STATUS_MEMBERS: Record<DispatchRecordStatus, true> = {
  queued: true,
  running: true,
  finalizing: true,
  done: true,
  failed: true,
  stale: true,
  cancelled: true,
  'no-execution': true,
  'never-started': true,
  unreadable: true
};

const OUTCOME_MEMBERS: Record<DispatchOutcome, true> = {
  success: true,
  failed: true,
  timeout: true,
  cancelled: true,
  'no-execution': true
};

describe('Scenario: behavior — status vocabulary parity', () => {
  it('when the CLI heartbeat list is compared with the unions, should match exactly', () => {
    // given: the exported heartbeat status list and the compile-time union maps
    // when:  the members are compared as sets
    // then:  all three surfaces carry the same existing status set
    expect([...HEARTBEAT_STATUSES]).toEqual(EXPECTED_STATUSES);
    expect(Object.keys(HEARTBEAT_MEMBERS).sort()).toEqual([...HEARTBEAT_STATUSES].sort());
    expect(Object.keys(STATUS_MEMBERS).sort()).toEqual([...HEARTBEAT_STATUSES].sort());
    expect(Object.keys(OUTCOME_MEMBERS).sort()).toEqual([
      'cancelled',
      'failed',
      'no-execution',
      'success',
      'timeout'
    ]);
  });

  it('when each status and outcome is passed to its guard, should be accepted', () => {
    // given: the existing status and outcome members
    // when:  each member is checked by the upgrade guards
    // then:  every member is accepted and an unknown value is rejected
    for (const status of EXPECTED_STATUSES) {
      expect(isDispatchStatus(status)).toBe(true);
      expect(isDispatchStatus(`${status}-bogus`)).toBe(false);
    }
    for (const outcome of Object.keys(OUTCOME_MEMBERS)) {
      expect(isOutcome(outcome)).toBe(true);
      expect(isOutcome(`${outcome}-bogus`)).toBe(false);
    }
  });
});
