// tests/unit/cli/commands/lease-metrics-commands-branches.test.ts
//
// Branch-focused coverage for `peaks lease-metrics`: events that omit or null
// their `detail` record, and events whose review-window fields are missing or
// malformed, while `--rate` computes lifetimes.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { registerLeaseMetricsCommand } from '../../../../src/cli/commands/lease-metrics-commands.js';

declareDimensions('tests/unit/cli/commands/lease-metrics-commands-branches.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

const SID = 'sid-lease-metrics-branches';

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-lease-metrics-branches-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function writeRawEvents(sessionId: string, events: readonly unknown[]): void {
  const file = join(ws.path, '.peaks', '_runtime', sessionId, 'metrics', 'slices.jsonl');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
}

async function runCli(argv: readonly string[]): Promise<Envelope> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerLeaseMetricsCommand(program, io);
  await program.parseAsync(['lease-metrics', ...argv, '--project', ws.path, '--json'], {
    from: 'user'
  });
  return JSON.parse(captured.text()) as Envelope;
}

describe('(behavior) lease events with missing or null detail', () => {
  it('when events use missing kind, ids and fields, should default them in the tail', async () => {
    // given: lease events with a missing leaseId, a kindless detail and a real lifetime
    // when:  the CLI runs with --rate
    // then:  counts and lifetime stats are computed and malformed fields become safe defaults
    writeRawEvents(SID, [
      {
        schemaVersion: 1,
        ts: '2026-12-20T10:00:02.000Z',
        sessionId: SID,
        category: 'lease',
        detail: { kind: 'spawn' }
      },
      {
        schemaVersion: 1,
        ts: '2026-12-20T10:00:03.000Z',
        sessionId: SID,
        category: 'lease',
        detail: { kind: 'spawn', leaseId: 'z' }
      },
      {
        schemaVersion: 1,
        ts: '2026-12-20T10:00:04.000Z',
        sessionId: SID,
        category: 'lease',
        detail: { kind: 'release', leaseId: 'z', rid: 42, reason: false }
      },
      {
        schemaVersion: 1,
        ts: '2026-12-20T10:00:05.000Z',
        sessionId: SID,
        category: 'lease',
        detail: { leaseId: 'kindless' }
      },
      {
        schemaVersion: 1,
        ts: '2026-12-20T10:00:06.000Z',
        sessionId: SID,
        category: 'lease',
        detail: { kind: 'mystery', leaseId: 'q', rid: 'r', reason: 'why' }
      }
    ]);

    const envelope = await runCli(['--session', SID, '--rate']);

    const data = envelope.data as {
      leaseEvents: number;
      counts: Record<string, number>;
      tail: Array<{
        ts: string;
        kind: string;
        leaseId: string;
        rid: string | null;
        reason: string | null;
      }>;
      rate: { completedLifetimes: number; avgLifetimeMs: number | null };
    };
    expect(envelope.ok).toBe(true);
    expect(data.leaseEvents).toBe(5);
    expect(data.counts).toMatchObject({ spawn: 2, release: 1 });
    expect(data.rate.completedLifetimes).toBe(1);
    expect(data.rate.avgLifetimeMs).toBe(1000);
    expect(data.tail).toHaveLength(5);
    expect(data.tail[0]).toMatchObject({
      ts: '2026-12-20T10:00:06.000Z',
      kind: 'mystery',
      leaseId: 'q',
      rid: 'r',
      reason: 'why'
    });
    expect(data.tail.find((e) => e.ts === '2026-12-20T10:00:05.000Z')).toMatchObject({
      kind: 'unknown',
      leaseId: 'kindless',
      rid: null,
      reason: null
    });
    expect(data.tail.find((e) => e.ts === '2026-12-20T10:00:04.000Z')).toMatchObject({
      kind: 'release',
      leaseId: 'z',
      rid: null,
      reason: null
    });
    expect(envelope.nextActions[0]).toContain('5 lease-kind events recorded');
  });
});

describe('(render) envelope with rate', () => {
  it('when --rate is passed on malformed events, should still print the rate block', async () => {
    // given: an open spawn whose detail omits the lease id
    // when:  the CLI runs with --rate in text mode
    // then:  the printed object carries the rate block with null lifetime stats
    writeRawEvents(SID, [
      {
        schemaVersion: 1,
        ts: '2026-12-20T10:00:01.000Z',
        sessionId: SID,
        category: 'lease',
        detail: { kind: 'spawn' }
      }
    ]);
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerLeaseMetricsCommand(program, io);
    await program.parseAsync(['lease-metrics', '--session', SID, '--rate', '--project', ws.path], {
      from: 'user'
    });
    const printed = JSON.parse(captured.stdout[0] ?? '{}') as {
      rate: {
        completedLifetimes: number;
        avgLifetimeMs: number | null;
        p99LifetimeMs: number | null;
      };
    };
    expect(printed.rate).toMatchObject({
      completedLifetimes: 0,
      avgLifetimeMs: null,
      p99LifetimeMs: null
    });
    expect(captured.stdout[1]).toContain('next:');
  });
});

describe('(integration) all-sessions path with missing details', () => {
  it('when --all-sessions reads a session with an empty detail, should aggregate without crashing', async () => {
    // given: one session whose lease event has an empty detail record
    // when:  the CLI runs with --all-sessions and --rate
    // then:  the aggregate envelope reports the session and a zero-lifetime rate
    writeRawEvents('sid-empty-detail', [
      {
        schemaVersion: 1,
        ts: '2026-12-20T10:00:00.000Z',
        sessionId: 'sid-empty-detail',
        category: 'lease',
        detail: {}
      }
    ]);
    const envelope = await runCli(['--all-sessions', '--rate']);
    const data = envelope.data as {
      mode: string;
      sessionCount: number;
      rate: { completedLifetimes: number };
    };
    expect(data.mode).toBe('all-sessions');
    expect(data.sessionCount).toBe(1);
    expect(data.rate.completedLifetimes).toBe(0);
  });
});

describe('(a11y) human-readable rate summary', () => {
  it('when --rate is passed without --json, should print the active and leaked summary line', async () => {
    // given: one spawned lease and one release with a numeric lease id
    // when:  the CLI runs with --rate in text mode
    // then:  the next action line reports zero active and zero leaked
    writeRawEvents(SID, [
      {
        schemaVersion: 1,
        ts: '2026-12-20T10:00:00.000Z',
        sessionId: SID,
        category: 'lease',
        detail: { kind: 'spawn', leaseId: 'a' }
      },
      {
        schemaVersion: 1,
        ts: '2026-12-20T10:00:01.000Z',
        sessionId: SID,
        category: 'lease',
        detail: { kind: 'release', leaseId: 'a' }
      }
    ]);
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerLeaseMetricsCommand(program, io);
    await program.parseAsync(['lease-metrics', '--session', SID, '--rate', '--project', ws.path], {
      from: 'user'
    });
    expect(captured.stdout.join('\n')).toContain('0 estimated active, 0 estimated leaked');
  });
});
