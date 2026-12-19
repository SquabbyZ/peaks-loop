// tests/unit/services/code/batch-heartbeat-poller-cancelled.test.ts
//
// Cancelled records are terminal for the swarm summary and the batch heartbeat
// poller: summarize reports a separate cancelled count, the poller finishes and
// stops on the first tick, stale notices never fire for cancelled records, and
// RL-15 stays intact for a live running record past the stale threshold.
//
// Dimensions covered: behavior, integration, render.
// Omitted: a11y (no user-facing text is asserted).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import {
  appendHeartbeat,
  readRecord,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import { cancelInFlightDispatches } from '../../../../src/services/signal/cancel-handler.js';
import {
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_STALE_THRESHOLD_MS,
  BatchHeartbeatPoller,
  type PollerStatusEvent,
  type PollerStaleEvent,
  type PollerDoneEvent
} from '../../../../src/services/code/batch-heartbeat-poller.js';
import { renderStatusLine, summarize } from '../../../../src/services/code/status-line-renderer.js';
import type { DispatchRecord } from '../../../../src/services/dispatch/dispatch-record-types.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';

declareDimensions(
  'tests/unit/services/code/batch-heartbeat-poller-cancelled.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'only structured summaries and event records are asserted' }]
);

const SID = 'sid-poller-cancel';
const BATCH = 'batch-poller-cancel';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const T0 = (): Date => new Date('2026-12-19T08:00:00.000Z');
const TCANCEL = (): Date => new Date('2026-12-19T08:05:00.000Z');
const TEN_MIN_LATER = (): Date => new Date('2026-12-19T08:15:00.000Z');

let ws: TmpWorkspace;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-poller-cancel-');
});

afterEach(() => {
  vi.useRealTimers();
  cleanupTmpWorkspace();
});

function writeRecord(requestId: string): string {
  return writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: SID,
    requestId,
    role: 'rd',
    prompt: `poll ${requestId}`,
    toolCall: TOOL_CALL,
    batchId: BATCH,
    now: T0
  }).path;
}

function cancelTwo(): string[] {
  const first = writeRecord('rid-poll-1');
  const second = writeRecord('rid-poll-2');
  for (const path of [first, second]) {
    appendHeartbeat({ recordPath: path, status: 'running', progress: 30, now: T0 });
  }
  const result = cancelInFlightDispatches(ws.path, SID, { batchId: BATCH, now: TCANCEL });
  expect(result.cancelled).toBe(2);
  return [first, second];
}

describe('behavior — summary counts cancelled separately', () => {
  it('when records are cancelled, should report a cancelled count while keeping failed semantics', () => {
    // given: two cancelled records with an old last heartbeat
    // when:  summarize renders the swarm summary
    // then:  cancelled is two, done is zero and the historical failed bucket still counts them
    const records: DispatchRecord[] = cancelTwo().map((path) => readRecord(path));
    const summary = summarize(records);
    expect(summary.total).toBe(2);
    expect(summary.cancelled).toBe(2);
    expect(summary.done).toBe(0);
    expect(summary.running).toBe(0);
    expect(summary.failed).toBe(2);
    const line = renderStatusLine('[peaks-code]', records, TEN_MIN_LATER);
    expect(line).toContain('swarm');
    expect(line).toContain('2/2 cancelled');
    expect(line).not.toContain('running');
    expect(line).not.toContain('done');
  });
});

describe('behavior — the poller treats cancelled as terminal', () => {
  it('when a tick sees only cancelled records, should emit done once, no stale notice and stay stopped', () => {
    // given: two cancelled records whose last heartbeats are far past the stale threshold
    // when:  the poller starts under fake timers and time advances past one interval
    // then:  one status event, one done event, zero stale events and no further ticks
    vi.useFakeTimers();
    const paths = cancelTwo();
    const records = paths.map((path) => ({ path, role: 'rd' }));
    const statuses: PollerStatusEvent[] = [];
    const stales: PollerStaleEvent[] = [];
    const dones: PollerDoneEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      records,
      {
        onStatus: (event) => statuses.push(event),
        onStale: (event) => stales.push(event),
        onDone: (event) => dones.push(event)
      },
      {
        prefix: '[peaks-code]',
        intervalMs: DEFAULT_POLL_INTERVAL_MS,
        staleThresholdMs: DEFAULT_STALE_THRESHOLD_MS,
        now: TEN_MIN_LATER
      }
    );
    poller.start();
    expect(statuses).toHaveLength(1);
    expect(dones).toHaveLength(1);
    expect(stales).toEqual([]);
    const status = statuses[0];
    expect(status?.summary.cancelled).toBe(2);
    expect(status?.summary.done).toBe(0);
    expect(status?.views.map((view) => view.status)).toEqual(['cancelled', 'cancelled']);
    expect(dones[0]?.summary.cancelled).toBe(2);
    vi.advanceTimersByTime(DEFAULT_POLL_INTERVAL_MS * 5);
    expect(statuses).toHaveLength(1);
    expect(dones).toHaveLength(1);
    expect(stales).toEqual([]);
  });

  it('when a still-running record is stale, should warn once without cancelling or killing it', () => {
    // given: a running record whose heartbeat is far past the stale threshold
    // when:  the poller ticks once
    // then:  one stale notice fires and the record stays running with unchanged bytes
    const path = writeRecord('rid-stale-live');
    appendHeartbeat({ recordPath: path, status: 'running', progress: 10, now: T0 });
    const bytes = readRecord(path);
    const stales: PollerStaleEvent[] = [];
    const poller = new BatchHeartbeatPoller(
      [{ path, role: 'rd' }],
      { onStale: (event) => stales.push(event) },
      { prefix: '[peaks-code]', now: TEN_MIN_LATER }
    );
    poller.tick();
    poller.stop();
    expect(stales).toHaveLength(1);
    const after = readRecord(path);
    expect(after.status).toBe('running');
    expect(after.outcome).toBe('no-execution');
    expect(after.completedAt).toBeNull();
    expect(after.heartbeats).toHaveLength(bytes.heartbeats.length);
  });
});
