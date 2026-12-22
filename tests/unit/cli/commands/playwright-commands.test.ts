// tests/unit/cli/commands/playwright-commands.test.ts
//
// `peaks playwright start`: port validation/allocation, terminal reuse and
// conflict handling, browser fallback, user-data-dir validation and both
// success/failure envelopes. The MCP spawn and port probe are injected fakes;
// session records are written to a temp project.
//
// Dimensions covered: render, behavior, integration, a11y.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';

const pwControl = vi.hoisted(() => ({
  freePortResult: 8931 as number | null,
  spawnPid: 4321 as number | undefined,
  findFreePortCalls: [] as Array<{ start: number | undefined; max: number | undefined }>,
  spawnCalls: [] as Array<{
    port: number;
    browser: string;
    userDataDir: string;
    projectRoot: string;
  }>,
  unrefCalls: 0
}));

vi.mock('../../../../src/cli/commands/playwright-session-store.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/cli/commands/playwright-session-store.js')
    >();
  return {
    ...actual,
    findFreePort: async (start?: number, max?: number): Promise<number | null> => {
      pwControl.findFreePortCalls.push({ start, max });
      return pwControl.freePortResult;
    },
    spawnPlaywrightMcp: (
      port: number,
      browser: string,
      userDataDir: string,
      projectRoot: string
    ) => {
      pwControl.spawnCalls.push({ port, browser, userDataDir, projectRoot });
      return {
        pid: pwControl.spawnPid,
        child: {
          unref: () => {
            pwControl.unrefCalls += 1;
          }
        }
      };
    }
  };
});

import {
  DEFAULT_PORT,
  MAX_PORT,
  readSession,
  registerPlaywrightCommands,
  resolveUserDataDir,
  sessionFilePath,
  writeSession,
  type PlaywrightSession
} from '../../../../src/cli/commands/playwright-commands.js';
import { MAX_TCP_PORT, MIN_PORT } from '../../../../src/cli/commands/playwright-session-store.js';

declareDimensions('tests/unit/cli/commands/playwright-commands.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const TERMINAL = 'pw-test-terminal';
const roots: string[] = [];

beforeEach(() => {
  process.exitCode = 0;
  pwControl.freePortResult = 8931;
  pwControl.spawnPid = 4321;
  pwControl.findFreePortCalls = [];
  pwControl.spawnCalls = [];
  pwControl.unrefCalls = 0;
  withEnv('TERM_SESSION_ID', TERMINAL);
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = 0;
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-playwright-cmd-'));
  roots.push(root);
  return root;
}

type RunResult = { stdout: string; stderr: string; exitCode: typeof process.exitCode };

async function runPlaywright(args: readonly string[]): Promise<RunResult> {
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
  try {
    const { io } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerPlaywrightCommands(program, io);
    await program.parseAsync(['playwright', ...args], { from: 'user' });
    return { stdout: out.join(''), stderr: err.join(''), exitCode: process.exitCode };
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
}

describe('peaks playwright start — successful start', () => {
  it('when started with defaults, should allocate the default port and write a session record', async () => {
    // given: a temp project, default port probe and a defined spawn pid
    // when: playwright start runs in human mode
    // then: the default port is probed, the child is unref'd, and the session is persisted
    const root = makeProject();

    const run = await runPlaywright(['start', '--project', root]);

    expect(pwControl.findFreePortCalls).toEqual([{ start: DEFAULT_PORT, max: MAX_PORT }]);
    expect(pwControl.unrefCalls).toBe(1);
    expect(pwControl.spawnCalls).toEqual([
      {
        port: 8931,
        browser: 'chromium',
        userDataDir: join(root, '.peaks', '_runtime', 'playwright-userdata', TERMINAL),
        projectRoot: root
      }
    ]);
    expect(run.stdout).toContain(
      `playwright MCP started on port 8931 (browser=chromium, terminal=${TERMINAL})`
    );
    expect(run.stderr).toBe('');
    expect(run.exitCode).toBe(0);
    const session = readSession(root, TERMINAL);
    expect(session?.port).toBe(8931);
    expect(session?.pid).toBe(4321);
    expect(session?.browser).toBe('chromium');
    expect(session?.userDataDir).toContain('playwright-userdata');
  });

  it('when custom options are given with --json, should honor port, browser and user-data-dir', async () => {
    // given: a walk result of 9001 and no spawned pid
    // when: start runs with explicit port, firefox and an explicit data dir
    // then: the JSON envelope omits pid and records the resolved options
    const root = makeProject();
    pwControl.freePortResult = 9001;
    pwControl.spawnPid = undefined;

    const run = await runPlaywright([
      'start',
      '--project',
      root,
      '--port',
      '9000',
      '--browser',
      'firefox',
      '--user-data-dir',
      '.',
      '--json'
    ]);

    expect(pwControl.findFreePortCalls).toEqual([{ start: 9000, max: MAX_PORT }]);
    const expectedDataDir = resolveUserDataDir('.', root);
    expect(pwControl.spawnCalls[0]?.userDataDir).toBe(expectedDataDir);
    const envelope = JSON.parse(run.stdout) as {
      ok: boolean;
      data: { session: PlaywrightSession; sessionFile: string };
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.session.port).toBe(9001);
    expect(envelope.data.session.browser).toBe('firefox');
    expect(envelope.data.session.userDataDir).toBe(expectedDataDir);
    expect('pid' in envelope.data.session).toBe(false);
    expect(envelope.data.sessionFile).toBe(sessionFilePath(root, TERMINAL));
    expect(run.exitCode).toBe(0);
  });

  it('when an unsupported browser is requested, should fall back to chromium', async () => {
    // given: a browser name outside the supported list
    // when: start runs with --browser safari
    // then: the spawned server and session record both use chromium
    const root = makeProject();

    const run = await runPlaywright(['start', '--project', root, '--browser', 'safari', '--json']);

    expect(pwControl.spawnCalls[0]?.browser).toBe('chromium');
    const envelope = JSON.parse(run.stdout) as { data: { session: PlaywrightSession } };
    expect(envelope.data.session.browser).toBe('chromium');
  });
});

describe('peaks playwright start — port validation and exhaustion', () => {
  it('when --port is below the minimum, should refuse INVALID_PORT as JSON', async () => {
    // given: a port below MIN_PORT
    // when: start runs with --port 80 --json
    // then: no port probe or spawn happens and the error envelope has no code
    const root = makeProject();

    const run = await runPlaywright(['start', '--project', root, '--port', '80', '--json']);

    expect(String(MIN_PORT)).toBe('1024');
    expect(pwControl.findFreePortCalls).toHaveLength(0);
    expect(pwControl.spawnCalls).toHaveLength(0);
    const envelope = JSON.parse(run.stdout) as {
      ok: boolean;
      error: string;
      code?: string;
    };
    expect(envelope.ok).toBe(false);
    expect(envelope.error).toBe(
      `INVALID_PORT: --port must be between ${MIN_PORT} and ${MAX_TCP_PORT} (got 80)`
    );
    expect('code' in envelope).toBe(false);
    expect(run.stderr).toBe('');
    expect(run.exitCode).toBe(1);
  });

  it('when --port is above the maximum, should refuse on stderr in human mode', async () => {
    // given: a port above MAX_TCP_PORT
    // when: start runs without --json
    // then: the refusal is printed to stderr and nothing is spawned
    const root = makeProject();

    const run = await runPlaywright(['start', '--project', root, '--port', '70000']);

    expect(pwControl.findFreePortCalls).toHaveLength(0);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('INVALID_PORT');
    expect(run.stderr).toContain('got 70000');
    expect(run.exitCode).toBe(1);
  });

  it('when --port is not a number and the range is exhausted, should probe the default port and fail', async () => {
    // given: a non-numeric port (NaN -> default) and no free port in the range
    // when: start runs
    // then: the default port is probed, exhaustion is reported, and nothing spawns
    const root = makeProject();
    pwControl.freePortResult = null;

    const run = await runPlaywright([
      'start',
      '--project',
      root,
      '--port',
      'not-a-number',
      '--json'
    ]);

    expect(pwControl.findFreePortCalls).toEqual([{ start: DEFAULT_PORT, max: MAX_PORT }]);
    expect(pwControl.spawnCalls).toHaveLength(0);
    const envelope = JSON.parse(run.stdout) as {
      ok: boolean;
      error: string;
      code: string;
    };
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('PORT_EXHAUSTED');
    expect(envelope.error).toBe(
      `PORT_EXHAUSTED: no free port in ${DEFAULT_PORT}..${MAX_PORT} range`
    );
    expect(run.exitCode).toBe(1);
  });
});

describe('peaks playwright start — existing sessions and failures', () => {
  function seedExisting(root: string): PlaywrightSession {
    const session: PlaywrightSession = {
      terminalId: TERMINAL,
      port: 8931,
      browser: 'chromium',
      userDataDir: join(root, 'profile'),
      startedAt: '2026-12-22T00:00:00.000Z',
      pid: 777
    };
    writeSession(root, session);
    return session;
  }

  it('when --reuse is passed for an existing session, should return the existing session', async () => {
    // given: a session record already present for this terminal
    // when: start runs with --reuse --json
    // then: the existing session is returned without probing or spawning
    const root = makeProject();
    const existing = seedExisting(root);

    const run = await runPlaywright(['start', '--project', root, '--reuse', '--json']);

    expect(pwControl.findFreePortCalls).toHaveLength(0);
    expect(pwControl.spawnCalls).toHaveLength(0);
    const envelope = JSON.parse(run.stdout) as {
      ok: boolean;
      data: { reused: boolean; session: PlaywrightSession };
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.reused).toBe(true);
    expect(envelope.data.session).toEqual(existing);
    expect(run.exitCode).toBe(0);
  });

  it('when an existing session is present without --reuse, should fail CONFLICT as JSON', async () => {
    // given: a session record already present and no --reuse flag
    // when: start runs with --json
    // then: the conflict envelope names the port and terminal, exiting 1
    const root = makeProject();
    seedExisting(root);

    const run = await runPlaywright(['start', '--project', root, '--json']);

    expect(pwControl.findFreePortCalls).toHaveLength(0);
    expect(pwControl.spawnCalls).toHaveLength(0);
    const envelope = JSON.parse(run.stdout) as {
      ok: boolean;
      error: string;
      code: string;
    };
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('CONFLICT');
    expect(envelope.error).toContain(
      `CONFLICT: another playwright MCP is already running on port 8931 (terminal ${TERMINAL})`
    );
    expect(run.exitCode).toBe(1);
  });

  it('when --user-data-dir escapes the project, should catch the validation error', async () => {
    // given: a user-data-dir resolving outside the project root
    // when: start runs with that option
    // then: the thrown error becomes a failure envelope and nothing spawns
    const root = makeProject();

    const run = await runPlaywright([
      'start',
      '--project',
      root,
      '--user-data-dir',
      '../escape',
      '--json'
    ]);

    expect(pwControl.spawnCalls).toHaveLength(0);
    const envelope = JSON.parse(run.stdout) as { ok: boolean; error: string };
    expect(envelope.ok).toBe(false);
    expect(envelope.error).toContain('INVALID_USER_DATA_DIR');
    expect(run.stderr).toBe('');
    expect(run.exitCode).toBe(1);
  });

  it('when a relative user-data-dir points to a nested child, should resolve under the project root', () => {
    // given: a project root and a nested relative directory name
    // when: resolveUserDataDir validates the nested path
    // then: the resolved child path inside the project root is accepted
    const root = makeProject();
    const resolved = resolveUserDataDir('nested/profile', root);
    expect(resolved).toBe(join(root, 'nested', 'profile'));
  });

  it('when a sibling directory shares the project root prefix, should reject it', () => {
    // given: a sibling directory whose name starts with the project root path
    // when: resolveUserDataDir checks the sibling path
    // then: validation refuses the path as outside the project root
    const root = makeProject();
    expect(() => resolveUserDataDir(root + '-sibling', root)).toThrow(/INVALID_USER_DATA_DIR/);
  });
});
