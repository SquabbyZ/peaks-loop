// tests/unit/services/web/daemon-entry.test.ts
//
// Behaviour and branch coverage for the web daemon entry shell: required env
// validation, artifact-dir derivation check, startup failure reporting,
// shutdown idempotence, storageState failure reporting and parent registration.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLI_VERSION } from 'peaks-loop-shared/version';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { CloseAllResult } from '../../../../src/services/web/browser-session-types.js';
import { webDir } from '../../../../src/services/web/web-artifact-paths.js';

const mocks = vi.hoisted(() => ({
  startWebDaemon: vi.fn(),
  registerWithParent: vi.fn()
}));

vi.mock('../../../../src/services/web/daemon-supervisor.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/web/daemon-supervisor.js')>();
  return { ...actual, registerWithParent: mocks.registerWithParent };
});

vi.mock('../../../../src/services/web/web-daemon-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/web/web-daemon-service.js')>();
  return { ...actual, startWebDaemon: mocks.startWebDaemon };
});

declareDimensions('tests/unit/services/web/daemon-entry.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const ENV_KEYS = [
  'PEAKS_WEB_PROJECT_ROOT',
  'PEAKS_WEB_SESSION_ID',
  'PEAKS_WEB_ARTIFACT_DIR',
  'PEAKS_DISPATCH_ID'
] as const;

const ORIGINAL_ENV: Record<string, string | undefined> = {};
for (const key of ENV_KEYS) ORIGINAL_ENV[key] = process.env[key];

let root = '';
let handlers: Map<string, (...args: unknown[]) => unknown>;
let exitCalls: Array<number | undefined>;
let exitArmed = false;
let exitSpy: ReturnType<typeof vi.spyOn>;
let onSpy: ReturnType<typeof vi.spyOn>;
let stderrSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.resetModules();
  mocks.startWebDaemon.mockReset();
  mocks.registerWithParent.mockReset();
  for (const key of ENV_KEYS) delete process.env[key];
  root = mkdtempSync(join(tmpdir(), 'peaks-daemon-entry-'));
  handlers = new Map();
  exitCalls = [];
  exitArmed = false;
  exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    exitCalls.push(code);
    if (exitArmed) {
      exitArmed = false;
      throw new Error('__exit__');
    }
    return undefined as unknown as never;
  }) as never);
  onSpy = vi.spyOn(process, 'on').mockImplementation(((
    event: string | symbol,
    listener: (...args: unknown[]) => void
  ) => {
    handlers.set(String(event), listener);
    return process;
  }) as never);
  stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});

afterEach(() => {
  onSpy.mockRestore();
  exitSpy.mockRestore();
  stderrSpy.mockRestore();
  for (const key of ENV_KEYS) {
    const original = ORIGINAL_ENV[key];
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  }
  try {
    rmSync(root, { recursive: true, force: true });
  } catch {
    // Windows open-handle race; the temp dir is reapable either way.
  }
});

function setValidEnv(): string {
  const derived = webDir(root, 'sid-1');
  process.env['PEAKS_WEB_PROJECT_ROOT'] = root;
  process.env['PEAKS_WEB_SESSION_ID'] = 'sid-1';
  process.env['PEAKS_WEB_ARTIFACT_DIR'] = derived;
  return derived;
}

async function loadEntry(): Promise<void> {
  await import('../../../../src/services/web/daemon-entry.js');
}

async function tick(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

describe('behavior — startup validation', () => {
  it('when PEAKS_WEB_PROJECT_ROOT is unset, should exit 1 with the required-env diagnostic', async () => {
    // given: a session id set and no project root
    // when: the daemon entry module is imported
    // then: the missing-env message is written and exit 1 is requested before any daemon starts
    process.env['PEAKS_WEB_SESSION_ID'] = 'sid-1';
    exitArmed = true;

    await loadEntry();
    await tick();

    expect(stderrSpy).toHaveBeenCalledWith(
      'peaks web daemon: PEAKS_WEB_PROJECT_ROOT and PEAKS_WEB_SESSION_ID are both required\n'
    );
    expect(exitCalls[0]).toBe(1);
    expect(mocks.startWebDaemon).not.toHaveBeenCalled();
    expect(mocks.registerWithParent).not.toHaveBeenCalled();
  });

  it('when PEAKS_WEB_SESSION_ID is unset, should exit 1 with the required-env diagnostic', async () => {
    // given: a project root set and no session id
    // when: the daemon entry module is imported
    // then: the required-env message is written and no daemon starts
    process.env['PEAKS_WEB_PROJECT_ROOT'] = root;
    exitArmed = true;

    await loadEntry();
    await tick();

    expect(stderrSpy).toHaveBeenCalledWith(
      'peaks web daemon: PEAKS_WEB_PROJECT_ROOT and PEAKS_WEB_SESSION_ID are both required\n'
    );
    expect(exitCalls[0]).toBe(1);
    expect(mocks.startWebDaemon).not.toHaveBeenCalled();
  });

  it('when the declared artifact dir differs from the derived web dir, should exit 1 naming both values', async () => {
    // given: a wrong PEAKS_WEB_ARTIFACT_DIR alongside valid project and session ids
    // when: the daemon entry module is imported
    // then: the mismatch diagnostic names the declared and derived paths and exits 1
    setValidEnv();
    process.env['PEAKS_WEB_ARTIFACT_DIR'] = '/wrong/path';
    const derived = webDir(root, 'sid-1');
    exitArmed = true;

    await loadEntry();
    await tick();

    expect(stderrSpy).toHaveBeenCalledWith(
      `peaks web daemon: PEAKS_WEB_ARTIFACT_DIR ${JSON.stringify('/wrong/path')} does not match this session's web dir ${JSON.stringify(derived)}\n`
    );
    expect(exitCalls[0]).toBe(1);
    expect(mocks.startWebDaemon).not.toHaveBeenCalled();
  });

  it('when PEAKS_WEB_ARTIFACT_DIR is unset, should treat it as an empty mismatch and exit 1', async () => {
    // given: valid project and session ids but no artifact dir env
    // when: the daemon entry module is imported
    // then: the empty declared dir is rejected with the derived path and exits 1
    const derived = setValidEnv();
    delete process.env['PEAKS_WEB_ARTIFACT_DIR'];
    exitArmed = true;

    await loadEntry();
    await tick();

    expect(stderrSpy).toHaveBeenCalledWith(
      `peaks web daemon: PEAKS_WEB_ARTIFACT_DIR "" does not match this session's web dir ${JSON.stringify(derived)}\n`
    );
    expect(exitCalls[0]).toBe(1);
  });

  it('when startWebDaemon rejects, should report the startup failure and exit 1', async () => {
    // given: valid env and a startWebDaemon that rejects
    // when: the daemon entry module is imported
    // then: the startup failure message is written and exit 1 is requested without parent registration
    setValidEnv();
    mocks.startWebDaemon.mockRejectedValue(new Error('startup boom'));

    await loadEntry();
    await vi.waitFor(() => {
      expect(exitCalls).toContain(1);
    });

    expect(stderrSpy).toHaveBeenCalledWith('peaks web daemon: startup failed: startup boom\n');
    expect(mocks.registerWithParent).not.toHaveBeenCalled();
  });
});

describe('integration — lifecycle and signal shutdown', () => {
  it('when SIGTERM arrives while a close is pending, should close once, report state write failures and exit 0', async () => {
    // given: a valid env, a deferred daemon close and two storageState write failures
    // when: SIGTERM and then SIGINT are delivered before close resolves
    // then: close runs once, both failures are written to stderr and exit 0 is requested
    setValidEnv();
    let resolveClose!: (value: CloseAllResult) => void;
    const closePromise = new Promise<CloseAllResult>((resolve) => {
      resolveClose = resolve;
    });
    const closeMock = vi.fn(() => closePromise);
    mocks.startWebDaemon.mockResolvedValue({
      port: 0,
      token: 'tok',
      close: closeMock
    } as never);

    await loadEntry();
    await vi.waitFor(() => {
      expect(mocks.startWebDaemon).toHaveBeenCalledWith({
        projectRoot: root,
        sessionId: 'sid-1',
        version: CLI_VERSION
      });
    });
    await vi.waitFor(() => {
      expect(mocks.registerWithParent).toHaveBeenCalledWith(process.pid, 'current');
    });

    const sigterm = handlers.get('SIGTERM') as () => void;
    const sigint = handlers.get('SIGINT') as () => void;
    expect(typeof sigterm).toBe('function');
    expect(typeof sigint).toBe('function');
    sigterm();
    sigint();
    expect(closeMock).toHaveBeenCalledTimes(1);

    resolveClose({
      closedContexts: 2,
      stateWriteFailures: [
        { dispatchId: 'd-1', reason: 'EACCES' },
        { dispatchId: 'd-2', reason: 'ENOSPC' }
      ]
    });
    await vi.waitFor(() => {
      expect(exitCalls).toContain(0);
    });

    expect(exitCalls).toEqual([0]);
    expect(stderrSpy).toHaveBeenCalledWith(
      'peaks web daemon: could not persist storageState for dispatch d-1: EACCES\n'
    );
    expect(stderrSpy).toHaveBeenCalledWith(
      'peaks web daemon: could not persist storageState for dispatch d-2: ENOSPC\n'
    );
  });

  it('when a dispatch id is set and close has no failures, should register it and exit 0 silently', async () => {
    // given: PEAKS_DISPATCH_ID set and a daemon close resolving without failures
    // when: SIGTERM is delivered
    // then: registerWithParent receives the dispatch id and no failure line is written
    setValidEnv();
    process.env['PEAKS_DISPATCH_ID'] = 'dispatch-9';
    const closeMock = vi
      .fn()
      .mockResolvedValue({ closedContexts: 0, stateWriteFailures: [] } as CloseAllResult);
    mocks.startWebDaemon.mockResolvedValue({
      port: 0,
      token: 'tok',
      close: closeMock
    } as never);

    await loadEntry();
    await vi.waitFor(() => {
      expect(mocks.registerWithParent).toHaveBeenCalledWith(process.pid, 'dispatch-9');
    });
    const sigterm = handlers.get('SIGTERM') as () => void;
    sigterm();
    await vi.waitFor(() => {
      expect(exitCalls).toContain(0);
    });

    expect(closeMock).toHaveBeenCalledTimes(1);
    expect(stderrSpy).not.toHaveBeenCalledWith(
      expect.stringContaining('could not persist storageState')
    );
  });
});

describe('render — daemon startup arguments', () => {
  it('when startup succeeds, should pass project root, session id and CLI version to startWebDaemon', async () => {
    // given: valid env and a daemon that resolves with a close function
    // when: the daemon entry module is imported
    // then: startWebDaemon is called with the exact config envelope
    setValidEnv();
    const closeMock = vi
      .fn()
      .mockResolvedValue({ closedContexts: 0, stateWriteFailures: [] } as CloseAllResult);
    mocks.startWebDaemon.mockResolvedValue({
      port: 0,
      token: 'tok',
      close: closeMock
    } as never);

    await loadEntry();
    await vi.waitFor(() => {
      expect(mocks.startWebDaemon).toHaveBeenCalledWith({
        projectRoot: root,
        sessionId: 'sid-1',
        version: CLI_VERSION
      });
    });

    expect(mocks.startWebDaemon).toHaveBeenCalledTimes(1);
  });
});

describe('a11y — operator-facing diagnostics', () => {
  it('when startup validation fails, should prefix the stderr line with the daemon name', async () => {
    // given: no project root and no session id
    // when: the daemon entry module is imported
    // then: the operator-facing message is prefixed with the daemon name
    exitArmed = true;

    await loadEntry();
    await tick();

    expect(stderrSpy).toHaveBeenCalledWith(
      expect.stringContaining('peaks web daemon: PEAKS_WEB_PROJECT_ROOT and PEAKS_WEB_SESSION_ID')
    );
  });
});
