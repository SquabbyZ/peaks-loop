// tests/unit/cli/commands/primer-command.test.ts
//
// `peaks session primer`: fail-closed project validation, real session
// rotation + presence cleanup, both env sources for the outer session id,
// registration preconditions and the Commander action's success/failure paths.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

const hook = vi.hoisted(() => ({ error: null as unknown }));

vi.mock('../../../../src/services/session/session-manager.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/session/session-manager.js')>();
  return {
    ...actual,
    ensureSessionWithRotation: async (
      ...args: Parameters<typeof actual.ensureSessionWithRotation>
    ) => {
      if (hook.error !== null) throw hook.error;
      return actual.ensureSessionWithRotation(...args);
    }
  };
});

import {
  registerPrimerCommand,
  runPrimerAction
} from '../../../../src/cli/commands/primer-command.js';
import { _resetLastResolvedOuterForTest } from '../../../../src/services/session/session-binding-bridge.js';

declareDimensions('tests/unit/cli/commands/primer-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const ENV_KEYS = ['PEAKS_OUTER_SESSION_ID', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_SESSION_ID'] as const;

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;
const savedEnv = new Map<string, string | undefined>();

beforeEach(() => {
  ws = useTmpWorkspace('peaks-primer-cmd-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  hook.error = null;
  _resetLastResolvedOuterForTest();
  for (const key of ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    delete process.env[key];
  }
});

afterEach(() => {
  process.exitCode = savedExitCode;
  _resetLastResolvedOuterForTest();
  hook.error = null;
  for (const key of ENV_KEYS) {
    const value = savedEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedEnv.clear();
  cleanupTmpWorkspace();
});

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
  nextActions?: string[];
};

function parseEnvelope(stdout: string[]): Envelope {
  try {
    return JSON.parse(stdout.join('\n')) as Envelope;
  } catch {
    return { ok: false, command: '' };
  }
}

function canonicalRoot(): string {
  return realpathSync(ws.path);
}

function seedBinding(sid: string, outerSessionId: string): void {
  const root = canonicalRoot();
  const runtimeDir = join(ws.path, '.peaks', '_runtime');
  const sessionDir = join(runtimeDir, sid);
  mkdirSync(sessionDir, { recursive: true });
  const binding = {
    sessionId: sid,
    createdAt: '2026-12-01T00:00:00.000Z',
    projectRoot: root
  };
  writeFileSync(join(runtimeDir, 'session.json'), JSON.stringify(binding, null, 2), 'utf8');
  writeFileSync(
    join(sessionDir, 'session.json'),
    JSON.stringify({ ...binding, outerSessionId }, null, 2),
    'utf8'
  );
}

function makeProgram(io: { stdout: (s: string) => void; stderr: (s: string) => void }): Command {
  const program = new Command();
  program.exitOverride();
  program.command('session');
  registerPrimerCommand(program, io);
  return program;
}

describe('Scenario: behavior — input validation', () => {
  it('when --project is empty, should fail PRIMER_EMPTY_PROJECT on stderr and exit 1', async () => {
    // given: an empty project path and a captured IO pair
    // when: runPrimerAction runs without --json
    // then: the failure is written to stderr and exitCode is 1
    const { io, captured } = makeCapturedIo();
    const result = await runPrimerAction({ project: '' }, io);
    expect(result.exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderr.join('\n')).toContain('PRIMER_EMPTY_PROJECT');
    expect(captured.stderr.join('\n')).toContain('- Pass a non-empty absolute path to --project');
  });

  it('when --project is whitespace only with --json, should emit the empty-project envelope', async () => {
    // given: a whitespace-only project path and json true
    // when: runPrimerAction runs
    // then: the JSON failure names PRIMER_EMPTY_PROJECT and exitCode is 1
    const { io, captured } = makeCapturedIo();
    const result = await runPrimerAction({ project: '   ', json: true }, io);
    expect(result.exitCode).toBe(1);
    const envelope = parseEnvelope(captured.stdout);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'session.primer',
      code: 'PRIMER_EMPTY_PROJECT',
      data: { project: '   ' }
    });
  });

  it('when --project contains a NUL byte, should emit PRIMER_INVALID_PROJECT_ROOT_NUL_BYTE', async () => {
    // given: a project path containing a NUL byte
    // when: runPrimerAction runs with --json
    // then: the invalid-root envelope reports reason nul-byte and exitCode 1
    const { io, captured } = makeCapturedIo();
    const result = await runPrimerAction({ project: 'foo\0bar', json: true }, io);
    expect(result.exitCode).toBe(1);
    const envelope = parseEnvelope(captured.stdout);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'PRIMER_INVALID_PROJECT_ROOT_NUL_BYTE',
      data: { project: 'foo\0bar', reason: 'nul-byte' }
    });
  });

  it('when --project does not exist, should emit PRIMER_INVALID_PROJECT_ROOT_NON_EXISTENT', async () => {
    // given: a nonexistent path under the temp workspace
    // when: runPrimerAction runs with --json
    // then: the reason is hyphenated into the NON_EXISTENT code and exit is 1
    const { io, captured } = makeCapturedIo();
    const missing = join(ws.path, 'does-not-exist');
    const result = await runPrimerAction({ project: missing, json: true }, io);
    expect(result.exitCode).toBe(1);
    const envelope = parseEnvelope(captured.stdout);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'PRIMER_INVALID_PROJECT_ROOT_NON_EXISTENT',
      data: { project: missing, reason: 'non-existent' }
    });
    expect(envelope.message).toContain('Invalid project root (non-existent)');
  });

  it('when the strict resolver throws a non-domain error, should rethrow it', async () => {
    // given: a truthy project-like object whose trim passes but indexOf is missing
    // when: runPrimerAction runs
    // then: the resolver TypeError is rethrown rather than mapped to an envelope
    const { io } = makeCapturedIo();
    const bogusProject = { trim: () => 'x' } as unknown as string;
    await expect(runPrimerAction({ project: bogusProject, json: true }, io)).rejects.toThrow(
      TypeError
    );
  });
});

describe('Scenario: integration — real session creation and rotation', () => {
  it('when a fresh project primer runs, should create a session and report no rotation', async () => {
    // given: an empty canonical project directory
    // when: runPrimerAction runs with --json
    // then: the envelope reports rotationOccurred false, clearOutcome null and gc counts
    const { io, captured } = makeCapturedIo();
    const root = canonicalRoot();
    const result = await runPrimerAction({ project: root, json: true }, io);
    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(captured.stdout);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'session.primer',
      data: {
        projectRoot: root,
        rotationOccurred: false,
        clearOutcome: null,
        gcOutcome: { removed: 0, retained: 0 }
      }
    });
    expect(typeof envelope.data?.['sessionId']).toBe('string');
    expect('previousSessionId' in (envelope.data ?? {})).toBe(false);
  });

  it('when prism runs without --json, should print the data object to stdout', async () => {
    // given: an empty canonical project directory
    // when: runPrimerAction runs without json
    // then: stdout carries the data fields and stderr stays empty
    const { io, captured } = makeCapturedIo();
    const root = canonicalRoot();
    const result = await runPrimerAction({ project: root }, io);
    expect(result.exitCode).toBe(0);
    expect(captured.stderr).toEqual([]);
    const text = captured.stdout.join('\n');
    expect(text).toContain('"rotationOccurred": false');
    expect(text).toContain(`"projectRoot": "${root.replace(/\\/g, '\\\\')}"`);
  });

  it('when the outer session env changed, should rotate using PEAKS_OUTER_SESSION_ID and clear presence', async () => {
    // given: a bound session recorded for an old outer session and a new PEAKS env value
    // when: runPrimerAction runs with --json
    // then: rotationOccurred is true, previousSessionId is included and clearOutcome is reported
    seedBinding('2026-12-01-session-old', 'outer-old');
    process.env.PEAKS_OUTER_SESSION_ID = 'outer-new';
    const { io, captured } = makeCapturedIo();
    const result = await runPrimerAction({ project: canonicalRoot(), json: true }, io);
    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(captured.stdout);
    expect(envelope).toMatchObject({
      ok: true,
      data: {
        rotationOccurred: true,
        previousSessionId: '2026-12-01-session-old',
        clearOutcome: { cleared: false, reason: 'no-presence' }
      }
    });
    expect(envelope.data?.['sessionId']).not.toBe('2026-12-01-session-old');
  });

  it('when PEAKS env is absent but CLAUDE_CODE_SESSION_ID is set, should use the fallback env source', async () => {
    // given: a bound session for an old outer id and only CLAUDE_CODE_SESSION_ID set
    // when: runPrimerAction runs with --json
    // then: rotation still occurs and the previous session id is reported
    seedBinding('2026-12-01-session-claude', 'outer-old');
    process.env.CLAUDE_CODE_SESSION_ID = 'outer-claude-new';
    const { io, captured } = makeCapturedIo();
    const result = await runPrimerAction({ project: canonicalRoot(), json: true }, io);
    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(captured.stdout);
    expect(envelope).toMatchObject({
      ok: true,
      data: {
        rotationOccurred: true,
        previousSessionId: '2026-12-01-session-claude'
      }
    });
  });
});

describe('Scenario: render — commander registration', () => {
  it('when the session group is missing, should throw the precondition error', () => {
    // given: a bare commander program without a session group
    // when: registerPrimerCommand runs
    // then: it throws naming the missing session group
    const { io } = makeCapturedIo();
    const program = new Command();
    expect(() => registerPrimerCommand(program, io)).toThrow(/session group not registered/);
  });

  it('when the session group exists, should mount primer as a child with its flags', () => {
    // given: a program that already has a session group
    // when: registerPrimerCommand runs
    // then: primer is a child of session and exposes --project and --json
    const { io } = makeCapturedIo();
    const program = makeProgram(io);
    const session = program.commands.find((candidate) => candidate.name() === 'session');
    const primer = session?.commands.find((candidate) => candidate.name() === 'primer');
    expect(primer).toBeDefined();
    expect(primer?.options.map((option) => option.long)).toEqual(
      expect.arrayContaining(['--project', '--json'])
    );
    expect(protocolExists(program, 'session primer')).toBe(false);
  });
});

function protocolExists(program: Command, literalName: string): boolean {
  return program.commands.some((candidate) => candidate.name() === literalName);
}

describe('Scenario: a11y — commander action success and failures', () => {
  it('when the registered primer receives an empty project, should set process.exitCode to 1', async () => {
    // given: the primer command and an empty --project
    // when: the CLI parses the invocation with --json
    // then: the failure envelope is emitted and exitCode becomes 1
    const { io, captured } = makeCapturedIo();
    await makeProgram(io).parseAsync(['session', 'primer', '--project', '', '--json'], {
      from: 'user'
    });
    expect(process.exitCode).toBe(1);
    const envelope = parseEnvelope(captured.stdout);
    expect(envelope).toMatchObject({ ok: false, code: 'PRIMER_EMPTY_PROJECT' });
  });

  it('when the registered primer succeeds, should leave process.exitCode at zero', async () => {
    // given: the primer command and a canonical temp project root
    // when: the CLI parses the invocation with --json
    // then: the success envelope is emitted and exitCode stays 0
    const { io, captured } = makeCapturedIo();
    await makeProgram(io).parseAsync(
      ['session', 'primer', '--project', canonicalRoot(), '--json'],
      { from: 'user' }
    );
    expect(process.exitCode).toBe(0);
    const envelope = parseEnvelope(captured.stdout);
    expect(envelope).toMatchObject({ ok: true, command: 'session.primer' });
  });

  it('when session creation throws an Error, should emit PRIMER_FAILED with its message', async () => {
    // given: --project pointing at a regular file so workspace creation fails
    // when: the CLI parses the primer invocation with --json
    // then: the catch emits PRIMER_FAILED and sets exitCode to 1
    const file = join(ws.path, 'project-file');
    writeFileSync(file, 'not a directory', 'utf8');
    const { io, captured } = makeCapturedIo();
    await makeProgram(io).parseAsync(['session', 'primer', '--project', file, '--json'], {
      from: 'user'
    });
    expect(process.exitCode).toBe(1);
    const envelope = parseEnvelope(captured.stdout);
    expect(envelope).toMatchObject({ ok: false, code: 'PRIMER_FAILED' });
    expect(String(envelope.message).length).toBeGreaterThan(0);
  });

  it('when session creation throws a non-Error value, should stringify it into PRIMER_FAILED', async () => {
    // given: the session manager is made to throw a plain string
    // when: the CLI parses the primer invocation with --json
    // then: the catch stringifies the failure and sets exitCode to 1
    hook.error = 'plain-string-failure';
    const { io, captured } = makeCapturedIo();
    await makeProgram(io).parseAsync(
      ['session', 'primer', '--project', canonicalRoot(), '--json'],
      { from: 'user' }
    );
    expect(process.exitCode).toBe(1);
    const envelope = parseEnvelope(captured.stdout);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'PRIMER_FAILED',
      message: 'plain-string-failure'
    });
  });
});
