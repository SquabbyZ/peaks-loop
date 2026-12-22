// tests/unit/cli/commands/heartbeat-watch-command-action.test.ts
//
// `peaks heartbeat watch` CLI action: polling until max-ticks or terminal,
// interval failures, stale-threshold wiring, session.json resolution, output
// rendering, and failure envelopes. Pure helpers live in the sibling test file.
//
// Dimensions covered: integration, render, a11y. Behavior is omitted here
// because the pure parsing/snapshot behavior is asserted in the sibling file.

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
import { registerHeartbeatWatchCommand } from '../../../../src/cli/commands/heartbeat-watch-command.js';

declareDimensions(
  'tests/unit/cli/commands/heartbeat-watch-command-action.test.ts',
  ['integration', 'render', 'a11y'],
  [{ dim: 'behavior', reason: 'pure helpers are asserted in heartbeat-watch-command.test.ts' }]
);

const SID = 'sid-watch';
const BATCH = 'batch-watch';

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-heartbeat-watch-action-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function record(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: '4.1.0',
    createdAt: '2026-12-22T11:00:00.000Z',
    role: 'rd',
    requestId: 'req-1',
    sessionId: SID,
    prompt: 'watch test',
    toolCall: { name: 'Task', args: {} },
    batchId: BATCH,
    heartbeats: [],
    lastBeatAt: null,
    status: 'queued',
    ...overrides
  };
}

function writeRecordFile(filename: string, value: Record<string, unknown> | string): string {
  const dir = join(ws.path, '.peaks', '_sub_agents', SID);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, filename);
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value), 'utf8');
  return path;
}

function makeProgram(io: { stdout: (s: string) => void; stderr: (s: string) => void }): Command {
  const program = new Command();
  program.exitOverride();
  registerHeartbeatWatchCommand(program, io);
  return program;
}

async function runWatch(
  argv: readonly string[],
  parseJson = true
): Promise<{ lines: string[]; stdout: string[]; stderr: string[]; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  await makeProgram(io).parseAsync(['watch', ...argv], { from: 'user' });
  const lines = captured.stdout
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && parseJson)
    .map((s) => {
      try {
        return JSON.stringify(JSON.parse(s));
      } catch {
        return s;
      }
    });
  return {
    lines,
    stdout: captured.stdout,
    stderr: captured.stderr,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(integration) watch action', () => {
  it('when records are already terminal, should emit a single line and exit zero', async () => {
    // given: a done record for the watched batch
    // when:  the CLI runs with --json
    // then:  one JSON envelope is emitted with the done status line
    writeRecordFile('dispatch-done.json', record({ status: 'done' }));
    const { lines, exitCode } = await runWatch([
      '--batch-id',
      BATCH,
      '--session-id',
      SID,
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0] ?? '{}') as {
      ok: boolean;
      data: { line: string; summary: { total: number; done: number } };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.data.line).toContain('[peaks-heartbeat:batch-watch] swarm 1/1 done');
    expect(parsed.data.summary).toMatchObject({ total: 1, done: 1 });
  });

  it('when the session is resolved from session.json and cwd, should watch the bound session', async () => {
    // given: a done record plus a project session binding, and no --project/--session-id
    // when:  the CLI runs from within the workspace
    // then:  the binding resolves the session and the record is reported
    writeRecordFile('dispatch-done.json', record({ status: 'done' }));
    const file = join(ws.path, '.peaks', '_runtime', 'session.json');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      JSON.stringify({
        sessionId: SID,
        projectRoot: ws.path,
        createdAt: '2026-12-22T11:00:00.000Z'
      }),
      'utf8'
    );
    const { lines } = await runWatch(['--batch-id', BATCH, '--json']);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '{}').data.line).toContain('swarm 1/1 done');
  });

  it('when the first tick is not terminal, should poll until max-ticks is reached', async () => {
    // given: a running record and --max-ticks 2 at a 1ms interval
    // when:  the CLI runs with --json
    // then:  two JSON envelope lines are emitted
    writeRecordFile('dispatch-run.json', record({ status: 'running', lastBeatAt: null }));
    const { lines } = await runWatch([
      '--batch-id',
      BATCH,
      '--session-id',
      SID,
      '--project',
      ws.path,
      '--max-ticks',
      '2',
      '--interval-ms',
      '1',
      '--json'
    ]);
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      const parsed = JSON.parse(line) as { ok: boolean; data: { summary: { running: number } } };
      expect(parsed.ok).toBe(true);
      expect(parsed.data.summary.running).toBe(1);
    }
  });

  it('when the watch ends after a later tick turns terminal, should stop polling on that tick', async () => {
    // given: a running record that is rewritten to done after the first tick
    // when:  the CLI polls with --max-ticks 5 and a 50ms interval
    // then:  two lines are emitted and the second reports done
    const path = writeRecordFile('dispatch-run.json', record({ status: 'running' }));
    const { io, captured } = makeCapturedIo();
    const pending = makeProgram(io).parseAsync(
      [
        'watch',
        '--batch-id',
        BATCH,
        '--session-id',
        SID,
        '--project',
        ws.path,
        '--max-ticks',
        '5',
        '--interval-ms',
        '50',
        '--json'
      ],
      { from: 'user' }
    );
    await new Promise((resolve) => setTimeout(resolve, 15));
    writeFileSync(path, JSON.stringify(record({ status: 'done' })), 'utf8');
    await pending;
    expect(captured.stdout).toHaveLength(2);
    expect(captured.stdout[1]).toContain('swarm 1/1 done');
  });

  it('when a later tick fails to read records, should reject and report HEARTBEAT_WATCH_FAILED', async () => {
    // given: a running record rewritten to invalid JSON after the first tick
    // when:  the CLI polls with a 50ms interval
    // then:  the error envelope is printed and the exit code becomes 1
    const path = writeRecordFile('dispatch-run.json', record({ status: 'running' }));
    const { io, captured } = makeCapturedIo();
    const pending = makeProgram(io).parseAsync(
      [
        'watch',
        '--batch-id',
        BATCH,
        '--session-id',
        SID,
        '--project',
        ws.path,
        '--max-ticks',
        '5',
        '--interval-ms',
        '50',
        '--json'
      ],
      { from: 'user' }
    );
    await new Promise((resolve) => setTimeout(resolve, 15));
    writeFileSync(path, '{', 'utf8');
    await pending;
    expect(process.exitCode).toBe(1);
    expect(captured.stdout).toHaveLength(2);
    const failure = JSON.parse(captured.stdout[1] ?? '{}') as { ok: boolean; code: string };
    expect(failure).toMatchObject({ ok: false, code: 'HEARTBEAT_WATCH_FAILED' });
  });

  it('when --stale-threshold-ms is raised, should suppress the stale marker in the emitted line', async () => {
    // given: a record whose last beat is 400s before now and a 600s threshold
    // when:  the CLI runs with --stale-threshold-ms 600000
    // then:  the line has no stale marker and stale count is zero
    const oldBeat = new Date(Date.now() - 400_000).toISOString();
    writeRecordFile('dispatch-run.json', record({ status: 'running', lastBeatAt: oldBeat }));
    const { lines } = await runWatch([
      '--batch-id',
      BATCH,
      '--session-id',
      SID,
      '--project',
      ws.path,
      '--stale-threshold-ms',
      '600000',
      '--max-ticks',
      '2',
      '--interval-ms',
      '1',
      '--json'
    ]);
    const parsed = JSON.parse(lines[0] ?? '{}') as {
      data: { line: string; stale: { count: number; customThresholdSec: number } };
    };
    expect(parsed.data.line).not.toContain('⚠ stale');
    expect(parsed.data.stale).toMatchObject({ count: 0, customThresholdSec: 600 });
  });
});

describe('(render) output formats', () => {
  it('when --json is omitted, should print only the rendered status line', async () => {
    // given: a done record for the batch
    // when:  the CLI runs without --json
    // then:  stdout contains one status-line string and no JSON
    writeRecordFile('dispatch-done.json', record({ status: 'done' }));
    const { stdout, stderr } = await runWatch(
      ['--batch-id', BATCH, '--session-id', SID, '--project', ws.path],
      false
    );
    expect(stderr).toEqual([]);
    expect(stdout).toEqual(['[peaks-heartbeat:batch-watch] swarm 1/1 done\n']);
  });

  it('when --json is passed, should include records, line, summary, views and stale metadata', async () => {
    // given: a running record
    // when:  the CLI runs with --json and --max-ticks 1
    // then:  the envelope's data carries all snapshot fields
    writeRecordFile('dispatch-run.json', record({ status: 'running' }));
    const { lines } = await runWatch([
      '--batch-id',
      BATCH,
      '--session-id',
      SID,
      '--project',
      ws.path,
      '--max-ticks',
      '1',
      '--interval-ms',
      '1',
      '--json'
    ]);
    const first = JSON.parse(lines[0] ?? '{}') as {
      ok: boolean;
      data: { records: unknown[]; views: unknown[]; stale: { thresholdSec: number } };
    };
    expect(first.ok).toBe(true);
    expect(first.data.records).toHaveLength(1);
    expect(first.data.views).toHaveLength(1);
    expect(first.data.stale.thresholdSec).toBe(300);
  });
});

describe('(a11y) failure messages and exit codes', () => {
  it('when no session is bound, should emit a JSON failure naming the missing session', async () => {
    // given: no session file and no --session-id
    // when:  the CLI runs with --json
    // then:  it prints a failure envelope and sets exit code 1
    const { lines, exitCode } = await runWatch([
      '--batch-id',
      BATCH,
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    const failure = JSON.parse(lines[0] ?? '{}') as { ok: boolean; code: string; message: string };
    expect(failure).toMatchObject({
      ok: false,
      code: 'HEARTBEAT_WATCH_FAILED',
      message: 'no active session; pass --session-id'
    });
  });

  it('when --interval-ms is invalid, should write the failure to stderr and exit 1', async () => {
    // given: --interval-ms 0 without --json
    // when:  the CLI runs
    // then:  stderr names the flag and the exit code is 1
    const { stdout, stderr, exitCode } = await runWatch(
      ['--batch-id', BATCH, '--session-id', SID, '--project', ws.path, '--interval-ms', '0'],
      false
    );
    expect(exitCode).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr.join('\n')).toContain(
      'HEARTBEAT_WATCH_FAILED: --interval-ms must be a positive integer (got 0)'
    );
  });

  it('when --max-ticks or --stale-threshold-ms is invalid, should emit JSON failures', async () => {
    // given: invalid --max-ticks and --stale-threshold-ms values
    // when:  the CLI runs each with --json
    // then:  each failure names its own flag
    const badTicks = await runWatch([
      '--batch-id',
      BATCH,
      '--session-id',
      SID,
      '--project',
      ws.path,
      '--max-ticks',
      '0',
      '--json'
    ]);
    expect(JSON.parse(badTicks.lines[0] ?? '{}').message).toContain(
      '--max-ticks must be a positive integer (got 0)'
    );
    process.exitCode = 0;
    const badStale = await runWatch([
      '--batch-id',
      BATCH,
      '--session-id',
      SID,
      '--project',
      ws.path,
      '--stale-threshold-ms',
      '1.5',
      '--json'
    ]);
    expect(JSON.parse(badStale.lines[0] ?? '{}').message).toContain(
      '--stale-threshold-ms must be a positive integer (got 1.5)'
    );
  });

  it('when a record file is corrupt on first tick, should report HEARTBEAT_WATCH_FAILED', async () => {
    // given: a malformed dispatch record JSON in the session directory
    // when:  the CLI runs for the batch with --json
    // then:  it exits 1 with the parse error in the failure envelope
    writeRecordFile('dispatch-bad.json', '{');
    const { lines, exitCode } = await runWatch([
      '--batch-id',
      BATCH,
      '--session-id',
      SID,
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    const failure = JSON.parse(lines[0] ?? '{}') as { ok: boolean; code: string; message: string };
    expect(failure.ok).toBe(false);
    expect(failure.code).toBe('HEARTBEAT_WATCH_FAILED');
    expect(failure.message).toContain('Invalid dispatch record JSON');
  });
});
