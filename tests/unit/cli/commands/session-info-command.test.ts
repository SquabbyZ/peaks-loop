// tests/unit/cli/commands/session-info-command.test.ts
// `peaks session info` read paths: explicit session metadata, the canonical
// and legacy `--active` bindings, `--caller-id` validation/binding and the
// exit-code contract (64 usage, 65 data error, 1 not found).
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { registerSessionInfoCommand } from '../../../../src/cli/commands/core/session-info-command.js';

declareDimensions('tests/unit/cli/commands/session-info-command.test.ts', [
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
  warnings: string[];
  nextActions: string[];
};

const LEGACY_WARNING =
  'Read from legacy back-compat path .peaks/.session.json. Run `peaks workspace reconcile --apply` to migrate to the canonical home (.peaks/_runtime/session.json).';

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;
let savedPeaksCaller: string | undefined;
let savedClaudeSid: string | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-session-info-');
  savedExitCode = process.exitCode;
  process.exitCode = undefined;
  savedPeaksCaller = process.env['PEAKS_CALLER_ID'];
  savedClaudeSid = process.env['CLAUDE_CODE_SESSION_ID'];
  delete process.env['PEAKS_CALLER_ID'];
  delete process.env['CLAUDE_CODE_SESSION_ID'];
});

afterEach(() => {
  process.exitCode = savedExitCode;
  if (savedPeaksCaller === undefined) delete process.env['PEAKS_CALLER_ID'];
  else process.env['PEAKS_CALLER_ID'] = savedPeaksCaller;
  if (savedClaudeSid === undefined) delete process.env['CLAUDE_CODE_SESSION_ID'];
  else process.env['CLAUDE_CODE_SESSION_ID'] = savedClaudeSid;
  cleanupTmpWorkspace();
});

function writeCanonicalSession(root: string, sessionId: string): void {
  const runtime = join(root, '.peaks', '_runtime');
  mkdirSync(runtime, { recursive: true });
  writeFileSync(
    join(runtime, 'session.json'),
    JSON.stringify({ sessionId, projectRoot: root }),
    'utf8'
  );
}

function writeLegacySession(root: string, sessionId: string): void {
  mkdirSync(join(root, '.peaks'), { recursive: true });
  writeFileSync(
    join(root, '.peaks', '.session.json'),
    JSON.stringify({ sessionId, projectRoot: root }),
    'utf8'
  );
}

function writeSessionMeta(root: string, sessionId: string): void {
  const dir = join(root, '.peaks', '_runtime', sessionId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'session.json'),
    JSON.stringify({
      sessionId,
      createdAt: '2026-12-12T00:00:00.000Z',
      lastActivity: '2026-12-12T01:00:00.000Z',
      projectRoot: root,
      title: 'Test session'
    }),
    'utf8'
  );
}

function writeCallerBinding(root: string, callerId: string, peakSessionId: string): void {
  const dir = join(root, '.peaks', '_runtime', 'callers');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${callerId}.json`),
    JSON.stringify({
      callerId,
      peakSessionId,
      projectRoot: root,
      createdAt: '2026-12-12T00:00:00.000Z',
      skill: 'peaks-code',
      mode: 'full-auto',
      gate: 'startup'
    }),
    'utf8'
  );
}

async function runCli(
  argv: readonly string[]
): Promise<{ envelope: Envelope; stdout: string[]; stderr: string[]; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  const session = program.command('session');
  registerSessionInfoCommand(session, io);
  await program.parseAsync(['session', 'info', ...argv], { from: 'user' });
  const text = captured.text();
  return {
    envelope: (text.length > 0 ? JSON.parse(text) : null) as Envelope,
    stdout: captured.stdout,
    stderr: captured.stderr,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(behavior) --active binding resolution', () => {
  it('when a canonical session binding exists, should report the canonical path without a warning', async () => {
    // given: a canonical .peaks/_runtime/session.json binding
    // when: session info --active runs
    // then: the envelope reports the canonical source, path and no warnings
    writeCanonicalSession(ws.path, 'sid-canonical');
    const { envelope, exitCode } = await runCli(['--active', '--project', ws.path, '--json']);
    expect(exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.warnings).toEqual([]);
    expect(envelope.data).toEqual({
      active: true,
      sessionId: 'sid-canonical',
      bindingPath: join(ws.path, '.peaks', '_runtime', 'session.json'),
      projectRoot: ws.path,
      source: 'canonical'
    });
  });

  it('when only a legacy session binding exists, should warn and report the legacy path', async () => {
    // given: only a legacy .peaks/.session.json binding
    // when: session info --active runs
    // then: the envelope warns, tags source legacy and uses the legacy path
    writeLegacySession(ws.path, 'sid-legacy');
    const { envelope, exitCode } = await runCli(['--active', '--project', ws.path, '--json']);
    expect(exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.warnings).toEqual([LEGACY_WARNING]);
    expect(envelope.data).toMatchObject({
      active: true,
      sessionId: 'sid-legacy',
      bindingPath: join(ws.path, '.peaks', '.session.json'),
      source: 'legacy'
    });
  });

  it('when no session binding exists, should fail with NO_ACTIVE_SESSION and exit 1', async () => {
    // given: a project with no session binding file
    // when: session info --active runs
    // then: the failure names NO_ACTIVE_SESSION with a next action and exit 1
    const { envelope, exitCode } = await runCli(['--active', '--project', ws.path, '--json']);
    expect(exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('NO_ACTIVE_SESSION');
    expect(envelope.data).toEqual({ projectRoot: ws.path });
    expect(envelope.nextActions).toEqual([`peaks workspace init --project ${ws.path} --json`]);
  });

  it('when --project is omitted, should resolve the project from the process working directory', async () => {
    // given: a canonical binding in the current working directory
    // when: session info --active runs without --project
    // then: the envelope reports that working directory as projectRoot
    writeCanonicalSession(ws.path, 'sid-cwd');
    const { envelope, exitCode } = await runCli(['--active', '--json']);
    expect(exitCode).toBe(0);
    expect(envelope.data).toMatchObject({ sessionId: 'sid-cwd', projectRoot: ws.path });
  });
});

describe('(render) explicit session metadata envelopes', () => {
  it('when a session id argument names a session with metadata, should print that metadata', async () => {
    // given: a session directory with a valid session.json metadata file
    // when: session info runs with the session id
    // then: the metadata object is returned without failure
    writeSessionMeta(ws.path, 'sid-meta');
    const { envelope, exitCode } = await runCli(['sid-meta', '--project', ws.path, '--json']);
    expect(exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({
      sessionId: 'sid-meta',
      title: 'Test session',
      projectRoot: ws.path
    });
  });

  it('when --caller-id is valid without --active, should report the resolved id and a hint', async () => {
    // given: a syntactically valid caller id flag
    // when: session info runs with --caller-id only
    // then: the envelope carries the caller id and the --active hint
    const { envelope, exitCode } = await runCli([
      '--caller-id',
      'caller-1',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope.data).toEqual({
      callerId: 'caller-1',
      note: '--caller-id resolved; pass --active to also look up the bound peak session'
    });
  });

  it('when --caller-id and --active are combined with a binding, should include the bound peak session', async () => {
    // given: a canonical session and a per-caller binding for caller-1
    // when: session info runs with --caller-id caller-1 --active
    // then: the envelope carries the active session and the caller binding peer
    writeCanonicalSession(ws.path, 'sid-active');
    writeCallerBinding(ws.path, 'caller-1', 'sid-bound');
    const { envelope, exitCode } = await runCli([
      '--caller-id',
      'caller-1',
      '--active',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope.data).toEqual({
      active: true,
      sessionId: 'sid-active',
      callerId: 'caller-1',
      callerBindingPeakSessionId: 'sid-bound',
      source: 'canonical'
    });
  });

  it('when --caller-id and --active are combined without a binding, should report a null peak session', async () => {
    // given: a legacy session binding and no per-caller binding
    // when: session info runs with --caller-id caller-2 --active
    // then: callerBindingPeakSessionId is null and source is legacy
    writeLegacySession(ws.path, 'sid-legacy');
    const { envelope, exitCode } = await runCli([
      '--caller-id',
      'caller-2',
      '--active',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope.data).toEqual({
      active: true,
      sessionId: 'sid-legacy',
      callerId: 'caller-2',
      callerBindingPeakSessionId: null,
      source: 'legacy'
    });
  });
});

describe('(integration) caller-id validation and session lookup', () => {
  it('when the caller id fails the shape regex, should fail CALLER_ID_INVALID with exit 65', async () => {
    // given: a caller id containing a space
    // when: session info runs with --caller-id
    // then: exit 65 names the flag source and the two next actions
    const { envelope, exitCode } = await runCli([
      '--caller-id',
      'bad id',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(65);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('CALLER_ID_INVALID');
    expect(envelope.data).toEqual({ source: 'flag' });
    expect(envelope.message).toContain('Invalid caller id');
    expect(envelope.nextActions).toHaveLength(2);
  });

  it('when the caller id is empty and no env or IDE signal exists, should fail with exit 64', async () => {
    // given: an empty --caller-id= value with caller env vars cleared and no IDE directory
    // when: session info runs
    // then: the resolver reports source none and exit 64
    const { envelope, exitCode } = await runCli(['--caller-id=', '--project', ws.path, '--json']);
    expect(exitCode).toBe(64);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('CALLER_ID_INVALID');
    expect(envelope.data).toEqual({ source: 'none' });
    expect(envelope.message).toContain('PEAKS_CALLER_NOT_RESOLVED');
  });

  it('when a session id is required but omitted, should fail SESSION_ID_REQUIRED with exit 1', async () => {
    // given: no session id, no --active and no --caller-id
    // when: session info runs
    // then: the failure names SESSION_ID_REQUIRED and points at the session list
    const { envelope, exitCode } = await runCli(['--project', ws.path, '--json']);
    expect(exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SESSION_ID_REQUIRED');
    expect(envelope.nextActions).toEqual([
      'Pass a <sessionId> argument, or use --active to resolve the canonical binding'
    ]);
  });

  it('when the requested session has no metadata, should fail SESSION_NOT_FOUND with exit 1', async () => {
    // given: a session id with no session directory or metadata
    // when: session info runs for that id
    // then: the failure names SESSION_NOT_FOUND and includes the id
    const { envelope, exitCode } = await runCli(['sid-missing', '--project', ws.path, '--json']);
    expect(exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SESSION_NOT_FOUND');
    expect(envelope.message).toContain('"sid-missing"');
    expect(envelope.data).toEqual({ sessionId: 'sid-missing' });
  });
});

describe('(a11y) plain-text failure output', () => {
  it('when --active finds no session without --json, should write the code and next action to stderr', async () => {
    // given: no session binding and no --json flag
    // when: session info --active runs
    // then: stderr starts with the failure code and exit is 1
    const { stdout, stderr, exitCode } = await runCli(['--active', '--project', ws.path]);
    expect(exitCode).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr[0]).toMatch(/^NO_ACTIVE_SESSION: /);
    expect(stderr[1]).toMatch(/^- peaks workspace init /);
  });
});
