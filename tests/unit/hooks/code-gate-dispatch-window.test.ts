// tests/unit/hooks/code-gate-dispatch-window.test.ts
//
// `peaks code-gate` is a DISCIPLINE gate, not a security boundary. Its
// hard-blocked families deny the orchestrator's direct edits, but a dispatched
// implementer sub-agent inherits the orchestrator's caller id and cannot write
// without the window this file pins.
//
// The window is open only while the canonical session's active-dispatches
// index holds an `rd` / `qa` / `ui` entry in `queued`, `running` or
// `finalizing`. Terminal statuses, other roles, a different session, and a
// missing or corrupt index all leave it closed. The fast-lane lease keeps its
// own allowance, independent of the window.
//
// Dimensions covered:
//   - render:      the dry-run envelope's action word
//   - behavior:    each role / status / lease combination from A1-A9
//   - integration: real on-disk leases and dispatch indexes, the real CLI
//   - a11y:        the live deny exits 2 with the marker on stderr

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { setPresenceLease } from '~/src/services/skills/presence-lease-service.js';
import { setCallerBinding } from '~/src/services/session/caller-binding-service.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';

declareDimensions('tests/unit/hooks/code-gate-dispatch-window.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const ROOT = resolve(__dirname, '..', '..', '..');
const SESSION = '2026-12-11-session-window';
const OTHER_SESSION = '2026-12-11-session-other';
const CALLER_SESSION = '2026-12-11-session-caller';
const CALLER_ID = 'caller-bound';
const BLOCKED = 'src/services/foo.ts';
const ALLOWED = 'docs/notes.md';

vi.setConfig({ testTimeout: SUBPROCESS_TEST_TIMEOUT_MS });

const tmpRoots: string[] = [];

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-code-gate-window-'));
  tmpRoots.push(root);
  mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
  writeFileSync(
    join(root, '.peaks', '_runtime', 'session.json'),
    JSON.stringify({ sessionId: SESSION, createdAt: new Date().toISOString(), projectRoot: root })
  );
  // A project marker of our own, so the root resolves to itself.
  writeFileSync(join(root, '.peaks', 'config.json'), JSON.stringify({ schemaVersion: 1 }));
  return root;
}

function writeLease(root: string, callerId: string, skill: string): void {
  setPresenceLease({
    projectRoot: root,
    sessionId: SESSION,
    callerId,
    workflowId: callerId,
    graphRef: `graphs/${callerId}.json`,
    skill
  });
}

/** Write a one-entry active-dispatches index for `sessionId`. */
function writeDispatch(
  root: string,
  role: string,
  status: string,
  sessionId: string = SESSION
): void {
  const dir = join(root, '.peaks', '_sub_agents', sessionId);
  mkdirSync(dir, { recursive: true });
  const recordPath = join(dir, `dispatch-${role}-${status}.json`);
  writeFileSync(
    join(dir, 'active-dispatches.json'),
    JSON.stringify({
      [recordPath]: {
        recordPath,
        requestId: 'rid-window-test',
        role,
        batchId: 'batch-window-test',
        createdAt: new Date().toISOString(),
        status
      }
    })
  );
}

function payload(filePath: string, callerId?: string): string {
  return JSON.stringify({
    tool: 'Edit',
    input: { file_path: filePath },
    ...(callerId === undefined ? {} : { session_id: callerId })
  });
}

/** The environment a real hook gets, minus any test-only active-skill override. */
function childEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env = { ...process.env, ...extra };
  delete env.PEAKS_ACTIVE_SKILL;
  return env;
}

function runCodeGate(
  root: string,
  stdin: string,
  extraEnv: NodeJS.ProcessEnv = {}
): { status: number | null; stdout: string } {
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      join(ROOT, 'src', 'cli', 'index.ts'),
      'code-gate',
      '--project',
      root,
      '--dry-run',
      '--json'
    ],
    { cwd: ROOT, encoding: 'utf8', windowsHide: true, input: stdin, env: childEnv(extraEnv) }
  );
  return { status: run.status, stdout: run.stdout ?? '' };
}

/** The installed hook's channel: verdict in the exit status, text on stderr. */
function runCodeGateLive(root: string, stdin: string): { status: number | null; stderr: string } {
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      join(ROOT, 'src', 'cli', 'index.ts'),
      'code-gate',
      '--project',
      root,
      '--json'
    ],
    { cwd: ROOT, encoding: 'utf8', windowsHide: true, input: stdin, env: childEnv() }
  );
  return { status: run.status, stderr: run.stderr ?? '' };
}

afterEach(() => {
  while (tmpRoots.length > 0) {
    const root = tmpRoots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('peaks code-gate — the dispatch window', () => {
  it('when a peaks-code lease has no dispatch entry, should deny with exit 2', () => {
    // given: A1 — a peaks-code lease and no active-dispatches index
    // when: a hard-blocked edit runs through the live hook channel
    // then: the gate denies with status 2 and the unchanged marker
    const root = makeProject();
    writeLease(root, 'caller-a', 'peaks-code');

    const { status, stderr } = runCodeGateLive(root, payload(BLOCKED, 'caller-a'));

    expect(status).toBe(2);
    expect(stderr).toContain('PEAKS_CODE_PROHIBITED_DIRECT_EDIT');
  });

  it('when an rd dispatch is queued, running or finalizing, should allow the edit', () => {
    // given: A2 — a peaks-code lease and one active rd dispatch per status
    // when: the hard-blocked edit is judged for each status
    // then: the window is open and every call is allowed
    const root = makeProject();
    writeLease(root, 'caller-a', 'peaks-code');

    for (const status of ['queued', 'running', 'finalizing']) {
      writeDispatch(root, 'rd', status);
      const { status: exit, stdout } = runCodeGate(root, payload(BLOCKED, 'caller-a'));
      expect(exit).toBe(0);
      expect(stdout).toContain('"action": "allow"');
    }
  });

  it('when a qa or ui dispatch is active, should allow the edit', () => {
    // given: A3 — a peaks-code lease and one active qa / ui dispatch
    // when: the hard-blocked edit is judged
    // then: both implementer roles open the window
    const root = makeProject();
    writeLease(root, 'caller-a', 'peaks-code');

    for (const role of ['qa', 'ui']) {
      writeDispatch(root, role, 'running');
      const { stdout } = runCodeGate(root, payload(BLOCKED, 'caller-a'));
      expect(stdout).toContain('"action": "allow"');
    }
  });

  it('when only a prd, txt or sc dispatch is active, should deny the edit', () => {
    // given: A4 — a peaks-code lease and one non-implementer dispatch
    // when: the hard-blocked edit is judged
    // then: the window is closed because the role is not an implementer
    const root = makeProject();
    writeLease(root, 'caller-a', 'peaks-code');

    for (const role of ['prd', 'txt', 'sc']) {
      writeDispatch(root, role, 'running');
      const { stdout } = runCodeGate(root, payload(BLOCKED, 'caller-a'));
      expect(stdout).toContain('"action": "deny"');
      expect(stdout).toContain('PEAKS_CODE_PROHIBITED_DIRECT_EDIT');
    }
  });

  it('when only a terminal done, failed or cancelled entry remains, should deny', () => {
    // given: A5 — a peaks-code lease and one terminal status
    // when: the hard-blocked edit is judged
    // then: a finished dispatch never opens the window
    const root = makeProject();
    writeLease(root, 'caller-a', 'peaks-code');

    for (const status of ['done', 'failed', 'cancelled']) {
      writeDispatch(root, 'rd', status);
      const { stdout } = runCodeGate(root, payload(BLOCKED, 'caller-a'));
      expect(stdout).toContain('"action": "deny"');
    }
  });

  it('when there is no caller lease but an rd dispatch is active, should allow', () => {
    // given: A6 — no presence lease at all and one active rd dispatch
    // when: the hard-blocked edit is judged
    // then: the canonical session's window opens it for a detached process
    const root = makeProject();
    writeDispatch(root, 'rd', 'running');

    const { stdout } = runCodeGate(root, payload(BLOCKED, 'caller-detached'));

    expect(stdout).toContain('"action": "allow"');
  });

  it('when a peaks-race-code lease has no dispatch entry, should allow', () => {
    // given: A7 — the fast-lane lease and no active-dispatches index
    // when: the hard-blocked edit is judged
    // then: the fast-lane allowance is unchanged and independent of the window
    const root = makeProject();
    writeLease(root, 'caller-a', 'peaks-race-code');

    const { stdout } = runCodeGate(root, payload(BLOCKED, 'caller-a'));

    expect(stdout).toContain('"action": "allow"');
    expect(stdout).not.toContain('PEAKS_CODE_PROHIBITED_DIRECT_EDIT');
  });

  it('when the path is outside the hard-blocked families, should allow in every case', () => {
    // given: A8 — a peaks-code lease, once with no window and once with an rd window
    // when: a docs edit is judged in each state
    // then: the allow-list is untouched by the window
    const root = makeProject();
    writeLease(root, 'caller-a', 'peaks-code');

    const closed = runCodeGate(root, payload(ALLOWED, 'caller-a'));
    expect(closed.stdout).toContain('"action": "allow"');

    writeDispatch(root, 'rd', 'running');
    const open = runCodeGate(root, payload(ALLOWED, 'caller-a'));
    expect(open.stdout).toContain('"action": "allow"');
  });

  it('when the dispatch index is missing or corrupt, should deny without crashing', () => {
    // given: A9 — a peaks-code lease and an absent, then a malformed, index
    // when: the hard-blocked edit runs through the live channel
    // then: the window stays closed, the process does not crash, and the marker is unchanged
    const root = makeProject();
    writeLease(root, 'caller-a', 'peaks-code');

    const missing = runCodeGateLive(root, payload(BLOCKED, 'caller-a'));
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain('PEAKS_CODE_PROHIBITED_DIRECT_EDIT');

    const dir = join(root, '.peaks', '_sub_agents', SESSION);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'active-dispatches.json'), '{ not json');
    const corrupt = runCodeGateLive(root, payload(BLOCKED, 'caller-a'));
    expect(corrupt.status).toBe(2);
    expect(corrupt.stderr).toContain('PEAKS_CODE_PROHIBITED_DIRECT_EDIT');
  });

  it('when the active dispatch belongs to another session, should deny', () => {
    // given: a peaks-code lease and an rd dispatch under a different session
    // when: the hard-blocked edit is judged for the canonical session
    // then: the window is keyed to the canonical session and stays closed
    const root = makeProject();
    writeLease(root, 'caller-a', 'peaks-code');
    writeDispatch(root, 'rd', 'running', OTHER_SESSION);

    const { stdout } = runCodeGate(root, payload(BLOCKED, 'caller-a'));

    expect(stdout).toContain('"action": "deny"');
  });

  it('when a caller binding names a different session, should read the bound session', () => {
    // given: caller-bound is bound to CALLER_SESSION, whose index has an open
    //   rd entry, while the project session has none
    // when: the edit is judged with that caller id in the environment
    // then: the window reads CALLER_SESSION (getSessionIdCanonical's answer),
    //   not the project session file
    const root = makeProject();
    mkdirSync(join(root, '.peaks', '_runtime', CALLER_SESSION), { recursive: true });
    setCallerBinding(root, CALLER_ID, {
      callerId: CALLER_ID,
      peakSessionId: CALLER_SESSION,
      projectRoot: root,
      createdAt: new Date().toISOString(),
      skill: 'peaks-code',
      mode: 'full-auto',
      gate: 'startup'
    });
    writeDispatch(root, 'rd', 'running', CALLER_SESSION);

    const bound = runCodeGate(root, payload(BLOCKED), { PEAKS_CALLER_ID: CALLER_ID });
    expect(bound.stdout).toContain('"action": "allow"');

    // Only the PROJECT session is open now. The caller binding still wins, so
    // the same call must deny: the window never falls back to the project file.
    rmSync(join(root, '.peaks', '_sub_agents', CALLER_SESSION, 'active-dispatches.json'));
    writeDispatch(root, 'rd', 'running', SESSION);
    const projectOnly = runCodeGate(root, payload(BLOCKED), { PEAKS_CALLER_ID: CALLER_ID });
    expect(projectOnly.stdout).toContain('"action": "deny"');
  });
});
