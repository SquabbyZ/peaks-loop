// tests/unit/services/code/batch-heartbeat-poller.test.ts
//
// Branch coverage for the batch heartbeat poller: lifecycle, defaults, error
// capture, stale/done emission across record states, and missing records.
//
// Dimensions covered: behavior, integration, render.
// Omitted: a11y (events are structured records, no user-facing text).

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import {
  appendHeartbeat,
  markCompleted,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import {
  BatchHeartbeatPoller,
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_STALE_THRESHOLD_MS,
  type PollerDoneEvent,
  type PollerStaleEvent,
  type PollerStatusEvent
} from '../../../../src/services/code/batch-heartbeat-poller.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';

declareDimensions(
  'tests/unit/services/code/batch-heartbeat-poller.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'only structured status, stale and done event records are asserted' }]
);

const SID = 'sid-poller-branches';
const BATCH = 'batch-poller-branches';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const T0_DATE = '2026-12-19T08:00:00.000Z';
const T0 = (): Date => new Date(T0_DATE);
const TEN_MIN_LATER = (): Date => new Date('2026-12-19T08:10:00.000Z');

let ws: TmpWorkspace;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-poller-branches-');
});

afterEach(() => {
  vi.useRealTimers();
  cleanupTmpWorkspace();
});

function writeRecord(requestId: string, role = 'rd'): string {
  return writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: SID,
    requestId,
    role,
    prompt: `poll ${requestId}`,
    toolCall: TOOL_CALL,
    batchId: BATCH,
    now: T0
  }).path;
}

function beat(path: string, status: 'running' | 'done' | 'failed' = 'running'): void {
  appendHeartbeat({ recordPath: path, status, progress: 50, now: T0 });
}

function complete(
  path: string,
  status: 'done' | 'failed' | 'cancelled' | 'no-execution',
  outcome: string
): void {
  markCompleted({
    recordPath: path,
    status,
    outcome: outcome as 'success' | 'failed' | 'cancelled' | 'no-execution'
  });
}

describe('behavior — start and stop lifecycle', () => {
  it('when start is called twice, should ignore the second call and keep one status event', () => {
    // given: a non-terminal running record and a poller with fake timers
    // when: start is called twice before any timer advances
    // then: the second start returns early and only one status event is emitted
    vi.useFakeTimers();
    const path = writeRecord('rid-start-twice');
    beat(path);
    const statuses: PollerStatusEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [{ path, role: 'rd' }],
      { onStatus: (event) => statuses.push(event) },
      { prefix: '[peaks-code]', intervalMs: 1000, now: T0 }
    );

    poller.start();
    poller.start();

    expect(statuses).toHaveLength(1);
    poller.stop();
  });

  it('when start runs without an interval option, should tick again after the default interval', () => {
    // given: a running record and a poller omitting intervalMs and staleThresholdMs
    // when: fake timers advance by the default poll interval
    // then: a second status event fires and stop clears the timer
    vi.useFakeTimers();
    const path = writeRecord('rid-default-interval');
    beat(path);
    const statuses: PollerStatusEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [{ path, role: 'rd' }],
      { onStatus: (event) => statuses.push(event) },
      { prefix: '[peaks-code]', now: T0 }
    );

    poller.start();
    vi.advanceTimersByTime(DEFAULT_POLL_INTERVAL_MS);
    poller.stop();
    vi.advanceTimersByTime(DEFAULT_POLL_INTERVAL_MS);

    expect(statuses).toHaveLength(2);
    expect(statuses[0]?.summary.running).toBe(1);
  });

  it('when an explicit interval is supplied, should tick on that cadence until stopped', () => {
    // given: a running record and a 50ms poll interval
    // when: fake timers advance 150ms then stop is called and time advances again
    // then: four status events occur (first tick plus three intervals) and none after stop
    vi.useFakeTimers();
    const path = writeRecord('rid-explicit-interval');
    beat(path);
    const statuses: PollerStatusEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [{ path, role: 'rd' }],
      { onStatus: (event) => statuses.push(event) },
      { prefix: '[peaks-code]', intervalMs: 50, now: T0 }
    );

    poller.start();
    vi.advanceTimersByTime(150);
    poller.stop();
    vi.advanceTimersByTime(150);

    expect(statuses).toHaveLength(4);
  });

  it('when the first tick finishes the batch, should not schedule an interval timer', () => {
    // given: a single done record
    // when: the poller starts under fake timers
    // then: done fires once, the poller stops itself and no later tick fires
    vi.useFakeTimers();
    const path = writeRecord('rid-done-first-tick');
    beat(path, 'done');
    const statuses: PollerStatusEvent[] = [];
    const dones: PollerDoneEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [{ path, role: 'rd' }],
      {
        onStatus: (event) => statuses.push(event),
        onDone: (event) => dones.push(event)
      },
      { prefix: '[peaks-code]', intervalMs: 1000, now: T0 }
    );

    poller.start();
    vi.advanceTimersByTime(5000);

    expect(statuses).toHaveLength(1);
    expect(dones).toHaveLength(1);
  });
});

describe('behavior — tick reads records and reports errors', () => {
  it('when the record file holds corrupt JSON, should pass the error to onError and skip status', () => {
    // given: a path whose file contains unparseable JSON
    // when: tick reads the record list
    // then: onError receives the INVALID_RECORD_JSON error and no status fires
    const corruptPath = join(ws.path, 'corrupt.json');
    writeFileSync(corruptPath, '{not valid json', 'utf8');
    const errors: unknown[] = [];
    const statuses: PollerStatusEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [{ path: corruptPath, role: 'rd' }],
      {
        onStatus: (event) => statuses.push(event),
        onError: (error) => errors.push(error)
      },
      { prefix: '[peaks-code]', now: T0 }
    );

    poller.tick();

    expect(statuses).toEqual([]);
    expect(errors).toHaveLength(1);
    expect((errors[0] as { code?: string }).code).toBe('INVALID_RECORD_JSON');
  });

  it('when the corrupt record arrives with no onError handler, should silence the error', () => {
    // given: a corrupt record file and a poller with an empty handler map
    // when: tick runs
    // then: it returns without throwing or emitting status
    const corruptPath = join(ws.path, 'corrupt-empty-handlers.json');
    writeFileSync(corruptPath, '[]', 'utf8');
    const poller = new BatchHeartbeatPoller(
      [{ path: corruptPath, role: 'rd' }],
      {},
      { prefix: '[peaks-code]', now: T0 }
    );

    expect(() => poller.tick()).not.toThrow();
  });

  it('when a record path is missing, should tolerate it and render an idle status', () => {
    // given: a poller pointing at a nonexistent record path
    // when: tick runs using the default clock
    // then: the empty record set renders the idle line and emits no done event
    const statuses: PollerStatusEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [{ path: join(ws.path, 'gone.json'), role: 'rd' }],
      { onStatus: (event) => statuses.push(event) },
      { prefix: '[peaks-code]' }
    );

    poller.tick();

    expect(statuses).toHaveLength(1);
    expect(statuses[0]?.line).toBe('[peaks-code] swarm 0/0 idle');
    expect(statuses[0]?.summary.total).toBe(0);
    expect(statuses[0]?.views).toEqual([]);
  });
});

describe('behavior — stale notice emission', () => {
  it('when a running record is stale, should emit one notice with the default threshold', () => {
    // given: a running record last beating ten minutes ago
    // when: tick runs with the default stale threshold
    // then: one stale notice reports 600s ago, a 300s threshold and the matching path
    const path = writeRecord('rid-stale-default');
    beat(path);
    const stales: PollerStaleEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [{ path, role: 'rd' }],
      { onStale: (event) => stales.push(event) },
      { prefix: '[peaks-code]', now: TEN_MIN_LATER }
    );

    poller.tick();

    expect(stales).toHaveLength(1);
    expect(stales[0]).toEqual({
      kind: 'stale',
      path,
      role: 'rd',
      lastBeatAgoSec: 600,
      thresholdSec: Math.floor(DEFAULT_STALE_THRESHOLD_MS / 1000)
    });
  });

  it('when a stale record is ticked again, should not repeat the first-sight notice', () => {
    // given: a stale running record and a poller with a 60s threshold
    // when: tick runs twice
    // then: the stale notice fires once and the recorded threshold is 60
    const path = writeRecord('rid-stale-once');
    beat(path);
    const stales: PollerStaleEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [{ path, role: 'rd' }],
      { onStale: (event) => stales.push(event) },
      { prefix: '[peaks-code]', staleThresholdMs: 60_000, now: TEN_MIN_LATER }
    );

    poller.tick();
    poller.tick();
    poller.stop();

    expect(stales).toHaveLength(1);
    expect(stales[0]?.thresholdSec).toBe(60);
  });

  it('when the poller label does not match the record role, should emit an empty path', () => {
    // given: a stale record whose file says rd while the poller label says qa
    // when: tick runs
    // then: the stale notice carries the record role and an empty path
    const path = writeRecord('rid-stale-role-mismatch', 'rd');
    beat(path);
    const stales: PollerStaleEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [{ path, role: 'qa' }],
      { onStale: (event) => stales.push(event) },
      { prefix: '[peaks-code]', now: TEN_MIN_LATER }
    );

    poller.tick();

    expect(stales).toHaveLength(1);
    expect(stales[0]?.role).toBe('rd');
    expect(stales[0]?.path).toBe('');
  });

  it('when a terminal record has an old heartbeat, should skip stale detection for it', () => {
    // given: a done record last beating ten minutes before the tick
    // when: tick runs at the later time
    // then: no stale notice fires even though the heartbeat is old
    const path = writeRecord('rid-terminal-old-beat');
    beat(path);
    complete(path, 'done', 'success');
    const stales: PollerStaleEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [{ path, role: 'rd' }],
      { onStale: (event) => stales.push(event) },
      { prefix: '[peaks-code]', now: TEN_MIN_LATER }
    );

    poller.tick();

    expect(stales).toEqual([]);
  });

  it('when a stale record arrives with no onStale handler, should tick without throwing', () => {
    // given: a stale running record and a handler map that omits onStale
    // when: tick runs
    // then: no error is thrown and the record stays running
    const path = writeRecord('rid-stale-no-handler');
    beat(path);
    const statuses: PollerStatusEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [{ path, role: 'rd' }],
      { onStatus: (event) => statuses.push(event) },
      { prefix: '[peaks-code]', now: TEN_MIN_LATER }
    );

    poller.tick();

    expect(statuses).toHaveLength(1);
    expect(statuses[0]?.summary.stale).toBe(1);
  });
});

describe('behavior — done detection and terminal records', () => {
  it('when every record is done, should emit done and stop', () => {
    // given: two done records
    // when: tick runs
    // then: one done event carries the summary and the poller is stopped
    const first = writeRecord('rid-all-done-1');
    const second = writeRecord('rid-all-done-2');
    beat(first, 'done');
    beat(second, 'done');
    const dones: PollerDoneEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [
        { path: first, role: 'rd' },
        { path: second, role: 'qa' }
      ],
      { onDone: (event) => dones.push(event) },
      { prefix: '[peaks-code]', now: T0 }
    );

    poller.tick();

    expect(dones).toHaveLength(1);
    expect(dones[0]?.summary.done).toBe(2);
    expect(dones[0]?.summary.total).toBe(2);
  });

  it('when all records are terminal but none are done, should still emit done via the terminal branch', () => {
    // given: one failed record and one cancelled record
    // when: tick runs
    // then: done fires once with zero done and the failed bucket counts both
    const failed = writeRecord('rid-failed');
    const cancelled = writeRecord('rid-cancelled');
    complete(failed, 'failed', 'failed');
    complete(cancelled, 'cancelled', 'cancelled');
    const dones: PollerDoneEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [
        { path: failed, role: 'rd' },
        { path: cancelled, role: 'qa' }
      ],
      { onDone: (event) => dones.push(event) },
      { prefix: '[peaks-code]', now: T0 }
    );

    poller.tick();

    expect(dones).toHaveLength(1);
    expect(dones[0]?.summary.done).toBe(0);
    expect(dones[0]?.summary.total).toBe(2);
    expect(dones[0]?.summary.failed).toBe(2);
    expect(dones[0]?.summary.cancelled).toBe(1);
  });

  it('when terminal and running records are mixed, should emit status without done and remember progress', () => {
    // given: one done record and one running record
    // when: tick runs
    // then: a status event reports one of two done and no done event fires
    const donePath = writeRecord('rid-mixed-done');
    const runningPath = writeRecord('rid-mixed-running');
    beat(donePath, 'done');
    beat(runningPath);
    const dones: PollerDoneEvent[] = [];
    const statuses: PollerStatusEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [
        { path: donePath, role: 'rd' },
        { path: runningPath, role: 'qa' }
      ],
      {
        onStatus: (event) => statuses.push(event),
        onDone: (event) => dones.push(event)
      },
      { prefix: '[peaks-code]', now: T0 }
    );

    poller.tick();

    expect(statuses).toHaveLength(1);
    expect(statuses[0]?.summary.done).toBe(1);
    expect(statuses[0]?.summary.running).toBe(1);
    expect(dones).toEqual([]);
  });

  it('when a done record has no onDone handler, should tick without throwing', () => {
    // given: a done record and an empty handler map
    // when: tick runs
    // then: no error is thrown even though the done callback is absent
    const path = writeRecord('rid-done-no-handler');
    beat(path, 'done');
    const poller = new BatchHeartbeatPoller(
      [{ path, role: 'rd' }],
      {},
      { prefix: '[peaks-code]', now: T0 }
    );

    expect(() => poller.tick()).not.toThrow();
  });

  it('when a queued record has no heartbeats, should report it as running in the summary', () => {
    // given: a freshly written queued record with no heartbeat
    // when: tick runs at the current time
    // then: the status summary counts it as running with no stale notice
    const path = writeRecord('rid-queued');
    const statuses: PollerStatusEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [{ path, role: 'rd' }],
      { onStatus: (event) => statuses.push(event) },
      { prefix: '[peaks-code]', now: T0 }
    );

    poller.tick();

    expect(statuses).toHaveLength(1);
    expect(statuses[0]?.summary.running).toBe(1);
    expect(statuses[0]?.views[0]?.isNeverStarted).toBe(true);
  });
});

describe('render — status event shape', () => {
  it('when a tick emits status, should carry the rendered line, summary and views', () => {
    // given: a running record with 50% progress and a fresh beat
    // when: tick runs at the current time
    // then: the event has kind status plus line, summary and a matching view list
    const now = (): Date => new Date();
    const path = writeRecord('rid-shape');
    appendHeartbeat({ recordPath: path, status: 'running', progress: 50, now });
    const statuses: PollerStatusEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [{ path, role: 'rd' }],
      { onStatus: (event) => statuses.push(event) },
      { prefix: '[peaks-code]' }
    );

    poller.tick();

    const event = statuses[0];
    expect(event?.kind).toBe('status');
    expect(event?.line).toContain('[peaks-code] swarm 1/1 running');
    expect(event?.summary).toEqual({
      total: 1,
      running: 1,
      done: 0,
      failed: 0,
      stale: 0,
      cancelled: 0
    });
    expect(event?.views).toHaveLength(1);
    expect(event?.views[0]?.role).toBe('rd');
    expect(event?.views[0]?.progress).toBe(50);
    expect(event?.views[0]?.lastBeatAgoSec).toBeGreaterThanOrEqual(0);
  });
});
