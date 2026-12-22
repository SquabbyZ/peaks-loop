// tests/unit/cli/commands/playwright-ls-stop-commands.test.ts
//
// `peaks playwright ls` and `peaks playwright stop`: listing text/JSON output,
// empty listings, malformed session files, session removal, SIGTERM success and
// silent-kill failure, missing-session and invalid-terminal refusals, and the
// default project/terminal resolution.
//
// Dimensions covered: render, behavior, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

import {
  registerPlaywrightLsCommand,
  registerPlaywrightStopCommand
} from '../../../../src/cli/commands/playwright-ls-stop-commands.js';
import {
  playwrightSessionsDir,
  readSession,
  sessionFilePath,
  writeSession,
  type PlaywrightSession
} from '../../../../src/cli/commands/playwright-session-store.js';

declareDimensions('tests/unit/cli/commands/playwright-ls-stop-commands.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

type RunResult = {
  stdout: string;
  stderr: string;
  exitCode: number;
  captured: CapturedIo;
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-playwright-ls-stop-'));
  roots.push(root);
  return root;
}

function seedSession(
  root: string,
  overrides: Partial<PlaywrightSession> & { terminalId: string }
): PlaywrightSession {
  const session: PlaywrightSession = {
    terminalId: overrides.terminalId,
    port: overrides.port ?? 8931,
    browser: overrides.browser ?? 'chromium',
    userDataDir: overrides.userDataDir ?? join(root, 'profiles', overrides.terminalId),
    startedAt: overrides.startedAt ?? '2026-01-01T00:00:00.000Z',
    ...(overrides.pid !== undefined ? { pid: overrides.pid } : {})
  };
  writeSession(root, session);
  return session;
}

async function runPw(args: readonly string[], omitProjectDefault = false): Promise<RunResult> {
  const { io, captured } = makeCapturedIo();
  const out: string[] = [];
  const err: string[] = [];
  const outSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
    out.push(String(chunk));
    return true;
  }) as typeof process.stdout.write);
  const errSpy = vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
    err.push(String(chunk));
    return true;
  }) as typeof process.stderr.write);
  process.exitCode = 0;
  try {
    const playwright = new Command('playwright');
    playwright.exitOverride();
    registerPlaywrightLsCommand(playwright, io);
    registerPlaywrightStopCommand(playwright, io);
    if (omitProjectDefault) {
      for (const command of playwright.commands) {
        command.setOptionValueWithSource('project', undefined, 'cli');
      }
    }
    await playwright.parseAsync(args, { from: 'user' });
    const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
    return { stdout: out.join(''), stderr: err.join(''), exitCode, captured };
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(render) playwright ls output modes', () => {
  it('when no sessions exist, should report empty text and empty JSON forms', async () => {
    // given: a temp project with no session files
    // when: ls runs without --json and then with --json
    // then: text prints the empty notice and JSON emits an ok envelope with an empty session array
    const root = makeProject();

    const textRun = await runPw(['ls', '--project', root]);
    expect(textRun.exitCode).toBe(0);
    expect(textRun.stdout).toBe('no playwright sessions running\n');
    expect(textRun.stderr).toBe('');
    expect(textRun.captured.stdout).toEqual([]);

    const jsonRun = await runPw(['ls', '--project', root, '--json']);
    expect(jsonRun.exitCode).toBe(0);
    expect(JSON.parse(jsonRun.stdout)).toEqual({ ok: true, data: { sessions: [] } });
  });

  it('when sessions exist, should print each session line with pid or question mark', async () => {
    // given: two sessions, one with a pid and one without, plus a malformed session file
    // when: ls runs in human mode and in JSON mode
    // then: human output has one line per valid session and JSON lists both records
    const root = makeProject();
    const withPid = seedSession(root, { terminalId: 'term-a', port: 8931, pid: 1234 });
    const withoutPid = seedSession(root, {
      terminalId: 'term-b',
      port: 8932,
      browser: 'firefox'
    });
    const sessionsDir = playwrightSessionsDir(root);
    mkdirSync(sessionsDir, { recursive: true });
    writeFileSync(join(sessionsDir, 'broken.json'), '{not-json', 'utf8');

    const textRun = await runPw(['ls', '--project', root]);
    expect(textRun.exitCode).toBe(0);
    expect(textRun.stdout.split('\n').filter((line) => line.length > 0)).toHaveLength(2);
    expect(textRun.stdout).toContain(
      `port=${withPid.port}\tbrowser=${withPid.browser}\tterminal=${withPid.terminalId}\tpid=1234\tstarted=${withPid.startedAt}`
    );
    expect(textRun.stdout).toContain(
      `port=${withoutPid.port}\tbrowser=${withoutPid.browser}\tterminal=${withoutPid.terminalId}\tpid=?\tstarted=${withoutPid.startedAt}`
    );

    const jsonRun = await runPw(['ls', '--project', root, '--json']);
    const envelope = JSON.parse(jsonRun.stdout) as {
      ok: boolean;
      data: { sessions: PlaywrightSession[] };
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.sessions).toHaveLength(2);
    expect(envelope.data.sessions).toEqual(expect.arrayContaining([withPid, withoutPid]));
  });

  it('when the sessions directory is unreadable as a directory, should emit a failure envelope', async () => {
    // given: a regular file at the sessions directory path
    // when: ls runs with --json and then without it
    // then: the caught readdir error becomes a JSON error and a human stderr line, exit 1
    const root = makeProject();
    const sessionsDir = playwrightSessionsDir(root);
    mkdirSync(dirname(sessionsDir), { recursive: true });
    writeFileSync(sessionsDir, 'not-a-directory', 'utf8');

    const jsonRun = await runPw(['ls', '--project', root, '--json']);
    expect(jsonRun.exitCode).toBe(1);
    const envelope = JSON.parse(jsonRun.stdout) as { ok: boolean; error: string };
    expect(envelope.ok).toBe(false);
    expect(envelope.error.length).toBeGreaterThan(0);

    const humanRun = await runPw(['ls', '--project', root]);
    expect(humanRun.exitCode).toBe(1);
    expect(humanRun.stdout).toBe('');
    expect(humanRun.stderr).toContain(envelope.error);
  });
});

describe('(behavior) playwright stop lifecycle', () => {
  it('when a session exists with a pid, should signal it, remove the file and print the stop line', async () => {
    // given: a seeded session with pid 4321 and a mocked process.kill
    // when: stop runs for its terminal
    // then: SIGTERM is sent to the pid, the session file is removed and exit is 0
    const root = makeProject();
    const session = seedSession(root, { terminalId: 'term-stop', port: 8937, pid: 4321 });
    const killSpy = vi.spyOn(process, 'kill').mockImplementation((() => true) as never);

    const run = await runPw(['stop', '--terminal', 'term-stop', '--project', root]);

    expect(run.exitCode).toBe(0);
    expect(killSpy).toHaveBeenCalledWith(4321, 'SIGTERM');
    expect(run.stdout).toBe(
      `stopped playwright session on port ${session.port} (terminal term-stop)\n`
    );
    expect(run.stderr).toBe('');
    expect(readSession(root, 'term-stop')).toBeNull();
    expect(sessionFilePath(root, 'term-stop')).not.toBe('');
    expect(run.captured.stdout).toEqual([]);
  });

  it('when process.kill throws, should silence the failure and still remove the session', async () => {
    // given: a seeded session with a pid and process.kill throwing ESRCH
    // when: stop runs with --json
    // then: the JSON envelope still reports ok true and the session file is gone
    const root = makeProject();
    const session = seedSession(root, { terminalId: 'term-dead', port: 8938, pid: 999 });
    const killSpy = vi.spyOn(process, 'kill').mockImplementation((() => {
      throw new Error('ESRCH');
    }) as never);

    const run = await runPw(['stop', '--terminal', 'term-dead', '--project', root, '--json']);

    expect(run.exitCode).toBe(0);
    expect(killSpy).toHaveBeenCalledWith(999, 'SIGTERM');
    expect(JSON.parse(run.stdout)).toEqual({ ok: true, data: { stopped: session } });
    expect(readSession(root, 'term-dead')).toBeNull();
  });

  it('when a session has undefined or null pid, should remove it without calling kill', async () => {
    // given: one session without a pid and one whose pid serialized as null
    // when: stop runs for each terminal with --json
    // then: process.kill is never called and both envelopes report ok true
    const root = makeProject();
    const noPid = seedSession(root, { terminalId: 'term-nopid', port: 8939 });
    const nullPid = seedSession(root, {
      terminalId: 'term-nullpid',
      port: 8940,
      browser: 'webkit',
      pid: null as unknown as number
    });
    const killSpy = vi.spyOn(process, 'kill').mockImplementation((() => true) as never);

    for (const session of [noPid, nullPid]) {
      const run = await runPw([
        'stop',
        '--terminal',
        session.terminalId,
        '--project',
        root,
        '--json'
      ]);
      expect(run.exitCode).toBe(0);
      expect(JSON.parse(run.stdout)).toMatchObject({
        ok: true,
        data: { stopped: { terminalId: session.terminalId, port: session.port } }
      });
    }
    expect(killSpy).not.toHaveBeenCalled();
    expect(readSession(root, 'term-nopid')).toBeNull();
    expect(readSession(root, 'term-nullpid')).toBeNull();
  });

  it('when --terminal is omitted, should derive the terminal id from the environment', async () => {
    // given: TERM_SESSION_ID set to a derived terminal id with a seeded session
    // when: stop runs without --terminal
    // then: the derived session is stopped and reported in JSON
    const root = makeProject();
    withEnv('TERM_SESSION_ID', 'pw-env-term');
    const session = seedSession(root, { terminalId: 'pw-env-term', port: 8941 });

    const run = await runPw(['stop', '--project', root, '--json']);

    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual({ ok: true, data: { stopped: session } });
    expect(readSession(root, 'pw-env-term')).toBeNull();
  });
});

describe('(a11y) playwright stop refusals', () => {
  it('when no session matches the terminal, should emit NO_SESSION in both modes', async () => {
    // given: a temp project with no session for the requested terminal
    // when: stop runs with --json and then without it
    // then: JSON and stderr both carry NO_SESSION and exit 1
    const root = makeProject();

    const jsonRun = await runPw(['stop', '--terminal', 'ghost', '--project', root, '--json']);
    expect(jsonRun.exitCode).toBe(1);
    expect(JSON.parse(jsonRun.stdout)).toEqual({
      ok: false,
      error: 'NO_SESSION: no playwright session for terminal ghost'
    });

    const humanRun = await runPw(['stop', '--terminal', 'ghost', '--project', root]);
    expect(humanRun.exitCode).toBe(1);
    expect(humanRun.stdout).toBe('');
    expect(humanRun.stderr).toBe('NO_SESSION: no playwright session for terminal ghost\n');
  });

  it('when the terminal id escapes its path segment, should catch and emit a failure', async () => {
    // given: a traversal-shaped terminal id
    // when: stop runs with --json
    // then: the session-path guard error becomes a JSON failure envelope and exit 1
    const root = makeProject();

    const run = await runPw(['stop', '--terminal', '../escape', '--project', root, '--json']);

    expect(run.exitCode).toBe(1);
    const envelope = JSON.parse(run.stdout) as { ok: boolean; error: string };
    expect(envelope.ok).toBe(false);
    expect(envelope.error).toContain('Invalid terminal id');
  });
});

describe('(integration) default project resolution and registration', () => {
  it('when --project is omitted, should use the current directory as the project root', async () => {
    // given: a temp workspace used as cwd with a seeded session
    // when: ls and stop run with the project option cleared
    // then: the session under cwd is listed and then stopped
    const ws: TmpWorkspace = useTmpWorkspace('peaks-pw-ls-stop-cwd-');
    try {
      seedSession(ws.path, { terminalId: 'term-cwd', port: 8942, pid: 55 });
      const killSpy = vi.spyOn(process, 'kill').mockImplementation((() => true) as never);

      const run = await runPw(['ls'], true);

      expect(run.exitCode).toBe(0);
      expect(run.stdout).toContain('terminal=term-cwd');

      const stopRun = await runPw(['stop', '--terminal', 'term-cwd', '--json'], true);
      expect(stopRun.exitCode).toBe(0);
      expect(JSON.parse(stopRun.stdout)).toMatchObject({
        ok: true,
        data: { stopped: { terminalId: 'term-cwd' } }
      });
      expect(killSpy).toHaveBeenCalledWith(55, 'SIGTERM');
      expect(readSession(ws.path, 'term-cwd')).toBeNull();
    } finally {
      cleanupTmpWorkspace();
    }
  });

  it('when both registrars run, should expose ls and stop with their documented options', () => {
    // given: a fresh playwright parent command
    // when: both registrars attach their verbs
    // then: ls and stop exist with the expected option flags
    const { io } = makeCapturedIo();
    const playwright = new Command('playwright');
    registerPlaywrightLsCommand(playwright, io);
    registerPlaywrightStopCommand(playwright, io);

    expect(playwright.commands.map((command) => command.name())).toEqual(['ls', 'stop']);
    const ls = playwright.commands[0];
    const stop = playwright.commands[1];
    expect(ls?.options.map((option) => option.long)).toEqual(['--project', '--json']);
    expect(stop?.options.map((option) => option.long)).toEqual([
      '--terminal',
      '--project',
      '--json'
    ]);
  });
});
