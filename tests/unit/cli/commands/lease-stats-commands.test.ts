// tests/unit/cli/commands/lease-stats-commands.test.ts
//
// Branch coverage for `peaks lease-stats`: aggregation via computeLeaseStats
// (tally filtering, sorting, top-20 cap, isolation defaults, rate pairing) and
// the registered command (project resolution, nextAction filtering, and the
// STATS_READ_FAILED fallback for Error and non-Error throws).
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/lease-stats-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  readAllError: null as unknown,
  readAllResult: null as unknown,
  readAllCalls: [] as string[]
}));

vi.mock('../../../../src/cli/commands/lease-metrics-commands.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/cli/commands/lease-metrics-commands.js')>();
  return {
    ...actual,
    readAllSessionLeaseEvents: (projectRoot: string) => {
      control.readAllCalls.push(projectRoot);
      if (control.readAllError !== null) throw control.readAllError;
      if (control.readAllResult !== null) return control.readAllResult;
      return actual.readAllSessionLeaseEvents(projectRoot);
    }
  };
});

import {
  computeLeaseStats,
  registerLeaseStatsCommand
} from '../../../../src/cli/commands/lease-stats-commands.js';

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

type Stats = {
  projectRoot: string;
  sessionCount: number;
  totalLeaseEvents: number;
  rate: {
    totalSpawn: number;
    totalTerminal: number;
    estimatedActive: number;
    estimatedLeaked: number;
    completedLifetimes: number;
    avgLifetimeMs: number | null;
    p99LifetimeMs: number | null;
  };
  perRid: Array<{ rid: string; count: number }>;
  perRole: Array<{ role: string; count: number }>;
  perIsolation: Array<{ isolation: string; count: number }>;
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

function leaseEvent(
  ts: string,
  detail: Record<string, unknown>,
  sessionId = 'sid-stats'
): Record<string, unknown> {
  return {
    schemaVersion: 1,
    ts,
    sessionId,
    category: 'lease',
    detail
  };
}

function writeEvents(
  root: string,
  sessionId: string,
  events: ReadonlyArray<Record<string, unknown>>
): void {
  const file = join(root, '.peaks', '_runtime', sessionId, 'metrics', 'slices.jsonl');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

async function runLeaseStats(
  args: readonly string[]
): Promise<{ captured: CapturedIo; exitCode: string | number | null | undefined }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerLeaseStatsCommand(program, io);
  process.exitCode = 0;
  await program.parseAsync(['lease-stats', ...args], { from: 'user' });
  return { captured, exitCode: process.exitCode };
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  ws = useTmpWorkspace('peaks-lease-stats-');
  control.readAllError = null;
  control.readAllResult = null;
  control.readAllCalls.length = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

describe('(behavior) computeLeaseStats aggregation', () => {
  it('when there are no events, should return zero counts and empty breakdowns', () => {
    // given: no sessions and no events
    // when: computeLeaseStats runs
    // then: every count is zero and every breakdown array is empty
    const stats = computeLeaseStats({ projectRoot: '/p', eventsBySession: [] });

    expect(stats).toMatchObject({
      projectRoot: '/p',
      sessionCount: 0,
      totalLeaseEvents: 0,
      perRid: [],
      perRole: [],
      perIsolation: []
    });
    expect(stats.rate).toEqual({
      totalSpawn: 0,
      totalTerminal: 0,
      estimatedActive: 0,
      estimatedLeaked: 0,
      completedLifetimes: 0,
      avgLifetimeMs: null,
      p99LifetimeMs: null
    });
  });

  it('when events carry string and non-string fields, should skip invalid tallies and default isolation to none', () => {
    // given: events with valid rid/role/isolation, empty strings, non-strings and missing isolation
    // when: computeLeaseStats tallies the fields
    // then: invalid rid/role values are skipped, non-string isolation reads as none, and rates pair lifetimes
    const eventsBySession = [
      {
        sessionId: 's1',
        events: [
          {
            ts: '2026-01-01T00:00:00.000Z',
            detail: { kind: 'spawn', leaseId: 'l1', rid: 'r1', role: 'rd', isolation: 'worktree' }
          },
          {
            ts: '2026-01-01T00:00:01.000Z',
            detail: { kind: 'spawn', leaseId: 'l2', rid: 'r2', role: 'qa', isolation: 'container' }
          },
          {
            ts: '2026-01-01T00:00:03.000Z',
            detail: {
              kind: 'release',
              leaseId: 'l2',
              rid: 'r2',
              role: 'qa',
              isolation: 'container'
            }
          },
          {
            ts: '2026-01-01T00:00:04.000Z',
            detail: { kind: 'spawn', leaseId: 'l3', rid: '', role: '', isolation: '' }
          },
          {
            ts: '2026-01-01T00:00:05.000Z',
            detail: { kind: 'spawn', leaseId: 'l4', rid: 42, role: null, isolation: 7 }
          }
        ]
      },
      {
        sessionId: 's2',
        events: [
          {
            ts: '2026-01-01T00:00:06.000Z',
            detail: { kind: 'spawn', leaseId: 'l5', rid: 'r2', role: 'qa' }
          },
          {
            ts: '2026-01-01T00:00:07.000Z',
            detail: { kind: 'spawn', leaseId: 'l6', rid: 'r3', role: 'rd', isolation: 'worktree' }
          }
        ]
      }
    ];

    const stats = computeLeaseStats({ projectRoot: '/p', eventsBySession });

    expect(stats.sessionCount).toBe(2);
    expect(stats.totalLeaseEvents).toBe(7);
    expect(stats.perRid).toEqual([
      { rid: 'r2', count: 3 },
      { rid: 'r1', count: 1 },
      { rid: 'r3', count: 1 }
    ]);
    expect(stats.perRole).toEqual([
      { role: 'qa', count: 3 },
      { role: 'rd', count: 2 }
    ]);
    expect(Object.fromEntries(stats.perIsolation.map((i) => [i.isolation, i.count]))).toEqual({
      worktree: 2,
      container: 2,
      none: 2,
      '': 1
    });
    expect(stats.rate).toMatchObject({
      totalSpawn: 6,
      totalTerminal: 1,
      estimatedActive: 5,
      estimatedLeaked: 5,
      completedLifetimes: 1,
      avgLifetimeMs: 2000,
      p99LifetimeMs: 2000
    });
  });

  it('when more than twenty rids exist, should sort by count and keep the top twenty', () => {
    // given: twenty-five rids, each repeated a distinct number of times
    // when: computeLeaseStats builds perRid
    // then: the list is sorted descending and sliced to twenty entries
    const events = [];
    for (let i = 0; i < 25; i += 1) {
      for (let n = 0; n <= i; n += 1) {
        events.push({ ts: '2026-01-01T00:00:00.000Z', detail: { rid: `rid-${i}` } });
      }
    }
    const stats = computeLeaseStats({
      projectRoot: '/p',
      eventsBySession: [{ sessionId: 's1', events }]
    });

    expect(stats.perRid).toHaveLength(20);
    expect(stats.perRid[0]).toEqual({ rid: 'rid-24', count: 25 });
    expect(stats.perRid[19]).toEqual({ rid: 'rid-5', count: 6 });
  });
});

describe('(integration) command project resolution and filesystem reads', () => {
  it('when --project is provided, should aggregate the sessions under that root', async () => {
    // given: two sessions with lease events in the tmp workspace
    // when: lease-stats runs with --project in JSON mode
    // then: the envelope reports the aggregated counts and a top-rid next action
    writeEvents(ws.path, 'sid-a', [
      leaseEvent('2026-01-01T00:00:00.000Z', {
        kind: 'spawn',
        leaseId: 'l1',
        rid: 'r1',
        role: 'rd',
        isolation: 'worktree'
      }),
      leaseEvent('2026-01-01T00:00:01.000Z', {
        kind: 'release',
        leaseId: 'l1',
        rid: 'r1',
        role: 'rd',
        isolation: 'worktree'
      })
    ]);
    writeEvents(ws.path, 'sid-b', [
      leaseEvent('2026-01-01T00:00:02.000Z', {
        kind: 'spawn',
        leaseId: 'l2',
        rid: 'r2',
        role: 'qa',
        isolation: 'container'
      })
    ]);

    const { captured, exitCode } = await runLeaseStats(['--project', ws.path, '--json']);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('lease.stats');
    const stats = envelope.data as unknown as Stats;
    expect(stats.projectRoot).toBe(ws.path);
    expect(stats.sessionCount).toBe(2);
    expect(stats.totalLeaseEvents).toBe(3);
    expect(stats.perRid[0]).toEqual({ rid: 'r1', count: 2 });
    expect(envelope.nextActions[0]).toContain('3 lease events across 2 session(s)');
    expect(envelope.nextActions[1]).toBe('Top rid: r1 (2 events).');
    expect(envelope.nextActions[2]).toContain('Pipe to `jq`');
    expect(exitCode).toBe(0);
  });

  it('when the project has no lease events, should omit the top-rid next action', async () => {
    // given: an empty tmp workspace with no sessions
    // when: lease-stats runs with --project in JSON mode
    // then: the ok envelope has empty breakdowns and only two next actions
    const { captured, exitCode } = await runLeaseStats(['--project', ws.path, '--json']);

    const envelope = envelopeOf(captured);
    const stats = envelope.data as unknown as Stats;
    expect(envelope.ok).toBe(true);
    expect(stats.perRid).toEqual([]);
    expect(envelope.nextActions).toHaveLength(2);
    expect(envelope.nextActions.some((line) => line.includes('Top rid'))).toBe(false);
    expect(exitCode).toBe(0);
  });

  it('when --project is omitted inside a git root, should resolve the project root', async () => {
    // given: a git-marked root with an event session and a nested cwd inside it
    // when: lease-stats runs without --project from the nested directory
    // then: findProjectRoot resolves the root and reads its sessions
    mkdirSync(join(ws.path, '.git'), { recursive: true });
    mkdirSync(join(ws.path, 'nested'), { recursive: true });
    writeEvents(ws.path, 'sid-root', [
      leaseEvent('2026-01-01T00:00:00.000Z', {
        kind: 'spawn',
        leaseId: 'l1',
        rid: 'r-root'
      })
    ]);
    process.chdir(join(ws.path, 'nested'));

    const { captured } = await runLeaseStats(['--json']);

    const stats = envelopeOf(captured).data as unknown as Stats;
    expect(stats.projectRoot.toLowerCase()).toBe(ws.path.toLowerCase());
    expect(stats.totalLeaseEvents).toBe(1);
  });

  it('when --project is omitted without any marker, should fall back to cwd', async () => {
    // given: a workspace with no git, config or package marker
    // when: lease-stats runs without --project
    // then: process.cwd() is used as the project root
    const { captured } = await runLeaseStats(['--json']);

    const stats = envelopeOf(captured).data as unknown as Stats;
    expect(stats.projectRoot.toLowerCase()).toBe(ws.path.toLowerCase());
    expect(stats.totalLeaseEvents).toBe(0);
  });
});

describe('(render) success and failure envelopes', () => {
  it('when lease-stats succeeds in JSON mode, should print a single ok envelope', async () => {
    // given: a clean empty workspace
    // when: lease-stats runs with --project and --json
    // then: one stdout write carries the lease.stats envelope
    const { captured } = await runLeaseStats(['--project', ws.path, '--json']);

    expect(captured.stdout).toHaveLength(1);
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'lease.stats',
      warnings: []
    });
  });

  it('when a session event lacks a detail object, should treat it as an empty detail', async () => {
    // given: a reader result whose event omits the optional detail field
    // when: lease-stats maps and aggregates the session events
    // then: the event is counted once under the none isolation bucket
    control.readAllResult = {
      sessions: [
        {
          sessionId: 'sid-raw',
          events: [{ ts: '2026-01-01T00:00:00.000Z', category: 'lease' }]
        }
      ],
      missingSessions: 0
    };
    const { captured } = await runLeaseStats(['--project', ws.path, '--json']);

    const envelope = envelopeOf(captured);
    const stats = envelope.data as unknown as Stats;
    expect(envelope.ok).toBe(true);
    expect(stats.totalLeaseEvents).toBe(1);
    expect(stats.perIsolation).toEqual([{ isolation: 'none', count: 1 }]);
  });

  it('when the session read throws an Error, should fail STATS_READ_FAILED with exit 1', async () => {
    // given: the session reader throws an Error
    // when: lease-stats runs with an explicit project in JSON mode
    // then: the failure envelope carries the message, projectRoot and recovery action
    control.readAllError = new Error('disk broke');
    const { captured, exitCode } = await runLeaseStats(['--project', '/proj', '--json']);

    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'lease.stats',
      code: 'STATS_READ_FAILED',
      message: 'disk broke',
      data: { projectRoot: '/proj' },
      nextActions: ['Verify the project root is correct.']
    });
    expect(exitCode).toBe(1);
  });
});

describe('(a11y) human-readable failure output', () => {
  it('when the session read throws a non-Error value without --json, should stringify it on stderr', async () => {
    // given: the session reader throws a plain string
    // when: lease-stats runs without --json or --project
    // then: stderr shows STATS_READ_FAILED with the stringified error and exit 1
    control.readAllError = 'raw read failure';
    const { captured, exitCode } = await runLeaseStats([]);

    expect(captured.stdout.join('\n')).toBe('');
    expect(captured.stderr.join('\n')).toContain('STATS_READ_FAILED: raw read failure');
    expect(captured.stderr.join('\n')).toContain('- Verify the project root is correct.');
    expect(exitCode).toBe(1);
  });
});
