// tests/unit/cli/commands/lease-metrics-commands.test.ts
//
// `peaks lease-metrics` CLI surface: pure rate/lifetime aggregation, session
// resolution, per-kind counts + 5-event tail, cross-session aggregation, the
// failure envelope, and text vs JSON rendering.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import {
  registerLeaseMetricsCommand,
  recomputeRate
} from '../../../../src/cli/commands/lease-metrics-commands.js';
import { readAllSessionLeaseEvents } from '../../../../src/cli/commands/lease-metrics-commands-support.js';
import type { ObservabilityEvent } from '../../../../src/services/observability/observability-service.js';

declareDimensions('tests/unit/cli/commands/lease-metrics-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

type TailEntry = {
  ts: string;
  kind: string;
  leaseId: string;
  rid: string | null;
  reason: string | null;
};

const T0 = '2026-12-20T10:00:00.000Z';
const SID = 'sid-lease-metrics';

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-lease-metrics-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function event(
  ts: string,
  detail: Record<string, unknown>,
  overrides: Partial<ObservabilityEvent> = {}
): ObservabilityEvent {
  return {
    schemaVersion: 1,
    ts,
    sessionId: SID,
    category: 'lease',
    detail,
    ...overrides
  } as ObservabilityEvent;
}

function writeEvents(sessionId: string, events: readonly ObservabilityEvent[]): void {
  const file = join(ws.path, '.peaks', '_runtime', sessionId, 'metrics', 'slices.jsonl');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
}

async function runCli(
  argv: readonly string[],
  withProject = true,
  parseJson = true
): Promise<{ envelope: Envelope; stdout: string[]; stderr: string[]; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerLeaseMetricsCommand(program, io);
  const full = withProject
    ? ['lease-metrics', ...argv, '--project', ws.path]
    : ['lease-metrics', ...argv];
  await program.parseAsync(full, { from: 'user' });
  return {
    envelope: parseJson ? (JSON.parse(captured.text()) as Envelope) : (null as unknown as Envelope),
    stdout: captured.stdout,
    stderr: captured.stderr,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(behavior) recomputeRate and single-session aggregation', () => {
  it('when events spawn and terminate leases, should compute counts, active, leaked, avg and p99', () => {
    // given: five spawns with release, gc, autoRelease, autoRelease-failed and one open lease
    // when:  recomputeRate aggregates the stream
    // then:  totals and lifetime statistics reflect the first-terminal pairing
    const events = [
      event('2026-12-20T10:00:00.000Z', { kind: 'spawn', leaseId: 'a' }),
      event('2026-12-20T10:00:01.000Z', { kind: 'release', leaseId: 'a' }),
      event('2026-12-20T10:00:01.000Z', { kind: 'spawn', leaseId: 'b' }),
      event('2026-12-20T10:00:03.000Z', { kind: 'gc', leaseId: 'b' }),
      event('2026-12-20T10:00:00.000Z', { kind: 'spawn', leaseId: 'c' }),
      event('2026-12-20T10:00:04.000Z', { kind: 'autoRelease', leaseId: 'c' }),
      event('2026-12-20T10:00:00.000Z', { kind: 'spawn', leaseId: 'd' }),
      event('2026-12-20T10:00:00.500Z', { kind: 'autoRelease-failed', leaseId: 'd' }),
      event('2026-12-20T10:00:00.000Z', { kind: 'spawn', leaseId: 'e' }),
      event('2026-12-20T10:00:00.000Z', { kind: 'renew', leaseId: 'e' })
    ];
    const rate = recomputeRate(events);
    expect(rate.totalSpawn).toBe(5);
    expect(rate.totalTerminal).toBe(3);
    expect(rate.estimatedActive).toBe(2);
    expect(rate.estimatedLeaked).toBe(1);
    expect(rate.completedLifetimes).toBe(4);
    expect(rate.avgLifetimeMs).toBe(1875);
    expect(rate.p99LifetimeMs).toBe(4000);
  });

  it('when a lease spawns or terminates twice, should use only the first spawn and terminal', () => {
    // given: duplicate spawn and second terminal events for the same lease id
    // when:  recomputeRate pairs the lifetimes
    // then:  the lifetime is measured from the first spawn to the first terminal
    const events = [
      event('2026-12-20T10:00:00.000Z', { kind: 'spawn', leaseId: 'dup' }),
      event('2026-12-20T10:00:02.000Z', { kind: 'spawn', leaseId: 'dup' }),
      event('2026-12-20T10:00:03.000Z', { kind: 'release', leaseId: 'dup' }),
      event('2026-12-20T10:00:05.000Z', { kind: 'gc', leaseId: 'dup' })
    ];
    const rate = recomputeRate(events);
    expect(rate.completedLifetimes).toBe(1);
    expect(rate.avgLifetimeMs).toBe(3000);
    expect(rate.p99LifetimeMs).toBe(3000);
  });

  it('when durations are negative or ids/kinds are malformed, should skip them safely', () => {
    // given: an event without detail, an unknown kind and a reversed lifetime
    // when:  recomputeRate runs
    // then:  no lifetime is counted and both lifetime stats are null
    const events = [
      { schemaVersion: 1, ts: T0, sessionId: SID, category: 'lease' },
      event('2026-12-20T10:00:00.000Z', { kind: 42 }),
      event('2026-12-20T10:00:05.000Z', { kind: 'spawn', leaseId: 'x' }),
      event('2026-12-20T10:00:01.000Z', { kind: 'release', leaseId: 'x' }),
      event('2026-12-20T10:00:02.000Z', { kind: 'release' })
    ] as unknown as ObservabilityEvent[];
    const rate = recomputeRate(events);
    expect(rate.totalSpawn).toBe(1);
    expect(rate.completedLifetimes).toBe(0);
    expect(rate.avgLifetimeMs).toBeNull();
    expect(rate.p99LifetimeMs).toBeNull();
  });

  it('when a session has lease and non-lease events, should count kinds and keep a 5-event tail', async () => {
    // given: six lease events plus one dispatch event in the session metrics stream
    // when:  the CLI runs for the session with --session
    // then:  counts ignore unknown kinds and the tail holds the five newest entries
    const events = [
      event('2026-12-20T10:00:01.000Z', { kind: 'spawn', leaseId: 'a', rid: 'r1' }),
      event('2026-12-20T10:00:02.000Z', { kind: 'renew', leaseId: 'a', reason: 'tick' }),
      event('2026-12-20T10:00:03.000Z', { kind: 'release', leaseId: 'a' }),
      event('2026-12-20T10:00:04.000Z', { kind: 'gc', leaseId: 'b' }),
      event('2026-12-20T10:00:05.000Z', { kind: 'mystery' }),
      event('2026-12-20T10:00:06.000Z', {}),
      event('2026-12-20T10:00:07.000Z', { kind: 'spawn' }, { category: 'dispatch' })
    ];
    writeEvents(SID, events);
    const { envelope } = await runCli(['--session', SID, '--json']);
    expect(envelope.ok).toBe(true);
    const data = envelope.data as {
      mode: string;
      sessionId: string;
      totalEvents: number;
      leaseEvents: number;
      counts: Record<string, number>;
      tail: TailEntry[];
    };
    expect(data.mode).toBe('single-session');
    expect(data.sessionId).toBe(SID);
    expect(data.totalEvents).toBe(7);
    expect(data.leaseEvents).toBe(6);
    expect(data.counts).toMatchObject({ spawn: 1, renew: 1, release: 1, gc: 1 });
    expect(data.tail).toHaveLength(5);
    expect(data.tail[0]?.ts).toBe('2026-12-20T10:00:06.000Z');
    expect(data.tail[0]).toMatchObject({ kind: 'unknown', leaseId: '', rid: null, reason: null });
    expect(data.tail[1]?.kind).toBe('mystery');
    expect(envelope.nextActions[1]).toContain('--rate / --all-sessions');
  });

  it('when --rate is passed, should attach the rate block to the single-session envelope', async () => {
    // given: one completed lease for the session
    // when:  the CLI runs with --rate
    // then:  data.rate is present and the hint reports active/leaked counts
    writeEvents(SID, [
      event('2026-12-20T10:00:00.000Z', { kind: 'spawn', leaseId: 'a' }),
      event('2026-12-20T10:00:02.000Z', { kind: 'release', leaseId: 'a' })
    ]);
    const { envelope } = await runCli(['--session', SID, '--rate', '--json']);
    const rate = (
      envelope.data as { rate: { estimatedActive: number; completedLifetimes: number } }
    ).rate;
    expect(rate.estimatedActive).toBe(0);
    expect(rate.completedLifetimes).toBe(1);
    expect(envelope.nextActions[1]).toContain('0 estimated active, 0 estimated leaked');
  });

  it('when --session is absent, should fall back to PEAKS_SESSION_ID', async () => {
    // given: events under a session named by the environment variable
    // when:  the CLI runs without --session
    // then:  the envelope reports that session id
    const envSid = 'sid-from-env';
    writeEvents(envSid, [
      event('2026-12-20T10:00:00.000Z', { kind: 'spawn' }, { sessionId: envSid })
    ]);
    withEnv('PEAKS_SESSION_ID', envSid);
    const { envelope } = await runCli(['--json']);
    expect((envelope.data as { sessionId: string }).sessionId).toBe(envSid);
    expect((envelope.data as { leaseEvents: number }).leaseEvents).toBe(1);
  });

  it('when only session.json exists, should resolve the session id from it', async () => {
    // given: a project session binding file naming the session
    // when:  the CLI runs with neither --session nor an env override
    // then:  the binding's session id is used
    const fileSid = 'sid-from-file';
    const file = join(ws.path, '.peaks', '_runtime', 'session.json');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ sessionId: fileSid }), 'utf8');
    writeEvents(fileSid, [
      event('2026-12-20T10:00:00.000Z', { kind: 'spawn' }, { sessionId: fileSid })
    ]);
    withEnv('PEAKS_SESSION_ID', undefined);
    const { envelope } = await runCli(['--json']);
    expect((envelope.data as { sessionId: string }).sessionId).toBe(fileSid);
  });

  it('when no session can be resolved, should use unknown-sid', async () => {
    // given: no session flag, env var or binding file
    // when:  the CLI runs
    // then:  the envelope falls back to the unknown-sid sentinel
    withEnv('PEAKS_SESSION_ID', undefined);
    const { envelope } = await runCli(['--json']);
    expect((envelope.data as { sessionId: string }).sessionId).toBe('unknown-sid');
    expect((envelope.data as { leaseEvents: number }).leaseEvents).toBe(0);
  });
});

describe('(render) output envelopes', () => {
  it('when --json is passed, should emit an ok envelope with command, warnings and nextActions', async () => {
    // given: an empty single-session read
    // when:  the CLI runs with --json
    // then:  the printed document is the full result envelope
    const { envelope, stdout } = await runCli(['--session', SID, '--json']);
    expect(stdout).toHaveLength(1);
    expect(envelope).toMatchObject({ ok: true, command: 'lease.metrics', warnings: [] });
    expect(envelope.nextActions).toHaveLength(2);
  });

  it('when --json is omitted, should print pretty data followed by next action hints', async () => {
    // given: one lease event in the session
    // when:  the CLI runs without --json
    // then:  stdout contains the data object JSON and a next: line
    writeEvents(SID, [event('2026-12-20T10:00:00.000Z', { kind: 'spawn', leaseId: 'a' })]);
    const { stdout, stderr } = await runCli(['--session', SID], true, false);
    expect(JSON.parse(stdout[0] ?? '{}')).toMatchObject({ mode: 'single-session', leaseEvents: 1 });
    expect(stdout[1]).toContain('next:');
    expect(stderr).toEqual([]);
  });
});

describe('(integration) cross-session aggregation and filesystem errors', () => {
  it('when the runtime directory is missing, should return no sessions', () => {
    // given: a workspace without .peaks/_runtime
    // when:  readAllSessionLeaseEvents is called
    // then:  it reports an empty session list and zero missing sessions
    expect(readAllSessionLeaseEvents(ws.path)).toEqual({ sessions: [], missingSessions: 0 });
  });

  it('when the runtime path is a file, should tolerate readdir failure', () => {
    // given: a regular file at .peaks/_runtime
    // when:  readAllSessionLeaseEvents enumerates sessions
    // then:  it returns an empty session list instead of throwing
    const runtime = join(ws.path, '.peaks', '_runtime');
    mkdirSync(dirname(runtime), { recursive: true });
    writeFileSync(runtime, 'not a directory', 'utf8');
    expect(readAllSessionLeaseEvents(ws.path)).toEqual({ sessions: [], missingSessions: 0 });
  });

  it('when --all-sessions is passed, should aggregate valid sessions and count missing ones', async () => {
    // given: two sessions with lease events, a non-dir entry, a session with no lease events and a bad session
    // when:  the CLI runs with --all-sessions --rate
    // then:  only lease-bearing sessions are reported and missingSessions counts the rest
    writeEvents('sid-a', [
      event('2026-12-20T10:00:00.000Z', { kind: 'spawn', leaseId: 'a' }, { sessionId: 'sid-a' }),
      event('2026-12-20T10:00:01.000Z', { kind: 'release', leaseId: 'a' }, { sessionId: 'sid-a' })
    ]);
    writeEvents('sid-b', [
      event('2026-12-20T10:00:02.000Z', { kind: 'spawn', leaseId: 'b' }, { sessionId: 'sid-b' })
    ]);
    writeEvents('sid-empty', [
      event('2026-12-20T10:00:03.000Z', {}, { sessionId: 'sid-empty', category: 'dispatch' })
    ]);
    const runtime = join(ws.path, '.peaks', '_runtime');
    writeFileSync(join(runtime, 'stray-file'), 'x', 'utf8');
    mkdirSync(join(runtime, 'sid-bad', 'metrics', 'slices.jsonl'), { recursive: true });
    const { envelope } = await runCli(['--all-sessions', '--rate', '--json']);
    const data = envelope.data as {
      mode: string;
      sessionCount: number;
      missingSessions: number;
      sessions: Array<{ sessionId: string; leaseEvents: number }>;
      totalEvents: number;
      counts: Record<string, number>;
      rate: { totalSpawn: number };
    };
    expect(data.mode).toBe('all-sessions');
    expect(data.sessionCount).toBe(2);
    expect(data.missingSessions).toBe(2);
    expect(data.sessions.map((s) => s.sessionId).sort()).toEqual(['sid-a', 'sid-b']);
    expect(data.totalEvents).toBe(3);
    expect(data.counts).toMatchObject({ spawn: 2, release: 1 });
    expect(data.rate.totalSpawn).toBe(2);
    expect(envelope.nextActions[0]).toContain('2 session(s) reported');
    expect(envelope.nextActions[1]).toContain('estimated active');
  });

  it('when --all-sessions is passed without --rate, should advertise the rate flag', async () => {
    // given: no sessions with lease events
    // when:  the CLI runs with --all-sessions only
    // then:  the envelope has no rate block and tells the caller to pass --rate
    const { envelope } = await runCli(['--all-sessions', '--json']);
    const data = envelope.data as Record<string, unknown>;
    expect(data['mode']).toBe('all-sessions');
    expect(data['rate']).toBeUndefined();
    expect(envelope.nextActions[1]).toContain('Pass --rate');
  });

  it('when --project is omitted, should resolve the project root from cwd', async () => {
    // given: the current temp workspace holds the session metrics
    // when:  the CLI runs without --project
    // then:  the envelope reports the resolved project root and reads the events
    writeEvents(SID, [event('2026-12-20T10:00:00.000Z', { kind: 'spawn', leaseId: 'a' })]);
    const { envelope } = await runCli(['--session', SID, '--json'], false);
    const data = envelope.data as { projectRoot: string; leaseEvents: number };
    expect(data.projectRoot.replace(/\\/g, '/')).toBe(ws.path.replace(/\\/g, '/'));
    expect(data.leaseEvents).toBe(1);
  });

  it('when no project marker exists, should fall back to the current working directory', async () => {
    // given: a workspace with no .peaks marker or config
    // when:  the CLI runs without --project
    // then:  process.cwd() is used as the project root
    const { envelope } = await runCli(['--session', SID, '--json'], false);
    const data = envelope.data as { projectRoot: string; leaseEvents: number };
    expect(data.projectRoot.replace(/\\/g, '/')).toBe(ws.path.replace(/\\/g, '/'));
    expect(data.leaseEvents).toBe(0);
  });

  it('when reading the session metrics fails, should exit 1 with METRICS_READ_FAILED', async () => {
    // given: slices.jsonl is a directory so reading it throws
    // when:  the CLI runs for that session with --json
    // then:  the failure envelope sets exit 1 and carries recovery actions
    mkdirSync(join(ws.path, '.peaks', '_runtime', SID, 'metrics', 'slices.jsonl'), {
      recursive: true
    });
    const { envelope, exitCode } = await runCli(['--session', SID, '--json']);
    expect(exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('METRICS_READ_FAILED');
    expect(envelope.data).toMatchObject({ sessionId: SID });
    expect(envelope.nextActions).toHaveLength(2);
  });
});

describe('(a11y) error messages and exit codes', () => {
  it('when a read fails without --json, should write the code, message and actions to stderr', async () => {
    // given: slices.jsonl is a directory so reading it throws
    // when:  the CLI runs without --json
    // then:  stderr names the failure code and the recovery commands
    mkdirSync(join(ws.path, '.peaks', '_runtime', SID, 'metrics', 'slices.jsonl'), {
      recursive: true
    });
    const { stdout, stderr, exitCode } = await runCli(['--session', SID], true, false);
    expect(exitCode).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr[0]).toContain('METRICS_READ_FAILED:');
    expect(stderr.join('\n')).toContain('- Verify the project root + session id are correct.');
  });
});
