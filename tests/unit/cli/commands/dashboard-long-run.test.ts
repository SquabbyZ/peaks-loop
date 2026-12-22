// tests/unit/cli/commands/dashboard-long-run.test.ts
//
// `peaks dashboard long-run`: --since parsing/capping, boundary labels,
// session resolution (flag / canonical binding / none), 24h-state snapshot
// indicators, slice counting, checkpoint age, JSON vs pretty output and the
// INVALID_SINCE / NO_ACTIVE_SESSION / LONG_RUN_READ_FAILED failures.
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

declareDimensions('tests/unit/cli/commands/dashboard-long-run.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

import {
  DASHBOARD_LONG_RUN_CONSTANTS,
  __test__,
  registerDashboardLongRunCommand
} from '../../../../src/cli/commands/dashboard-long-run.js';
import {
  emptyAttempts,
  emptySnapshot,
  write24hState,
  type State24hSnapshot
} from '../../../../src/services/24h-mode/index.js';

const { parseSince, boundaryLabel } = __test__;

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-dashboard-long-run-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

async function runCli(
  args: readonly string[],
  parseJson = true
): Promise<{
  envelope: Record<string, unknown>;
  stdout: string[];
  stderr: string[];
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.name('dashboard');
  program.exitOverride();
  registerDashboardLongRunCommand(program, io);
  await program.parseAsync(['long-run', ...args], { from: 'user' });
  const last = captured.stdout[captured.stdout.length - 1] ?? '{}';
  return {
    envelope: parseJson ? (JSON.parse(last) as Record<string, unknown>) : {},
    stdout: captured.stdout,
    stderr: captured.stderr,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function sessionDir(sid: string): string {
  return join(ws.path, '.peaks', '_runtime', sid);
}

function state(overrides: Partial<State24hSnapshot> = {}): State24hSnapshot {
  return { ...emptySnapshot(new Date()), ...overrides };
}

function writeSlices(sid: string, body: string): void {
  const file = join(sessionDir(sid), 'metrics', 'slices.jsonl');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body, 'utf8');
}

function writeSessionBinding(sid: string): void {
  const file = join(ws.path, '.peaks', '_runtime', 'session.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ sessionId: sid, projectRoot: ws.path }), 'utf8');
}

describe('(behavior) since parsing and boundary labels', () => {
  it('when --since is missing or empty, should return the required error', () => {
    // given: undefined and empty-string durations
    // when: parseSince runs
    // then: both fail with the --since-required error
    expect(parseSince(undefined)).toEqual({
      ok: false,
      error: '--since is required (e.g. 24h, 8h, 30m)'
    });
    expect(parseSince('')).toEqual({
      ok: false,
      error: '--since is required (e.g. 24h, 8h, 30m)'
    });
  });

  it('when --since does not match the duration pattern, should name the input', () => {
    // given: malformed durations missing a unit or using an unknown unit
    // when: parseSince runs
    // then: each rejects with the pattern error naming the raw value
    expect(parseSince('abc')).toEqual({
      ok: false,
      error: '--since must match <n><s|m|h|d> (got abc)'
    });
    expect(parseSince('24')).toEqual({
      ok: false,
      error: '--since must match <n><s|m|h|d> (got 24)'
    });
    expect(parseSince('-1h')).toEqual({
      ok: false,
      error: '--since must match <n><s|m|h|d> (got -1h)'
    });
  });

  it('when the numeric value overflows to Infinity, should reject as non-finite', () => {
    // given: a very long digit string whose Number value is Infinity
    // when: parseSince runs
    // then: the non-negative-integer error is returned
    const raw = `${'9'.repeat(400)}h`;
    const result = parseSince(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('--since must be a non-negative integer');
  });

  it('when a valid duration has each unit, should convert it to milliseconds', () => {
    // given: durations in seconds, minutes, hours and days
    // when: parseSince runs
    // then: each converts with the matching unit multiplier
    expect(parseSince('30s')).toEqual({ ok: true, ms: 30_000 });
    expect(parseSince('30m')).toEqual({ ok: true, ms: 1_800_000 });
    expect(parseSince('8h')).toEqual({ ok: true, ms: 28_800_000 });
    expect(parseSince('1d')).toEqual({ ok: true, ms: 86_400_000 });
    expect(parseSince('30M')).toEqual({ ok: true, ms: 1_800_000 });
  });

  it('when a duration exceeds 24 hours, should cap it at the window cap', () => {
    // given: a two-day duration and a 25-hour duration
    // when: parseSince runs
    // then: both collapse to the 24h window cap
    expect(DASHBOARD_LONG_RUN_CONSTANTS.WINDOW_CAP_HOURS).toBe(24);
    expect(parseSince('2d')).toEqual({
      ok: true,
      ms: DASHBOARD_LONG_RUN_CONSTANTS.WINDOW_CAP_MS
    });
    expect(parseSince('25h')).toEqual({
      ok: true,
      ms: DASHBOARD_LONG_RUN_CONSTANTS.WINDOW_CAP_MS
    });
  });

  it('when the duration is zero in any unit, should label the window empty', () => {
    // given: the four zero-duration spellings
    // when: boundaryLabel runs
    // then: each reports the empty key with the empty-window message
    for (const raw of ['0h', '0m', '0s', '0d']) {
      expect(boundaryLabel(raw)).toEqual({
        key: 'empty',
        message: 'since=0 produces an empty window'
      });
    }
  });

  it('when a duration is unparseable, should label it unparseable as valid', () => {
    // given: an unknown duration token
    // when: boundaryLabel runs
    // then: the key is valid and the message says unparseable
    expect(boundaryLabel('forever')).toEqual({ key: 'valid', message: 'unparseable' });
  });

  it('when a duration exceeds the cap across units, should label it cap', () => {
    // given: over-cap durations expressed in days, hours, minutes and seconds
    // when: boundaryLabel runs
    // then: each returns the cap key
    for (const raw of ['2d', '25h', '1441m', '86401s']) {
      expect(boundaryLabel(raw).key).toBe('cap');
    }
  });

  it('when a duration fits within the cap, should label it within window', () => {
    // given: sub-cap durations expressed in each unit
    // when: boundaryLabel runs
    // then: each returns the valid key with the within-window message
    for (const raw of ['1d', '24h', '1m', '1s']) {
      expect(boundaryLabel(raw)).toEqual({ key: 'valid', message: 'within window' });
    }
  });
});

describe('(integration) session resolution and state assembly', () => {
  it('when an explicit --session-id carries 24h state and slices, should compute indicators', async () => {
    // given: a session with a 24h snapshot, attempts and two non-empty slices
    // when: the CLI runs with --session-id and --json
    // then: dispatch and indicator counts are derived from the files
    const sid = 'sid-indicators';
    const snap = state({
      state: '24H_ACTIVE',
      enteredAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      autoCompactCount: 2,
      monotonicGuards: 3,
      checkpoints: 5,
      attempts: { ...emptyAttempts(), blocker_3_consecutive_slices: 2 },
      lastCheckpointAt: new Date(Date.now() - 5000).toISOString()
    });
    write24hState(ws.path, sid, snap);
    writeSlices(sid, '{"a":1}\n\n{"b":2}\n');
    const { envelope, exitCode } = await runCli([
      '--project',
      ws.path,
      '--session-id',
      sid,
      '--since',
      '25h',
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope['ok']).toBe(true);
    const data = envelope['data'] as {
      sessionId: string;
      since: string;
      sinceMs: number;
      sinceCapped: boolean;
      boundary: string;
      snapshot: { state: string; lastCheckpointAt: string | null };
      indicators: Record<string, unknown>;
      checkpointAgeMs: number;
    };
    expect(data.sessionId).toBe(sid);
    expect(data.since).toBe('25h');
    expect(data.sinceMs).toBe(DASHBOARD_LONG_RUN_CONSTANTS.WINDOW_CAP_MS);
    expect(data.sinceCapped).toBe(true);
    expect(data.boundary).toBe('cap');
    expect(data.snapshot.state).toBe('24H_ACTIVE');
    expect(data.indicators).toMatchObject({
      dispatchCount: 2,
      autoCompactCount: 2,
      monotonicTriggerCount: 3,
      subAgentFailureCount: 2,
      checkpointFrequency: 2
    });
    expect(data.checkpointAgeMs).toBeGreaterThanOrEqual(4000);
  });

  it('when no --session-id is given, should resolve the canonical session binding', async () => {
    // given: a canonical session.json binding and an empty 24h state
    // when: the CLI runs without --session-id
    // then: the binding session id is used and empty snapshot yields null frequency
    const sid = 'sid-canonical';
    writeSessionBinding(sid);
    write24hState(ws.path, sid, state());
    const { envelope, exitCode } = await runCli(['--project', ws.path, '--since', '24h', '--json']);
    expect(exitCode).toBe(0);
    const data = envelope['data'] as {
      sessionId: string;
      sinceCapped: boolean;
      boundary: string;
      indicators: Record<string, unknown>;
      checkpointAgeMs: number | null;
    };
    expect(data.sessionId).toBe(sid);
    expect(data.sinceCapped).toBe(false);
    expect(data.boundary).toBe('valid');
    expect(data.indicators).toMatchObject({
      dispatchCount: 0,
      checkpointFrequency: null,
      subAgentFailureCount: 0
    });
    expect(data.checkpointAgeMs).toBeNull();
  });

  it('when slices.jsonl is a directory, should tolerate the read failure as zero slices', async () => {
    // given: a session whose metrics/slices.jsonl path is a directory
    // when: the CLI runs for that session
    // then: dispatchCount is zero and the run still succeeds
    const sid = 'sid-dir-slices';
    write24hState(ws.path, sid, state());
    mkdirSync(join(sessionDir(sid), 'metrics', 'slices.jsonl'), { recursive: true });
    const { envelope } = await runCli([
      '--project',
      ws.path,
      '--session-id',
      sid,
      '--since',
      '1h',
      '--json'
    ]);
    const data = envelope['data'] as { indicators: { dispatchCount: number } };
    expect(data.indicators.dispatchCount).toBe(0);
  });

  it('when lastCheckpointAt is unparseable, should report a null checkpoint age', async () => {
    // given: a snapshot with a non-ISO lastCheckpointAt string
    // when: the CLI runs
    // then: the checkpoint age is null and the payload still succeeds
    const sid = 'sid-bad-checkpoint';
    write24hState(ws.path, sid, state({ lastCheckpointAt: 'not-a-date', checkpoints: 3 }));
    const { envelope } = await runCli([
      '--project',
      ws.path,
      '--session-id',
      sid,
      '--since',
      '1h',
      '--json'
    ]);
    const data = envelope['data'] as {
      checkpointAgeMs: number | null;
      indicators: { checkpointFrequency: number | null };
    };
    expect(data.checkpointAgeMs).toBeNull();
    expect(data.indicators.checkpointFrequency).not.toBeNull();
  });

  it('when enteredAt is in the future, should floor checkpoint frequency at one minute', async () => {
    // given: a future enteredAt timestamp with checkpoints present
    // when: the CLI computes indicators
    // then: checkpointFrequency is floored to 1
    const sid = 'sid-future';
    write24hState(
      ws.path,
      sid,
      state({
        enteredAt: new Date(Date.now() + 60 * 60_000).toISOString(),
        checkpoints: 3
      })
    );
    const { envelope } = await runCli([
      '--project',
      ws.path,
      '--session-id',
      sid,
      '--since',
      '1h',
      '--json'
    ]);
    const data = envelope['data'] as { indicators: { checkpointFrequency: number | null } };
    expect(data.indicators.checkpointFrequency).toBe(1);
  });
});

describe('(render) JSON and pretty output shapes', () => {
  it('when --project is omitted, should resolve the project root from cwd', async () => {
    // given: a session under the current temp workspace with no --project flag
    // when: the CLI runs with --session-id, --since and --json
    // then: the state is read from the cwd project root and the run succeeds
    const sid = 'sid-cwd';
    write24hState(ws.path, sid, state());
    const { envelope, exitCode } = await runCli(['--session-id', sid, '--since', '1h', '--json']);
    expect(exitCode).toBe(0);
    expect((envelope['data'] as { sessionId: string }).sessionId).toBe(sid);
  });

  it('when --json is omitted, should print only the pretty data object', async () => {
    // given: a session with an empty snapshot
    // when: the CLI runs without --json
    // then: stdout is pretty JSON of data without the ok wrapper
    const sid = 'sid-pretty';
    write24hState(ws.path, sid, state());
    const { stdout, stderr, exitCode } = await runCli(
      ['--project', ws.path, '--session-id', sid, '--since', '30m'],
      false
    );
    expect(exitCode).toBe(0);
    expect(stderr).toEqual([]);
    expect(stdout).toHaveLength(1);
    const parsed = JSON.parse(stdout[0] ?? '{}') as Record<string, unknown>;
    expect(parsed['sessionId']).toBe(sid);
    expect(parsed['since']).toBe('30m');
    expect(parsed['ok']).toBeUndefined();
  });
});

describe('(a11y) error envelopes and exit codes', () => {
  it('when --since is invalid with --json, should emit INVALID_SINCE and exit 1', async () => {
    // given: a session id but an unparseable --since value
    // when: the CLI runs with --json
    // then: the payload is an INVALID_SINCE error and the exit code is 1
    const { envelope, exitCode } = await runCli([
      '--project',
      ws.path,
      '--session-id',
      'sid-1',
      '--since',
      'bogus',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toEqual({
      ok: false,
      code: 'INVALID_SINCE',
      message: '--since must match <n><s|m|h|d> (got bogus)'
    });
  });

  it('when --since is invalid without --json, should print the message and exit 1', async () => {
    // given: no --since option and no --json
    // when: the CLI runs
    // then: stdout carries the required message and the exit code is 1
    const { stdout, exitCode } = await runCli(['--project', ws.path], false);
    expect(exitCode).toBe(1);
    expect(stdout[0]).toContain('--since is required (e.g. 24h, 8h, 30m)');
  });

  it('when no session resolves, should emit NO_ACTIVE_SESSION without a trailing newline', async () => {
    // given: no --session-id and no canonical session binding
    // when: the CLI runs with --json and then without it
    // then: the JSON failure has no extra newline and text starts with the code
    const jsonRun = await runCli(['--project', ws.path, '--since', '1h', '--json']);
    expect(jsonRun.exitCode).toBe(1);
    expect(jsonRun.stdout[0]).toBe(
      JSON.stringify({
        ok: false,
        code: 'NO_ACTIVE_SESSION',
        message: 'no --session-id and no canonical binding'
      })
    );
    const textRun = await runCli(['--project', ws.path, '--since', '1h'], false);
    expect(textRun.exitCode).toBe(1);
    expect(textRun.stdout[0]).toBe('NO_ACTIVE_SESSION: no --session-id and no canonical binding\n');
  });

  it('when reading 24h state throws, should emit LONG_RUN_READ_FAILED and exit 1', async () => {
    // given: a corrupt 24h-state.json file for the session
    // when: the CLI runs with --json and without it
    // then: both emit LONG_RUN_READ_FAILED and exit 1
    const sid = 'sid-corrupt';
    const file = join(sessionDir(sid), '24h-state.json');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '{corrupt', 'utf8');
    const jsonRun = await runCli([
      '--project',
      ws.path,
      '--session-id',
      sid,
      '--since',
      '1h',
      '--json'
    ]);
    expect(jsonRun.exitCode).toBe(1);
    expect(jsonRun.envelope).toMatchObject({ ok: false, code: 'LONG_RUN_READ_FAILED' });
    const textRun = await runCli(
      ['--project', ws.path, '--session-id', sid, '--since', '1h'],
      false
    );
    expect(textRun.exitCode).toBe(1);
    expect(textRun.stdout[0]).toContain('LONG_RUN_READ_FAILED:');
  });

  it('when the session id is a traversal value, should fail with LONG_RUN_READ_FAILED', async () => {
    // given: a --session-id containing a path separator
    // when: the CLI runs with --json
    // then: the invalid session id throws and is reported as LONG_RUN_READ_FAILED
    const { envelope, exitCode } = await runCli([
      '--project',
      ws.path,
      '--session-id',
      '../escape',
      '--since',
      '1h',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'LONG_RUN_READ_FAILED' });
    expect(String(envelope['message'])).toContain('Invalid session id');
  });
});
