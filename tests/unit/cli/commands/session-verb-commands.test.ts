// tests/unit/cli/commands/session-verb-commands.test.ts
//
// Behaviour + branch coverage for `peaks session list|title|rotate`:
// root resolution (project flag / git-or-cwd / empty cwd), JSON and human
// output, success and failure exits, reason/no-reason and bound/unbound
// rotation. Filesystem work happens under os.tmpdir() and is removed after
// each test; the rotate failure arm uses a conditional override so the real
// error envelope path runs on every platform.
//
// Dimensions covered: behavior, integration, render, a11y.

import { Command } from 'commander';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import type { ProgramIO } from '../../../../src/cli/cli-helpers.js';

const control = vi.hoisted(() => ({
  rotateError: null as Error | null
}));

vi.mock('../../../../src/services/session/session-manager.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/session/session-manager.js')>();
  return {
    ...actual,
    rotateSessionBinding: (...args: Parameters<typeof actual.rotateSessionBinding>) => {
      if (control.rotateError !== null) throw control.rotateError;
      return actual.rotateSessionBinding(...args);
    }
  };
});

import {
  registerSessionListCommand,
  registerSessionRotateCommand,
  registerSessionTitleCommand
} from '../../../../src/cli/commands/core/session-verb-commands.js';
import {
  setCurrentSessionBinding,
  setSessionMeta
} from '../../../../src/services/session/session-manager.js';

declareDimensions('tests/unit/cli/commands/session-verb-commands.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = '2026-12-23-session-abcdef';
const TITLE = 'transition wave';
const ws = withTmpWorkspacePerTest('peaks-session-verbs-');
const extraRoots: string[] = [];

type Captured = ReturnType<typeof makeCapturedIo>['captured'];
type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

function makeTemp(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  extraRoots.push(root);
  return root;
}

function parseEnvelope(text: string): Envelope {
  return JSON.parse(text) as Envelope;
}

async function runSession(
  register: (session: Command, io: ProgramIO) => void,
  args: readonly string[]
): Promise<Captured> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const session = program.command('session');
  register(session, io);
  await program.parseAsync(args, { from: 'user' });
  return captured;
}

beforeEach(() => {
  process.exitCode = undefined;
  control.rotateError = null;
});

afterEach(() => {
  process.exitCode = undefined;
  control.rotateError = null;
  while (extraRoots.length > 0) {
    rmSync(extraRoots.pop() as string, { recursive: true, force: true });
  }
});

describe('Scenario: behavior — session list resolves the project root', () => {
  it('when a session directory exists under the cwd, should list it with metadata', async () => {
    // given: a workspace holding one titled session directory
    // when: session list runs with --json from the workspace root
    // then: the envelope carries that session and the total count
    const root = ws().path;
    setSessionMeta(root, SID, { title: 'demo session' });
    const captured = await runSession(registerSessionListCommand, ['session', 'list', '--json']);
    const envelope = parseEnvelope(captured.text());
    expect(envelope.ok).toBe(true);
    expect(envelope.data.total).toBe(1);
    const sessions = envelope.data.sessions as Array<{ sessionId: string; title?: string }>;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ sessionId: SID, title: 'demo session' });
  });

  it('when the cwd has no project markers, should fall back to cwd and report none', async () => {
    // given: an empty temp directory with no project markers
    // when: session list runs from that directory with --json
    // then: the cwd fallback lists zero sessions
    const previous = process.cwd();
    const empty = makeTemp('peaks-session-empty-');
    process.chdir(empty);
    try {
      const captured = await runSession(registerSessionListCommand, ['session', 'list', '--json']);
      const envelope = parseEnvelope(captured.text());
      expect(envelope.ok).toBe(true);
      expect(envelope.data).toEqual({ sessions: [], total: 0 });
    } finally {
      process.chdir(previous);
    }
  });

  it('when session list runs without --json, should print the data payload', async () => {
    // given: a workspace holding one session directory
    // when: session list runs without the json flag
    // then: stdout carries the data object rather than an envelope
    setSessionMeta(ws().path, SID, { title: 'human mode' });
    const captured = await runSession(registerSessionListCommand, ['session', 'list']);
    const payload = JSON.parse(captured.text()) as {
      sessions: Array<{ sessionId: string }>;
      total: number;
    };
    expect(payload.total).toBe(1);
    expect(payload.sessions[0]?.sessionId).toBe(SID);
  });
});

describe('Scenario: behavior — session title targets --project or cwd', () => {
  it('when --project is supplied, should write the title under that root', async () => {
    // given: a separate temp project root
    // when: session title runs with --project and --json
    // then: the envelope carries the title and the file lands in that root
    const other = makeTemp('peaks-session-other-');
    const captured = await runSession(registerSessionTitleCommand, [
      'session',
      'title',
      SID,
      TITLE,
      '--project',
      other,
      '--json'
    ]);
    const envelope = parseEnvelope(captured.text());
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({ sessionId: SID, title: TITLE });
    const sessionFile = join(other, '.peaks', '_runtime', SID, 'session.json');
    expect(existsSync(sessionFile)).toBe(true);
    const meta = JSON.parse(readFileSync(sessionFile, 'utf8')) as { title?: string };
    expect(meta.title).toBe(TITLE);
  });

  it('when --project is omitted in an empty cwd, should fall back to cwd', async () => {
    // given: an empty temp directory as cwd with no project markers
    // when: session title runs without --project
    // then: the title is written under the cwd's .peaks runtime tree
    const previous = process.cwd();
    const empty = makeTemp('peaks-session-title-cwd-');
    process.chdir(empty);
    try {
      const captured = await runSession(registerSessionTitleCommand, [
        'session',
        'title',
        SID,
        TITLE,
        '--json'
      ]);
      const envelope = parseEnvelope(captured.text());
      expect(envelope.ok).toBe(true);
      const sessionFile = join(empty, '.peaks', '_runtime', SID, 'session.json');
      expect(existsSync(sessionFile)).toBe(true);
    } finally {
      process.chdir(previous);
    }
  });

  it('when the session id is unsafe, should print a failure envelope and exit 1', async () => {
    // given: a project root and a session id that escapes the runtime directory
    // when: session title runs with the unsafe id
    // then: it fails with SESSION_TITLE_FAILED and sets the exit code
    const other = makeTemp('peaks-session-title-bad-');
    const captured = await runSession(registerSessionTitleCommand, [
      'session',
      'title',
      '../escape',
      TITLE,
      '--project',
      other,
      '--json'
    ]);
    const envelope = parseEnvelope(captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SESSION_TITLE_FAILED');
    expect(envelope.message).toContain('Invalid session id');
    expect(envelope.data).toEqual({ sessionId: '../escape' });
    expect(envelope.nextActions.join('\n')).toContain('Verify the sessionId exists');
    expect(process.exitCode).toBe(1);
  });
});

describe('Scenario: behavior — session rotate reports the prior binding', () => {
  it('when no binding exists, should report null with the supplied reason', async () => {
    // given: a project root with no session binding
    // when: session rotate runs with --reason and --json
    // then: the prior id is null, the reason is echoed, and the note says unbound
    const root = makeTemp('peaks-session-rotate-none-');
    const captured = await runSession(registerSessionRotateCommand, [
      'session',
      'rotate',
      '--project',
      root,
      '--reason',
      'fresh start',
      '--json'
    ]);
    const envelope = parseEnvelope(captured.text());
    expect(envelope.ok).toBe(true);
    expect(envelope.data.previousSessionId).toBeNull();
    expect(envelope.data.reason).toBe('fresh start');
    expect(envelope.data.note).toContain('No prior binding was present');
  });

  it('when a binding exists, should remove it and report the prior id without a reason', async () => {
    // given: a project root bound to a session
    // when: session rotate runs without --reason
    // then: the binding file is removed and the reason property is absent
    const root = makeTemp('peaks-session-rotate-bound-');
    setCurrentSessionBinding(root, SID);
    const bindingFile = join(root, '.peaks', '_runtime', 'session.json');
    expect(existsSync(bindingFile)).toBe(true);
    const captured = await runSession(registerSessionRotateCommand, [
      'session',
      'rotate',
      '--project',
      root,
      '--json'
    ]);
    const envelope = parseEnvelope(captured.text());
    expect(envelope.ok).toBe(true);
    expect(envelope.data.previousSessionId).toBe(SID);
    expect('reason' in envelope.data).toBe(false);
    expect(envelope.data.note).toContain('Next ensureSession()');
    expect(existsSync(bindingFile)).toBe(false);
  });

  it('when --project is omitted, should rotate the binding under cwd', async () => {
    // given: an empty temp directory as cwd holding a session binding
    // when: session rotate runs without --project
    // then: the cwd fallback finds and rotates that binding
    const previous = process.cwd();
    const empty = makeTemp('peaks-session-rotate-cwd-');
    setCurrentSessionBinding(empty, SID);
    process.chdir(empty);
    try {
      const captured = await runSession(registerSessionRotateCommand, [
        'session',
        'rotate',
        '--json'
      ]);
      const envelope = parseEnvelope(captured.text());
      expect(envelope.ok).toBe(true);
      expect(envelope.data.previousSessionId).toBe(SID);
    } finally {
      process.chdir(previous);
    }
  });

  it('when rotating the binding throws, should print a failure envelope and exit 1', async () => {
    // given: a rotate service that throws while removing the binding
    // when: session rotate runs with --project and --json
    // then: it fails with SESSION_ROTATE_FAILED and sets the exit code
    control.rotateError = new Error('cannot unlink binding');
    const root = makeTemp('peaks-session-rotate-err-');
    const captured = await runSession(registerSessionRotateCommand, [
      'session',
      'rotate',
      '--project',
      root,
      '--json'
    ]);
    const envelope = parseEnvelope(captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SESSION_ROTATE_FAILED');
    expect(envelope.message).toBe('cannot unlink binding');
    expect(envelope.data).toEqual({ projectRoot: root });
    expect(envelope.nextActions.join('\n')).toContain('Verify the project path exists');
    expect(process.exitCode).toBe(1);
  });
});
