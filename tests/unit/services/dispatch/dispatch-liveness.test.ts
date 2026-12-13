// tests/unit/services/dispatch/dispatch-liveness.test.ts
//
// A dispatch record's `status` is a claim, not a liveness fact. This file pins
// the pure judge that turns status + heartbeat age + detached pid + an optional
// observed-agent list into one verdict, and pins that the statusline model no
// longer renders a quiet `running` record as an active leaf.
//
// Dimensions covered: behavior (verdict table), integration (real records +
// statusline index), render (verdict shape only).
// Omitted: a11y (no user-visible text or exit code here).

import { mkdirSync, writeFileSync } from 'node:fs';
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
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import type { DispatchRecord } from '../../../../src/services/dispatch/dispatch-record-types.js';
import {
  DEFAULT_QUIET_AFTER_MS,
  judgeDispatchLiveness,
  readDetachedPidSignal
} from '../../../../src/services/dispatch/dispatch-liveness.js';
import { DEFAULT_STALE_THRESHOLD_MS } from '../../../../src/services/code/batch-heartbeat-poller.js';
import { readActiveLeaf } from '../../../../src/services/skills/skill-statusline-model.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';

declareDimensions(
  'tests/unit/services/dispatch/dispatch-liveness.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'the judge emits no user-visible text or exit code' }]
);

const SESSION_ID = '2026-12-13-session-liveness';
const NOW = new Date('2026-12-13T00:10:00.000Z');
const MINUTE_MS = 60_000;
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };

let ws: TmpWorkspace;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-liveness-');
});

afterEach(() => {
  cleanupTmpWorkspace();
});

function at(msAgo: number): string {
  return new Date(NOW.getTime() - msAgo).toISOString();
}

function baseRecord(overrides: Partial<DispatchRecord> = {}): DispatchRecord {
  return {
    version: '4.1.0',
    createdAt: at(0),
    completedAt: null,
    outcome: 'no-execution',
    artifactPaths: [],
    disposed: false,
    disposedAt: null,
    role: 'rd',
    requestId: 'rid-liveness',
    sessionId: SESSION_ID,
    prompt: 'p',
    toolCall: TOOL_CALL,
    batchId: 'batch-1',
    heartbeats: [],
    lastBeatAt: null,
    status: 'running',
    stage: null,
    leaseId: null,
    isolationStartedAt: null,
    serviceKill: [],
    mergeBackAttempts: 0,
    workflowId: null,
    graphNodeId: null,
    graphRef: null,
    mode: 'in-process',
    vendor: null,
    autoCompactEvents: [],
    tokenUsage: null,
    auditPlan: null,
    ...overrides
  };
}

function writeRunningRecord(requestId: string, timesAgoMs: number): string {
  const when = (): Date => new Date(Date.now() - timesAgoMs);
  const { path } = writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: SESSION_ID,
    requestId,
    role: 'rd',
    prompt: `do ${requestId}`,
    toolCall: TOOL_CALL,
    batchId: 'batch-1',
    now: when
  });
  appendHeartbeat({ recordPath: path, status: 'running', progress: 10, now: when });
  return path;
}

describe('Scenario: behavior — the pure liveness verdict', () => {
  it('when the record already reached a terminal status, should judge terminal', () => {
    // given: a done record and a failed record
    // when:  the judge runs
    // then:  both are terminal
    expect(judgeDispatchLiveness(baseRecord({ status: 'done' }), NOW).state).toBe('terminal');
    expect(judgeDispatchLiveness(baseRecord({ status: 'failed' }), NOW).state).toBe('terminal');
  });

  it('when a running record carries a completedAt, should judge terminal', () => {
    // given: a record whose status still says running but completedAt is set
    // when:  the judge runs
    // then:  completion wins and the verdict is terminal
    const verdict = judgeDispatchLiveness(baseRecord({ completedAt: at(0) }), NOW);
    expect(verdict.state).toBe('terminal');
  });

  it('when a queued record is past the startup budget, should judge never-started', () => {
    // given: a queued record created two minutes ago with a 60s budget
    // when:  the judge runs
    // then:  it is never-started, not live and not quiet
    const verdict = judgeDispatchLiveness(
      baseRecord({ status: 'queued', createdAt: at(2 * MINUTE_MS) }),
      NOW
    );
    expect(verdict.state).toBe('never-started');
  });

  it('when a queued record is inside the startup budget, should judge live', () => {
    // given: a queued record created ten seconds ago
    // when:  the judge runs
    // then:  it is live and is not a never-started candidate
    const verdict = judgeDispatchLiveness(
      baseRecord({ status: 'queued', createdAt: at(10_000) }),
      NOW
    );
    expect(verdict.state).toBe('live');
  });

  it('when a running record has a fresh beat, should judge live', () => {
    // given: a running record whose last beat was one minute ago
    // when:  the judge runs
    // then:  it is live
    const verdict = judgeDispatchLiveness(baseRecord({ lastBeatAt: at(MINUTE_MS) }), NOW);
    expect(verdict.state).toBe('live');
  });

  it('when a running record never beat and is older than the quiet threshold, should judge quiet', () => {
    // given: a running record six minutes old with no heartbeat at all
    // when:  the judge runs
    // then:  it is a quiet candidate, not terminal and not an automatic failure
    const verdict = judgeDispatchLiveness(
      baseRecord({ createdAt: at(6 * MINUTE_MS), lastBeatAt: null }),
      NOW
    );
    expect(verdict.state).toBe('quiet');
  });

  it('when the beat is just inside the quiet threshold, should stay live', () => {
    // given: a beat one millisecond inside the default threshold
    // when:  the judge runs
    // then:  it is live
    const verdict = judgeDispatchLiveness(
      baseRecord({ lastBeatAt: at(DEFAULT_QUIET_AFTER_MS - 1) }),
      NOW
    );
    expect(verdict.state).toBe('live');
  });

  it('when the beat is just outside the quiet threshold, should turn quiet', () => {
    // given: a beat one millisecond outside the default threshold
    // when:  the judge runs
    // then:  it is quiet
    const verdict = judgeDispatchLiveness(
      baseRecord({ lastBeatAt: at(DEFAULT_QUIET_AFTER_MS + 1) }),
      NOW
    );
    expect(verdict.state).toBe('quiet');
  });

  it('when a finalizing record has a fresh beat, should judge live', () => {
    // given: a finalizing record with a recent beat
    // when:  the judge runs
    // then:  it is live
    expect(
      judgeDispatchLiveness(baseRecord({ status: 'finalizing', lastBeatAt: at(MINUTE_MS) }), NOW)
        .state
    ).toBe('live');
  });

  it('when the freshness timestamp is unparseable, should judge unknown and never live', () => {
    // given: a record whose createdAt / lastBeatAt cannot be parsed
    // when:  the judge runs
    // then:  both verdicts are unknown
    expect(judgeDispatchLiveness(baseRecord({ createdAt: 'not-a-date' }), NOW).state).toBe(
      'unknown'
    );
    expect(judgeDispatchLiveness(baseRecord({ lastBeatAt: 'not-a-date' }), NOW).state).toBe(
      'unknown'
    );
  });

  it('when the quiet threshold is overridden, should honour the option', () => {
    // given: a record beat twenty minutes ago and a thirty-minute override
    // when:  the judge runs
    // then:  it is live under the wider threshold
    const verdict = judgeDispatchLiveness(baseRecord({ lastBeatAt: at(20 * MINUTE_MS) }), NOW, {
      quietAfterMs: 30 * MINUTE_MS
    });
    expect(verdict.state).toBe('live');
  });
});

describe('Scenario: behavior — detached pid and observed agents', () => {
  it('when a detached pid is gone, should judge quiet with pid-gone', () => {
    // given: a detached running record and a probe that reports the pid dead
    // when:  the judge runs
    // then:  the verdict is quiet and names pid-gone
    const verdict = judgeDispatchLiveness(
      baseRecord({ mode: 'detached', lastBeatAt: at(1_000) }),
      NOW,
      {
        detachedPid: 4242,
        isProcessAlive: () => false
      }
    );
    expect(verdict.state).toBe('quiet');
    expect(verdict.reason).toContain('pid-gone');
  });

  it('when a detached pid is alive, should judge live even without a beat', () => {
    // given: a detached record last seen an hour ago but whose pid is alive
    // when:  the judge runs
    // then:  the physical pid outranks the stale heartbeat and the verdict is live
    const verdict = judgeDispatchLiveness(
      baseRecord({ mode: 'detached', lastBeatAt: at(60 * MINUTE_MS) }),
      NOW,
      { detachedPid: 4242, isProcessAlive: () => true }
    );
    expect(verdict.state).toBe('live');
  });

  it('when a detached record names no pid but has a fresh beat, should judge live', () => {
    // given: a detached record with a fresh heartbeat and no pid signal
    // when:  the judge runs
    // then:  a missing pid falls through to the heartbeat and the verdict is live
    const verdict = judgeDispatchLiveness(
      baseRecord({ mode: 'detached', lastBeatAt: at(1_000) }),
      NOW,
      { detachedPid: null }
    );
    expect(verdict.state).toBe('live');
  });

  it('when a detached record names no pid and its beat is stale, should judge quiet', () => {
    // given: a detached record with a ten-minute-old beat and no pid signal
    // when:  the judge runs
    // then:  the heartbeat decides and the verdict is quiet
    const verdict = judgeDispatchLiveness(
      baseRecord({ mode: 'detached', lastBeatAt: at(10 * MINUTE_MS) }),
      NOW,
      { detachedPid: null }
    );
    expect(verdict.state).toBe('quiet');
    expect(verdict.reason).not.toContain('pid-missing');
  });

  it('when a supplied observed list does not name the dispatch, should judge quiet', () => {
    // given: a fresh running record and an agent list that names another request
    // when:  the judge runs
    // then:  not-observed wins over the record's own claim
    const verdict = judgeDispatchLiveness(baseRecord({ lastBeatAt: at(1_000) }), NOW, {
      observedAgents: [{ id: 'agent-1', prompt: 'qa for rid-other' }]
    });
    expect(verdict.state).toBe('quiet');
    expect(verdict.reason).toContain('not-observed');
  });

  it('when a supplied observed list names the dispatch, should judge live', () => {
    // given: a fresh running record and an agent list whose text contains its rid
    // when:  the judge runs
    // then:  it is observed and live
    const verdict = judgeDispatchLiveness(baseRecord({ lastBeatAt: at(1_000) }), NOW, {
      observedAgents: [{ id: 'agent-1', prompt: 'RD FOR RID-LIVENESS' }]
    });
    expect(verdict.state).toBe('live');
  });

  it('when the observed list is empty, should keep the record verdict instead of not-observed', () => {
    // given: a fresh running record and an empty observed list
    // when:  the judge runs
    // then:  an empty list means "no observation available", so the record stays live
    const verdict = judgeDispatchLiveness(baseRecord({ lastBeatAt: at(1_000) }), NOW, {
      observedAgents: []
    });
    expect(verdict.state).toBe('live');
  });
});

describe('Scenario: integration — detached signal files and the quiet threshold source', () => {
  it('when a status.json names a pid, should resolve that pid', () => {
    // given: a detached status.json carrying a numeric pid
    // when:  the resolver reads it
    // then:  it returns the pid and no unreadable flag
    const dir = join(ws.path, '.peaks', '_runtime', SESSION_ID, 'detached', 'rid-detached');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'status.json'), JSON.stringify({ pid: 4321, status: 'running' }));
    expect(readDetachedPidSignal(ws.path, SESSION_ID, 'rid-detached')).toEqual({
      pid: 4321,
      unreadable: false
    });
  });

  it('when only a pid file exists, should resolve that pid', () => {
    // given: a detached directory with a pid file and no status.json
    // when:  the resolver reads it
    // then:  it returns the pid from the file
    const dir = join(ws.path, '.peaks', '_runtime', SESSION_ID, 'detached', 'rid-pidfile');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'pid'), '9876');
    expect(readDetachedPidSignal(ws.path, SESSION_ID, 'rid-pidfile')).toEqual({
      pid: 9876,
      unreadable: false
    });
  });

  it('when a detached status.json is corrupt, should report it unreadable', () => {
    // given: a detached directory whose status.json is not JSON
    // when:  the resolver reads it
    // then:  the signal is unreadable, not a fake live pid
    const dir = join(ws.path, '.peaks', '_runtime', SESSION_ID, 'detached', 'rid-corrupt');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'status.json'), '{not json');
    expect(readDetachedPidSignal(ws.path, SESSION_ID, 'rid-corrupt')).toEqual({
      pid: null,
      unreadable: true
    });
  });

  it('when the quiet default is compared with the poller threshold, should be the same number', () => {
    // given: the judge default and the batch poller's stale threshold
    // when:  the two constants are compared
    // then:  they are equal, so the two surfaces cannot drift silently
    expect(DEFAULT_QUIET_AFTER_MS).toBe(DEFAULT_STALE_THRESHOLD_MS);
  });

  it('when a detached session id traverses upward, should report unreadable and never a pid', () => {
    // given: a status.json with a pid at the path a `..` session would resolve to
    // when:  the resolver runs with that session id
    // then:  it refuses as unreadable and returns no pid
    const dir = join(ws.path, '.peaks', 'detached', 'rid-escape');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'status.json'), JSON.stringify({ pid: 1234 }));
    expect(readDetachedPidSignal(ws.path, '..', 'rid-escape')).toEqual({
      pid: null,
      unreadable: true
    });
  });

  it('when a detached session id contains a separator, should report unreadable', () => {
    // given: a separator-bearing session id
    // when:  the resolver runs
    // then:  it returns unreadable and never a pid
    expect(readDetachedPidSignal(ws.path, 'a/b', 'rid-any')).toEqual({
      pid: null,
      unreadable: true
    });
  });

  it('when the default process probe throws EPERM, should treat the pid as alive', () => {
    // given: a detached record and a process.kill stub that throws EPERM
    // when:  the judge runs without an injected probe
    // then:  EPERM means "exists but unsignalable" and the verdict is live
    const spy = vi.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('eperm'), { code: 'EPERM' });
    });
    try {
      const verdict = judgeDispatchLiveness(baseRecord({ mode: 'detached' }), NOW, {
        detachedPid: 4242
      });
      expect(verdict.state).toBe('live');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('Scenario: behavior — the statusline active leaf follows liveness', () => {
  it('when a running record is quiet, should not yield an active leaf', () => {
    // given: a running record whose last beat was ten minutes ago
    // when:  the statusline model resolves the active leaf
    // then:  the quiet record is not rendered as an active sub-agent
    writeRunningRecord('rid-quiet', 10 * MINUTE_MS);
    expect(readActiveLeaf(ws.path, SESSION_ID)).toBeNull();
  });

  it('when a running record is fresh, should still yield an active leaf', () => {
    // given: a running record with a fresh beat
    // when:  the statusline model resolves the active leaf
    // then:  the record is rendered as the live leaf
    writeRunningRecord('rid-fresh', 0);
    expect(readActiveLeaf(ws.path, SESSION_ID)?.role).toBe('rd');
  });

  it('when a queued record is inside the startup budget, should count as an active leaf', () => {
    // given: a queued record written now with no heartbeat
    // when:  the statusline model resolves the active leaf
    // then:  it is inside the startup budget and counts as active
    writeInitialDispatchRecord({
      projectRoot: ws.path,
      sessionId: SESSION_ID,
      requestId: 'rid-queued',
      role: 'rd',
      prompt: 'q',
      toolCall: TOOL_CALL,
      batchId: 'batch-1'
    });
    expect(readActiveLeaf(ws.path, SESSION_ID)?.role).toBe('rd');
  });

  it('when a queued record is past the startup budget, should not yield an active leaf', () => {
    // given: a queued record written ten minutes ago with no heartbeat
    // when:  the statusline model resolves the active leaf
    // then:  it is never-started and not rendered as active
    const when = (): Date => new Date(Date.now() - 10 * MINUTE_MS);
    writeInitialDispatchRecord({
      projectRoot: ws.path,
      sessionId: SESSION_ID,
      requestId: 'rid-never',
      role: 'rd',
      prompt: 'n',
      toolCall: TOOL_CALL,
      batchId: 'batch-1',
      now: when
    });
    expect(readActiveLeaf(ws.path, SESSION_ID)).toBeNull();
  });
});
