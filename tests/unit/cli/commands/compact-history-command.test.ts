// tests/unit/cli/commands/compact-history-command.test.ts
//
// Branch coverage for `peaks compact history`: project resolution through
// --project and the cwd, explicit vs bound session ids, the missing / empty /
// populated history files, parse errors, window calibration and the failure
// catch. Every case goes through the registered Commander subcommand.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({ throwOnRoot: false }));

vi.mock('../../../../src/services/config/config-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/config/config-service.js')>();
  return {
    ...actual,
    resolveCanonicalProjectRoot: (path: string): string => {
      if (control.throwOnRoot) throw new Error('root boom');
      return actual.resolveCanonicalProjectRoot(path);
    }
  };
});

import { registerCompactHistoryCommand } from '../../../../src/cli/commands/compact-history-command.js';

declareDimensions('tests/unit/cli/commands/compact-history-command.test.ts', [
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

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;
let previousCwd: string;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  previousCwd = process.cwd();
  control.throwOnRoot = false;
});

afterEach(() => {
  process.chdir(previousCwd);
  process.exitCode = savedExitCode;
  control.throwOnRoot = false;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function makeProject(): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'peaks-compact-history-')));
  roots.push(root);
  return root;
}

function bindSession(root: string, sessionId: string): void {
  const runtime = join(root, '.peaks', '_runtime');
  mkdirSync(runtime, { recursive: true });
  writeFileSync(
    join(runtime, 'session.json'),
    JSON.stringify({ sessionId, projectRoot: resolve(root) }),
    'utf8'
  );
}

function writeHistory(root: string, sessionId: string, lines: readonly string[]): string {
  const dir = join(root, '.peaks', '_runtime', sessionId);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'compact-history.jsonl');
  writeFileSync(file, lines.join('\n'), 'utf8');
  return file;
}

function dispatchEvent(ts: string, beforeRatio: number): Record<string, unknown> {
  return {
    schemaVersion: 1,
    ts,
    target: 'main',
    mode: 'standard',
    ide: 'claude',
    pathway: 'auto',
    beforeRatio,
    redLine: false,
    ok: true,
    checkpointPath: 'checkpoint.json',
    dispatchMessage: 'compact now',
    windowTokens: 200000,
    windowSource: 'default',
    kind: 'dispatch'
  };
}

function observedEvent(ts: string, afterRatio: number): Record<string, unknown> {
  return {
    schemaVersion: 1,
    ts,
    target: 'main',
    mode: 'standard',
    ide: 'claude',
    pathway: 'auto',
    beforeRatio: 0.7,
    redLine: false,
    ok: true,
    checkpointPath: 'checkpoint.json',
    dispatchMessage: 'compact now',
    afterRatio,
    kind: 'observed'
  };
}

async function runHistory(args: readonly string[]): Promise<CapturedIo> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command('compact');
  program.exitOverride();
  registerCompactHistoryCommand(program, io);
  await program.parseAsync(['history', ...args], { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

async function withCwd<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  process.chdir(dir);
  try {
    return await fn();
  } finally {
    process.chdir(previousCwd);
  }
}

describe('(render) missing, empty and populated history envelopes', () => {
  it('when the history file is missing, should report zero compacts and the path', async () => {
    // given: a bound session whose runtime directory has no compact history
    // when: compact history runs in JSON mode through Commander
    // then: the ok envelope reports zero compacts and the missing-file message
    const root = makeProject();
    bindSession(root, 'sid-missing');
    const captured = await runHistory(['--project', root, '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('compact.history');
    expect(envelope.data).toMatchObject({
      sessionId: 'sid-missing',
      totalCompacts: 0,
      message: 'No compact-history.jsonl yet; auto-compact has not fired in this session.'
    });
    expect(String(envelope.data.historyPath)).toContain('compact-history.jsonl');
    expect(process.exitCode).toBe(0);
  });

  it('when the history file exists but is empty, should report the empty message', async () => {
    // given: a bound session with an empty compact-history.jsonl
    // when: compact history runs in JSON mode
    // then: the envelope distinguishes empty from missing and keeps process exit unchanged
    const root = makeProject();
    bindSession(root, 'sid-empty');
    writeHistory(root, 'sid-empty', ['']);
    const captured = await runHistory(['--project', root, '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({
      sessionId: 'sid-empty',
      totalCompacts: 0,
      message: 'compact-history.jsonl exists but is empty.'
    });
    expect(process.exitCode).toBe(0);
  });

  it('when the history holds valid and malformed rows, should summarize and calibrate the window', async () => {
    // given: a bound session whose history has a dispatch, an observed row and two bad rows
    // when: compact history runs in JSON mode
    // then: the summary, calibration pair and parse-error line numbers are reported
    const root = makeProject();
    bindSession(root, 'sid-ok');
    writeHistory(root, 'sid-ok', [
      JSON.stringify(dispatchEvent('2026-01-01T00:00:00.000Z', 0.8)),
      JSON.stringify(observedEvent('2026-01-01T01:00:00.000Z', 0.6)),
      'not json',
      JSON.stringify({ ts: 123 })
    ]);
    const captured = await runHistory(['--project', root, '--json']);
    const envelope = envelopeOf(captured);
    const data = envelope.data as {
      totalCompacts: number;
      lastTs: string;
      redLineCount: number;
      failedCount: number;
      events: unknown[];
      parseErrors: Array<{ line: number; raw: string }>;
      windowCalibration: {
        pairs: Array<{ measured: boolean; observedRatio: number; driftTokens: number }>;
        unmeasured: number;
        lastWindowTokens: number;
      };
    };
    expect(envelope.ok).toBe(true);
    expect(data.totalCompacts).toBe(2);
    expect(data.lastTs).toBe('2026-01-01T01:00:00.000Z');
    expect(data.redLineCount).toBe(0);
    expect(data.failedCount).toBe(0);
    expect(data.events).toHaveLength(2);
    expect(data.parseErrors.map((row) => row.line)).toEqual([3, 4]);
    expect(data.windowCalibration.unmeasured).toBe(0);
    expect(data.windowCalibration.lastWindowTokens).toBe(200000);
    expect(data.windowCalibration.pairs[0]).toMatchObject({
      measured: true,
      observedRatio: 0.6,
      driftTokens: -40000
    });
    expect(process.exitCode).toBe(0);
  });
});

describe('(behavior) project and session resolution', () => {
  it('when --session-id is passed explicitly, should use it without a binding', async () => {
    // given: an explicit session id and no session.json binding in the project
    // when: compact history runs with that override
    // then: the explicit id names the runtime directory and the missing file is reported
    const root = makeProject();
    writeHistory(root, 'explicit-sid', ['']);
    const captured = await runHistory([
      '--project',
      root,
      '--session-id',
      'explicit-sid',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.sessionId).toBe('explicit-sid');
    expect(envelope.data.message).toBe('compact-history.jsonl exists but is empty.');
  });

  it('when --project is omitted, should resolve the cwd marker root and bare cwd fallback', async () => {
    // given: a git-marked cwd and a bare cwd, each with a missing history file
    // when: compact history runs without --project in each directory
    // then: the reported history path sits under the resolved cwd root
    const marked = makeProject();
    mkdirSync(join(marked, '.git'));
    const markedCaptured = await withCwd(marked, () =>
      runHistory(['--session-id', 'sid-marked', '--json'])
    );
    const markedPath = String(envelopeOf(markedCaptured).data.historyPath).toLowerCase();
    expect(markedPath.startsWith(resolve(marked).toLowerCase())).toBe(true);

    process.exitCode = 0;
    const bare = makeProject();
    const bareCaptured = await withCwd(bare, () =>
      runHistory(['--session-id', 'sid-bare', '--json'])
    );
    const barePath = String(envelopeOf(bareCaptured).data.historyPath).toLowerCase();
    expect(barePath.startsWith(resolve(bare).toLowerCase())).toBe(true);
  });
});

describe('(a11y) session refusals and failure catch', () => {
  it('when no session is bound, should refuse NO_ACTIVE_SESSION in JSON and text modes', async () => {
    // given: a temp project with no session binding
    // when: compact history runs with JSON and then without it
    // then: both refuse with exit 1 and the hint names workspace init
    const root = makeProject();
    const jsonRun = await runHistory(['--project', root, '--json']);
    const envelope = envelopeOf(jsonRun);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'compact.history',
      code: 'NO_ACTIVE_SESSION'
    });
    expect(envelope.message).toContain('No active session bound.');
    expect(envelope.nextActions).toEqual([
      `peaks workspace init --project ${resolve(root)} --json`
    ]);
    expect(process.exitCode).toBe(1);

    process.exitCode = 0;
    const textRun = await runHistory(['--project', root]);
    expect(textRun.stdout).toEqual([]);
    expect(textRun.stderrText()).toContain('NO_ACTIVE_SESSION: No active session bound.');
    expect(process.exitCode).toBe(1);
  });

  it('when project root resolution throws, should report COMPACT_HISTORY_READ_FAILED', async () => {
    // given: resolveCanonicalProjectRoot throwing a plain Error
    // when: compact history runs with --project in JSON mode
    // then: the failure envelope carries the message and exit 1
    control.throwOnRoot = true;
    const captured = await runHistory(['--project', 'whatever', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'compact.history',
      code: 'COMPACT_HISTORY_READ_FAILED',
      message: 'root boom',
      data: {}
    });
    expect(envelope.nextActions).toEqual([
      'Verify the project path is readable and a session is bound'
    ]);
    expect(process.exitCode).toBe(1);
  });

  it('when project root resolution throws in text mode, should print the failure on stderr', async () => {
    // given: resolveCanonicalProjectRoot throwing and no --json flag
    // when: compact history runs through Commander
    // then: stdout stays empty and stderr carries the code and hint
    control.throwOnRoot = true;
    const captured = await runHistory(['--project', 'whatever']);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('COMPACT_HISTORY_READ_FAILED: root boom');
    expect(captured.stderrText()).toContain(
      '- Verify the project path is readable and a session is bound'
    );
    expect(process.exitCode).toBe(1);
  });
});
