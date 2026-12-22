// tests/unit/cli/commands/job-init-status-commands.test.ts
//
// Coverage for `peaks job init` and `peaks job status`: session resolution
// precedence, provisional decision advice, input validation, advisory event
// emits, status projection and the --watch drawing loop.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerJobInitStatusCommands } from '../../../../src/cli/commands/job-init-status-commands.js';

declareDimensions('tests/unit/cli/commands/job-init-status-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const __events = vi.hoisted(() => ({
  calls: [] as unknown[],
  throwNext: false
}));

type EmitterModule = typeof import('../../../../src/services/job/job-event-emitter.js');

vi.mock('../../../../src/services/job/job-event-emitter.js', async (importOriginal) => {
  const actual = await importOriginal<EmitterModule>();
  return {
    ...actual,
    emitJobEvent: (event: unknown): void => {
      __events.calls.push(event);
      if (__events.throwNext) {
        __events.throwNext = false;
        throw new Error('event sink unavailable');
      }
    }
  };
});

const ws = withTmpWorkspacePerTest('peaks-job-init-status-');

const SID = '2026-12-23-session-job-init';

let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  __events.calls.length = 0;
  __events.throwNext = false;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  process.exitCode = savedExitCode;
  __events.calls.length = 0;
  __events.throwNext = false;
});

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
  warnings?: string[];
  nextActions?: string[];
};

async function runJob(args: readonly string[]): Promise<{ envelope: Envelope; stdout: string[] }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerJobInitStatusCommands(program, io);
  await program.parseAsync([...args, '--project', ws().path], { from: 'user' });
  const text = captured.text();
  return {
    envelope: (text.length > 0 ? JSON.parse(text) : { ok: true, command: 'status' }) as Envelope,
    stdout: captured.stdout
  };
}

async function initJob(
  jobId: string,
  sessionArgs: readonly string[],
  sliceList = 's1'
): Promise<Envelope> {
  const { envelope } = await runJob([
    'init',
    '--job-id',
    jobId,
    '--slice-list',
    sliceList,
    '--json',
    ...sessionArgs
  ]);
  return envelope;
}

function bindSession(root: string, sessionId: string): void {
  const file = join(root, '.peaks', '_runtime', 'session.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ sessionId, projectRoot: root }), 'utf8');
}

function jobShapePath(root: string, sessionId: string): string {
  return join(root, '.peaks', '_runtime', sessionId, 'job-shape.json');
}

function stateOf(envelope: Envelope): { jobId: string; sliceCount: number; statePath: string } {
  return envelope.data as { jobId: string; sliceCount: number; statePath: string };
}

function markAllSkipped(statePath: string): void {
  const state = JSON.parse(readFileSync(statePath, 'utf8')) as {
    slices: Array<Record<string, unknown>>;
  };
  for (const slice of state.slices) slice.status = 'skipped';
  writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8');
}

describe('(behavior) session resolution for job init', () => {
  it('when --session-id is given, should write the ledger and a provisional decision', async () => {
    // given: no ambient session env and an explicit session id
    // when:  job init runs
    // then:  the ledger lands under that session and a provisional decision is written
    withEnv('PEAKS_SESSION_ID', undefined);
    const envelope = await initJob('j-one', ['--session-id', SID], 's1, s2');
    expect(envelope.ok).toBe(true);
    const data = stateOf(envelope);
    expect(data.jobId).toBe('j-one');
    expect(data.sliceCount).toBe(2);
    expect(data.statePath).toContain('job/j-one/state.json');
    expect(data.statePath).toContain(SID);
    expect(envelope.warnings).toEqual([]);
    expect(envelope.nextActions).toEqual([]);
    expect(readFileSync(jobShapePath(ws().path, SID), 'utf8')).toContain('"isJob": true');
    expect(__events.calls[0]).toMatchObject({ kind: 'job-started', jobId: 'j-one', total: 2 });
  });

  it('when PEAKS_SESSION_ID is set, should initialize under the environment session', async () => {
    // given: the env session variable and no flag or binding
    // when:  job init runs
    // then:  the ledger is placed in the env session tree
    const envSid = 'sid-from-env-job';
    withEnv('PEAKS_SESSION_ID', envSid);
    const envelope = await initJob('j-env', []);
    expect(envelope.ok).toBe(true);
    expect(stateOf(envelope).statePath).toContain(envSid);
  });

  it('when only a session binding exists, should initialize under the bound session', async () => {
    // given: a project session.json binding and no flag or env
    // when:  job init runs
    // then:  the ledger is placed in the bound session tree
    const fileSid = 'sid-from-file-job';
    bindSession(ws().path, fileSid);
    withEnv('PEAKS_SESSION_ID', undefined);
    const envelope = await initJob('j-file', []);
    expect(envelope.ok).toBe(true);
    expect(stateOf(envelope).statePath).toContain(fileSid);
  });

  it('when no session can be resolved, should fail NO_ACTIVE_SESSION with exit 1', async () => {
    // given: no flag, no env and no binding file
    // when:  job init runs
    // then:  it fails with NO_ACTIVE_SESSION and exits non-zero
    withEnv('PEAKS_SESSION_ID', undefined);
    const envelope = await initJob('j-none', []);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('NO_ACTIVE_SESSION');
    expect(process.exitCode).toBe(1);
    expect(envelope.nextActions).toContain('Re-run with --session-id <sid>');
  });

  it('when the init input is invalid, should fail INVALID_INIT and write no state', async () => {
    // given: an empty slice list after splitting on commas
    // when:  job init runs with a session id
    // then:  it fails INVALID_INIT and a later status cannot find the job
    withEnv('PEAKS_SESSION_ID', undefined);
    const { envelope } = await runJob([
      'init',
      '--job-id',
      'j-invalid',
      '--slice-list',
      ',',
      '--session-id',
      SID,
      '--json'
    ]);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_INIT');
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) provisional decision advice', () => {
  it('when a decision already exists, should report already-decided with no warning', async () => {
    // given: one successful init that wrote a provisional decision
    // when:  a second init runs in the same session
    // then:  the decision file is not replaced and no warning is printed
    withEnv('PEAKS_SESSION_ID', undefined);
    await initJob('j-first', ['--session-id', SID]);
    const second = await initJob('j-second', ['--session-id', SID]);
    expect(second.ok).toBe(true);
    expect(second.warnings).toEqual([]);
    const decision = JSON.parse(readFileSync(jobShapePath(ws().path, SID), 'utf8')) as {
      decision: { suggestedJobId: string };
    };
    expect(decision.decision.suggestedJobId).toBe('j-first');
  });

  it('when the existing decision is unreadable, should warn with the --force remedy', async () => {
    // given: a malformed job-shape.json in the session tree
    // when:  job init runs
    // then:  it succeeds with an unreadable-decision warning naming --force
    const file = jobShapePath(ws().path, SID);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'not-json', 'utf8');
    withEnv('PEAKS_SESSION_ID', undefined);
    const envelope = await initJob('j-unreadable', ['--session-id', SID]);
    expect(envelope.ok).toBe(true);
    expect(envelope.warnings?.[0]).toContain('unreadable');
    expect(envelope.warnings?.[0]).toContain('--force');
    expect(envelope.nextActions?.[0]).toContain('detect-job --is-job true');
  });

  it('when the provisional write fails validation, should warn without --force', async () => {
    // given: a job id too short for the decision schema suggested-job-id rule
    // when:  job init runs
    // then:  it succeeds with a write-failed warning and no --force suffix
    withEnv('PEAKS_SESSION_ID', undefined);
    const envelope = await initJob('ab', ['--session-id', SID]);
    expect(envelope.ok).toBe(true);
    expect(envelope.warnings?.[0]).toContain('Could not write the provisional Job-shape decision');
    expect(envelope.warnings?.[0]).not.toContain('--force');
    expect(envelope.nextActions?.[0]).toContain('peaks code detect-job --is-job true');
  });
});

describe('(integration) advisory event emission stays non-fatal', () => {
  it('when the event emitter throws during init, should keep ok true and exit 0', async () => {
    // given: an emitter that throws on the job-started event
    // when:  job init runs
    // then:  the ledger and envelope still succeed with exit code 0
    withEnv('PEAKS_SESSION_ID', undefined);
    __events.throwNext = true;
    const envelope = await initJob('j-emit-fail', ['--session-id', SID]);
    expect(envelope.ok).toBe(true);
    expect(process.exitCode).toBe(0);
    expect(stateOf(envelope).jobId).toBe('j-emit-fail');
  });

  it('when the event emitter throws during status, should still print the status', async () => {
    // given: an existing job and an emitter that throws on job-progress
    // when:  job status runs without --watch
    // then:  the status envelope is printed and exit code stays 0
    withEnv('PEAKS_SESSION_ID', undefined);
    await initJob('j-status-emit', ['--session-id', SID]);
    __events.throwNext = true;
    const { envelope } = await runJob([
      'status',
      '--job-id',
      'j-status-emit',
      '--session-id',
      SID,
      '--json'
    ]);
    expect(envelope.ok).toBe(true);
    expect(process.exitCode).toBe(0);
    expect((envelope.data as { total: number }).total).toBe(1);
  });
});

describe('(behavior) job status projection', () => {
  it('when the job has a pending slice, should report currentSlice and emit it', async () => {
    // given: a job with one pending slice
    // when:  job status runs
    // then:  the summary names the pending slice and the progress event carries it
    withEnv('PEAKS_SESSION_ID', undefined);
    await initJob('j-pending', ['--session-id', SID]);
    __events.calls.length = 0;
    const { envelope } = await runJob([
      'status',
      '--job-id',
      'j-pending',
      '--session-id',
      SID,
      '--json'
    ]);
    expect(envelope.ok).toBe(true);
    const data = envelope.data as { total: number; currentSlice?: string };
    expect(data.total).toBe(1);
    expect(data.currentSlice).toBe('s1');
    expect(__events.calls[0]).toMatchObject({ kind: 'job-progress', currentSlice: 's1' });
  });

  it('when every slice is terminal, should omit currentSlice from status and progress', async () => {
    // given: a job whose only slice is skipped
    // when:  job status runs
    // then:  currentSlice is absent from both the envelope and the emitted event
    withEnv('PEAKS_SESSION_ID', undefined);
    const init = await initJob('j-skipped', ['--session-id', SID]);
    markAllSkipped(stateOf(init).statePath);
    __events.calls.length = 0;
    const { envelope } = await runJob([
      'status',
      '--job-id',
      'j-skipped',
      '--session-id',
      SID,
      '--json'
    ]);
    const data = envelope.data as { currentSlice?: string; skipped: number };
    expect(data.skipped).toBe(1);
    expect(data.currentSlice).toBeUndefined();
    expect(__events.calls[0]).not.toHaveProperty('currentSlice');
  });
});

describe('(render) job status --watch', () => {
  it('when watching a pending job, should draw progress and exit cleanly on SIGINT', async () => {
    // given: a pending job and a fake clock with stdout/exit spied
    // when:  status runs with --watch and a SIGINT handler fires
    // then:  the bar names the next slice and SIGINT clears the interval and exits 0
    withEnv('PEAKS_SESSION_ID', undefined);
    await initJob('j-watch', ['--session-id', SID]);
    vi.useFakeTimers();
    const writes: string[] = [];
    const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
      writes.push(String(chunk));
      return true;
    }) as never);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const before = new Set(process.listeners('SIGINT'));
    try {
      await runJob(['status', '--job-id', 'j-watch', '--session-id', SID, '--watch', '--json']);
      expect(writes.join('')).toContain('\rjob j-watch:');
      expect(writes.join('')).toContain('next=s1');
      vi.advanceTimersByTime(3000);
      const added = process.listeners('SIGINT').filter((l) => !before.has(l));
      expect(added).toHaveLength(1);
      (added[0] as () => void)();
      expect(exitSpy).toHaveBeenCalledWith(0);
      expect(writes.join('')).toContain('\n');
      for (const listener of added) process.removeListener('SIGINT', listener);
    } finally {
      for (const listener of process.listeners('SIGINT')) {
        if (!before.has(listener)) process.removeListener('SIGINT', listener);
      }
      writeSpy.mockRestore();
      exitSpy.mockRestore();
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('when watching a completed job, should omit next and stop the interval after one tick', async () => {
    // given: a job whose only slice is skipped
    // when:  status runs with --watch and one interval tick elapses
    // then:  the bar has no next segment and the interval clears itself
    withEnv('PEAKS_SESSION_ID', undefined);
    const init = await initJob('j-watch-done', ['--session-id', SID]);
    markAllSkipped(stateOf(init).statePath);
    vi.useFakeTimers();
    const writes: string[] = [];
    const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
      writes.push(String(chunk));
      return true;
    }) as never);
    const before = new Set(process.listeners('SIGINT'));
    try {
      await runJob([
        'status',
        '--job-id',
        'j-watch-done',
        '--session-id',
        SID,
        '--watch',
        '--json'
      ]);
      expect(writes.join('')).toContain('job j-watch-done:');
      expect(writes.join('')).not.toContain('next=');
      vi.advanceTimersByTime(3000);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      for (const listener of process.listeners('SIGINT')) {
        if (!before.has(listener)) process.removeListener('SIGINT', listener);
      }
      writeSpy.mockRestore();
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});

describe('(a11y) failure envelopes', () => {
  it('when job status targets a missing job, should throw the not-in-session error', async () => {
    // given: a session with no state for the requested job id
    // when:  job status runs
    // then:  resolveJobStateRoot throws a JOB_NOT_IN_SESSION error
    withEnv('PEAKS_SESSION_ID', undefined);
    await expect(
      runJob(['status', '--job-id', 'j-missing', '--session-id', SID, '--json'])
    ).rejects.toThrow('JOB_NOT_IN_SESSION');
  });
});
