// tests/unit/cli/commands/compact-settle-command.test.ts
//
// `peaks compact settle`: the PostCompact hook transport. Exercises the stdin
// reader (env seam, TTY, streamed chunks, stream error, malformed JSON), all
// settle presentation branches, the silent hook path and the --json diagnostics.
//
// Dimensions covered: behavior, render, integration, a11y.

import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Command } from 'commander';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';
import { writeCompactLifecycle } from '../../../../src/services/compact-statusline/compact-lifecycle-store.js';

const control = vi.hoisted(() => ({
  throwOnSettle: false,
  overrideResult: null as null | Record<string, unknown>
}));

vi.mock('../../../../src/services/code/compact-event-settle.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/code/compact-event-settle.js')>();
  return {
    ...actual,
    settleCompactFromHarnessEvent: (
      input: Parameters<typeof actual.settleCompactFromHarnessEvent>[0]
    ): ReturnType<typeof actual.settleCompactFromHarnessEvent> => {
      if (control.throwOnSettle) throw new Error('settle boom');
      if (control.overrideResult !== null) {
        return control.overrideResult as ReturnType<typeof actual.settleCompactFromHarnessEvent>;
      }
      return actual.settleCompactFromHarnessEvent(input);
    }
  };
});

import { registerCompactSettleCommand } from '../../../../src/cli/commands/compact-settle-command.js';

declareDimensions('tests/unit/cli/commands/compact-settle-command.test.ts', [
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
  data?: Record<string, unknown>;
  nextActions: string[];
};

const SID = '2026-12-22-session-settle';
const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeProject(): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'peaks-compact-settle-cmd-')));
  roots.push(root);
  return root;
}

function bindSession(root: string, sid = SID): void {
  mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
  writeFileSync(
    join(root, '.peaks', '_runtime', 'session.json'),
    JSON.stringify({
      sessionId: sid,
      projectRoot: realpathSync(root),
      createdAt: '2026-12-22T05:00:00.000Z'
    }),
    'utf8'
  );
}

function openRun(root: string, sid = SID, ratio = 0.92): void {
  writeCompactLifecycle({
    projectRoot: root,
    sessionId: sid,
    record: {
      schemaVersion: 1,
      runId: 'compact-cli-run',
      stage: 'compacting',
      updatedAt: new Date().toISOString(),
      triggerRatio: ratio,
      redLine: false
    }
  });
}

function historyPath(root: string, sid = SID): string {
  return join(root, '.peaks', '_runtime', sid, 'compact-history.jsonl');
}

function readHistory(root: string, sid = SID): Array<Record<string, unknown>> {
  return readFileSync(historyPath(root, sid), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

async function runSettle(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerCompactSettleCommand(program, io);
  await program.parseAsync(['settle', ...args], { from: 'user' });
  return captured;
}

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

type FakeStdin = EventEmitter & { isTTY?: boolean; setEncoding: ReturnType<typeof vi.fn> };

function fakeStdin(emits: Array<[string, unknown[]]>, isTTY = false): FakeStdin {
  const fake = new EventEmitter() as FakeStdin;
  fake.isTTY = isTTY;
  fake.setEncoding = vi.fn();
  const originalOn = fake.on.bind(fake);
  let scheduled = false;
  fake.on = ((event: string, listener: (...args: unknown[]) => void) => {
    originalOn(event, listener);
    if (!scheduled) {
      scheduled = true;
      queueMicrotask(() => {
        for (const [name, args] of emits) fake.emit(name, ...args);
      });
    }
    return fake;
  }) as typeof fake.on;
  return fake;
}

async function runWithFakeStdin(args: readonly string[], fake: FakeStdin): Promise<CapturedIo> {
  withEnv('PEAKS_HOOK_STDIN', undefined);
  const descriptor = Object.getOwnPropertyDescriptor(process, 'stdin');
  Object.defineProperty(process, 'stdin', { value: fake, configurable: true });
  try {
    return await runSettle(args);
  } finally {
    if (descriptor) Object.defineProperty(process, 'stdin', descriptor);
  }
}

async function withCwd<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const previous = process.cwd();
  process.chdir(dir);
  try {
    return await fn();
  } finally {
    process.chdir(previous);
  }
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.throwOnSettle = false;
  control.overrideResult = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.throwOnSettle = false;
  control.overrideResult = null;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('(behavior) settle outcome next actions', () => {
  it('when an open run settles with trigger auto, should append the observed row and report all-true actions', async () => {
    // given: a bound session with an open run at 92%
    // when: the hook payload reports an auto trigger with --json
    // then: the run settled, both writes landed, and the next action says so
    const root = makeProject();
    bindSession(root);
    openRun(root);
    withEnv('PEAKS_HOOK_STDIN', JSON.stringify({ trigger: 'auto' }));
    const captured = await runSettle(['--project', root, '--json']);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'compact.settle',
      data: {
        projectRoot: root,
        sessionId: SID,
        trigger: 'auto',
        settled: true,
        runId: 'compact-cli-run',
        lifecycleWritten: true,
        historyWritten: true
      }
    });
    expect(envelope.nextActions[0]).toContain("kind:'observed' row");
    expect(readHistory(root)[0]).toMatchObject({
      kind: 'observed',
      pathway: 'post-compact-hook',
      trigger: 'auto',
      beforeRatio: 0.92
    });
  });

  it('when no compact run is open, should report nothing-to-settle and trigger null', async () => {
    // given: a bound session with no open run and an empty hook payload
    // when: settle runs with --json
    // then: the envelope reports nothing settled without inventing a trigger
    const root = makeProject();
    bindSession(root);
    withEnv('PEAKS_HOOK_STDIN', '{}');
    const captured = await runSettle(['--project', root, '--json']);
    const envelope = parseEnvelope(captured);
    expect(envelope.data).toMatchObject({
      trigger: null,
      settled: false,
      reason: 'nothing-to-settle'
    });
    expect(envelope.nextActions[0]).toContain('No compact run was open');
  });

  it('when the payload names a different harness session, should leave the open run alone', async () => {
    // given: a bound session with an open run and this project's outer session set
    // when: the payload carries another session_id
    // then: the different-session reason is rendered and no history row is written
    const root = makeProject();
    bindSession(root);
    openRun(root);
    withEnv('PEAKS_HOOK_STDIN', JSON.stringify({ trigger: 'auto', session_id: 'theirs' }));
    withEnv('PEAKS_OUTER_SESSION_ID', 'ours');
    const captured = await runSettle(['--project', root, '--json']);
    const envelope = parseEnvelope(captured);
    expect(envelope.data).toMatchObject({ settled: false, reason: 'different-session' });
    expect(envelope.nextActions[0]).toContain('different harness session');
    expect(() => readHistory(root)).toThrow();
  });

  it('when the payload names a session and this project has no outer session, should accept it', async () => {
    // given: a bound session with an open run and no outer session env var
    // when: the payload still names a session_id
    // then: the event is accepted and the run settles
    const root = makeProject();
    bindSession(root);
    openRun(root);
    withEnv('PEAKS_OUTER_SESSION_ID', undefined);
    withEnv('CLAUDE_CODE_SESSION_ID', undefined);
    withEnv('PEAKS_HOOK_STDIN', JSON.stringify({ session_id: 'unverified', trigger: 'manual' }));
    const captured = await runSettle(['--project', root, '--json']);
    const envelope = parseEnvelope(captured);
    expect(envelope.data).toMatchObject({ settled: true, lifecycleWritten: true });
    expect(readHistory(root)[0]?.['trigger']).toBe('manual');
  });

  it('when the lifecycle write could not land, should explain that the run stays open', async () => {
    // given: the settle service reports a settled run whose lifecycle write failed
    // when: settle runs with --json
    // then: the action sentence names the failed lifecycle record
    const root = makeProject();
    control.overrideResult = {
      settled: true,
      runId: 'run-lifecycle-failed',
      beforeRatio: 0.9,
      afterRatio: null,
      historyWritten: false,
      lifecycleWritten: false
    };
    withEnv('PEAKS_HOOK_STDIN', '{}');
    const captured = await runSettle(['--project', root, '--session-id', 's-override', '--json']);
    const envelope = parseEnvelope(captured);
    expect(envelope.data).toMatchObject({ settled: true, lifecycleWritten: false });
    expect(envelope.nextActions[0]).toContain('lifecycle record could NOT be written');
  });

  it('when the history row could not be appended, should explain the lost observed row', async () => {
    // given: a bound session with an open run and a directory blocking the history file
    // when: settle runs with --json
    // then: lifecycle settling is reported and the history-write failure is named
    const root = makeProject();
    bindSession(root);
    openRun(root);
    mkdirSync(historyPath(root), { recursive: true });
    withEnv('PEAKS_HOOK_STDIN', JSON.stringify({ trigger: 'auto' }));
    const captured = await runSettle(['--project', root, '--json']);
    const envelope = parseEnvelope(captured);
    expect(envelope.data).toMatchObject({
      settled: true,
      lifecycleWritten: true,
      historyWritten: false
    });
    expect(envelope.nextActions[0]).toContain('row could NOT be appended');
  });
});

describe('(integration) hook stdin payload reading', () => {
  it('when --json is omitted on success, should print nothing and still write history', async () => {
    // given: a bound session with an open run
    // when: the hook runs without --json
    // then: stdout and stderr stay empty while the row lands on disk
    const root = makeProject();
    bindSession(root);
    openRun(root);
    withEnv('PEAKS_HOOK_STDIN', JSON.stringify({ trigger: 'manual' }));
    const captured = await runSettle(['--project', root]);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toBe('');
    expect(readHistory(root)[0]?.['trigger']).toBe('manual');
  });

  it('when PEAKS_HOOK_STDIN holds malformed JSON, should treat the payload as absent', async () => {
    // given: a bound session and a malformed stdin override
    // when: settle runs with --json
    // then: the payload is null and no trigger is reported
    const root = makeProject();
    bindSession(root);
    withEnv('PEAKS_HOOK_STDIN', '{ not json');
    const captured = await runSettle(['--project', root, '--json']);
    expect(parseEnvelope(captured).data).toMatchObject({ trigger: null, settled: false });
  });

  it('when PEAKS_HOOK_STDIN is empty whitespace, should treat the payload as absent', async () => {
    // given: a bound session and a whitespace-only stdin override
    // when: settle runs with --json
    // then: the envelope reports trigger null and nothing settled
    const root = makeProject();
    bindSession(root);
    withEnv('PEAKS_HOOK_STDIN', '   ');
    const captured = await runSettle(['--project', root, '--json']);
    expect(parseEnvelope(captured).data).toMatchObject({ trigger: null, settled: false });
  });

  it('when process.stdin is a TTY and no override is set, should not read the stream', async () => {
    // given: a bound session and a fake TTY stdin
    // when: settle runs with --json
    // then: the stream is never encoded and the payload is absent
    const root = makeProject();
    bindSession(root);
    const fake = fakeStdin([], true);
    const captured = await runWithFakeStdin(['--project', root, '--json'], fake);
    expect(fake.setEncoding).not.toHaveBeenCalled();
    expect(parseEnvelope(captured).data).toMatchObject({ trigger: null, settled: false });
  });

  it('when process.stdin streams a Buffer and a string chunk, should concatenate and parse them', async () => {
    // given: a fake non-TTY stdin emitting a Buffer chunk and a string chunk then end
    // when: settle runs with --json and an explicit session id
    // then: the chunks parse into a manual-trigger payload
    const root = makeProject();
    bindSession(root);
    const fake = fakeStdin([
      ['data', [Buffer.from('{"trigger":')]],
      ['data', ['"manual"}']],
      ['end', []]
    ]);
    const captured = await runWithFakeStdin(
      ['--project', root, '--session-id', 's-stream', '--json'],
      fake
    );
    expect(fake.setEncoding).toHaveBeenCalledWith('utf8');
    expect(parseEnvelope(captured).data).toMatchObject({ trigger: 'manual', settled: false });
  });

  it('when process.stdin errors after sending the payload, should resolve with the data', async () => {
    // given: a fake non-TTY stdin emitting a complete payload then an error event
    // when: settle runs with --json and an explicit session id
    // then: the partial stream is parsed as the auto-trigger payload
    const root = makeProject();
    bindSession(root);
    const fake = fakeStdin([
      ['data', ['{"trigger":"auto"}']],
      ['error', [new Error('stream failed')]]
    ]);
    const captured = await runWithFakeStdin(
      ['--project', root, '--session-id', 's-error', '--json'],
      fake
    );
    expect(parseEnvelope(captured).data).toMatchObject({ trigger: 'auto', settled: false });
  });
});

describe('(a11y) failure envelopes and silent hook path', () => {
  it('when no session is bound and --json is absent, should stay silent', async () => {
    // given: a project root with no session binding
    // when: settle runs on the hook path without --json
    // then: nothing is printed to the model context
    const root = makeProject();
    withEnv('PEAKS_HOOK_STDIN', '{}');
    const captured = await runSettle(['--project', root]);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toBe('');
    expect(process.exitCode).toBe(0);
  });

  it('when no session is bound and --json is set, should report NO_ACTIVE_SESSION', async () => {
    // given: a project root with no session binding
    // when: settle runs with --json
    // then: the failure envelope names the code and the workspace init action
    const root = makeProject();
    withEnv('PEAKS_HOOK_STDIN', '{}');
    const captured = await runSettle(['--project', root, '--json']);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'compact.settle',
      code: 'NO_ACTIVE_SESSION',
      data: { projectRoot: root }
    });
    expect(envelope.nextActions[0]).toContain('peaks workspace init');
  });

  it('when settle throws and --json is set, should report COMPACT_SETTLE_FAILED', async () => {
    // given: the settle service throws
    // when: settle runs with --json
    // then: the failure envelope carries the thrown message and verification action
    const root = makeProject();
    bindSession(root);
    control.throwOnSettle = true;
    withEnv('PEAKS_HOOK_STDIN', '{}');
    const captured = await runSettle(['--project', root, '--json']);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'COMPACT_SETTLE_FAILED',
      message: 'settle boom'
    });
    expect(envelope.nextActions).toEqual(['Verify the project path and session binding']);
  });

  it('when settle throws and --json is absent, should stay silent', async () => {
    // given: the settle service throws
    // when: settle runs on the hook path
    // then: no failure text reaches stdout or stderr
    const root = makeProject();
    bindSession(root);
    control.throwOnSettle = true;
    withEnv('PEAKS_HOOK_STDIN', '{}');
    const captured = await runSettle(['--project', root]);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toBe('');
    expect(process.exitCode).toBe(0);
  });

  it('when --project is omitted, should resolve the project from cwd', async () => {
    // given: a bound workspace used as the current directory
    // when: settle runs without --project and with --json
    // then: the envelope reports the cwd workspace as project root
    const root = makeProject();
    bindSession(root);
    const captured = await withCwd(root, async () => {
      withEnv('PEAKS_HOOK_STDIN', '{}');
      return runSettle(['--json']);
    });
    expect(parseEnvelope(captured).data).toMatchObject({
      projectRoot: root,
      sessionId: SID,
      settled: false
    });
  });
});
