// tests/unit/cli/commands/smoke-commands-run.test.ts
//
// `peaks smoke run` and `peaks smoke run-and-repair`: --record pair parsing,
// status validation, notes/history persistence, project-root resolution and
// the repair warning formatting.
//
// Dimensions covered: behavior, render, integration, a11y.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  registerSmokeRun,
  registerSmokeRunAndRepair
} from '../../../../src/cli/commands/smoke-commands-run.js';

declareDimensions('tests/unit/cli/commands/smoke-commands-run.test.ts', [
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

type StoredPath = {
  id: string;
  name: string;
  status: string;
  lastRunNote?: string;
  history: Array<{ at: string; status: string; note?: string }>;
};

type StoredState = { version: number; paths: StoredPath[] };

const roots: string[] = [];
let originalCwd = '';
let savedExitCode: string | number | null | undefined;

function makeRoot(): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'peaks-smoke-cmd-')));
  roots.push(root);
  return root;
}

function makePath(id: string, name: string, extra: Record<string, unknown> = {}): StoredPath {
  return {
    id,
    name,
    status: 'pending',
    history: [],
    ...extra
  };
}

function writeState(root: string, paths: StoredPath[]): void {
  mkdirSync(join(root, '.peaks'), { recursive: true });
  writeFileSync(
    join(root, '.peaks', 'smoke-paths.json'),
    JSON.stringify({ version: 1, paths }, null, 2),
    'utf8'
  );
}

function readState(root: string): StoredState {
  return JSON.parse(readFileSync(join(root, '.peaks', 'smoke-paths.json'), 'utf8')) as StoredState;
}

function statePath(root: string): string {
  return join(root, '.peaks', 'smoke-paths.json');
}

async function runSmoke(args: readonly string[]): Promise<{
  captured: CapturedIo;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  const smoke = program.command('smoke');
  registerSmokeRun(smoke, io);
  registerSmokeRunAndRepair(smoke, io);
  process.exitCode = 0;
  await program.parseAsync(['smoke', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  process.exitCode = savedExitCode;
  return { captured, exitCode };
}

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  originalCwd = process.cwd();
});

afterEach(() => {
  process.exitCode = savedExitCode;
  if (process.cwd() !== originalCwd) process.chdir(originalCwd);
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('behavior — smoke run dry summaries and recording', () => {
  it('when run without --record on an empty project, should summarize zero paths', async () => {
    // given: a fresh project root with no smoke state file
    // when: smoke run executes with --json
    // then: the envelope reports zero counts and no warnings
    const root = makeRoot();

    const { captured, exitCode } = await runSmoke(['run', '--project', root, '--json']);

    expect(exitCode).toBe(0);
    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('smoke.run');
    expect(envelope.data['projectRoot']).toBe(root);
    expect(envelope.data['summary']).toMatchObject({
      totalPaths: 0,
      passedPaths: 0,
      failedPaths: 0,
      pendingPaths: 0,
      failedDetails: []
    });
    expect(envelope.warnings).toEqual([]);
  });

  it('when run has failing paths already, should emit the run-and-repair suggestion', async () => {
    // given: an existing state with one failed path
    // when: smoke run executes in human mode
    // then: stdout shows the failed count and stderr carries the suggestion warning
    const root = makeRoot();
    writeState(root, [makePath('login', 'Login flow', { status: 'fail' })]);

    const { captured, exitCode } = await runSmoke(['run', '--project', root]);

    expect(exitCode).toBe(0);
    expect(captured.stdout.join('\n')).toContain('"failedPaths": 1');
    expect(captured.stderr.join('\n')).toContain(
      'warning: 1 path(s) failed — consider `peaks smoke run-and-repair`'
    );
  });

  it('when --record has valid pairs, should persist status, notes and history', async () => {
    // given: two pending paths in the smoke state
    // when: smoke run records trimmed pairs with notes and an empty segment
    // then: both paths update, the state file persists and the summary is attached
    const root = makeRoot();
    writeState(root, [makePath('login', 'Login flow'), makePath('logout', 'Logout flow')]);

    const { captured, exitCode } = await runSmoke([
      'run',
      '--project',
      root,
      '--record',
      ' login :pass, ,logout:fail',
      '--notes',
      'nightly',
      '--json'
    ]);

    expect(exitCode).toBe(0);
    const envelope = parseEnvelope(captured);
    expect(envelope.data['summary']).toMatchObject({
      totalPaths: 2,
      passedPaths: 1,
      failedPaths: 1,
      pendingPaths: 0
    });
    expect(envelope.warnings).toEqual(['1 path(s) failed — consider `peaks smoke run-and-repair`']);
    const stored = readState(root);
    const login = stored.paths.find((p) => p.id === 'login');
    const logout = stored.paths.find((p) => p.id === 'logout');
    expect(login).toMatchObject({ status: 'pass', lastRunNote: 'nightly' });
    expect(login?.history).toHaveLength(1);
    expect(login?.history[0]).toMatchObject({ status: 'pass', note: 'nightly' });
    expect(logout).toMatchObject({ status: 'fail', lastRunNote: 'nightly' });
  });

  it('when a recorded pair lacks a status, should fail with INVALID_RECORD and write nothing', async () => {
    // given: a fresh project root and a pair with a trailing colon
    // when: smoke run records "login:" as JSON
    // then: INVALID_RECORD is emitted, exit is 1 and no state file exists
    const root = makeRoot();

    const { captured, exitCode } = await runSmoke([
      'run',
      '--project',
      root,
      '--record',
      'login:',
      '--json'
    ]);

    expect(exitCode).toBe(1);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'smoke.run',
      code: 'INVALID_RECORD',
      message: 'bad pair "login:" (expected id:status)',
      data: { projectRoot: root }
    });
    expect(existsSync(statePath(root))).toBe(false);
  });

  it('when a recorded pair lacks an id, should fail with INVALID_RECORD on stderr', async () => {
    // given: a fresh project root and a pair with a leading colon
    // when: smoke run records ":pass" without --json
    // then: stdout stays empty and stderr names the bad pair
    const root = makeRoot();

    const { captured, exitCode } = await runSmoke(['run', '--project', root, '--record', ':pass']);

    expect(exitCode).toBe(1);
    expect(captured.stdout.join('\n')).toBe('');
    expect(captured.stderr.join('\n')).toContain(
      'INVALID_RECORD: bad pair ":pass" (expected id:status)'
    );
    expect(existsSync(statePath(root))).toBe(false);
  });

  it('when a recorded pair has an unknown status, should fail with INVALID_STATUS', async () => {
    // given: a fresh project root and an invalid status name
    // when: smoke run records "login:running" as JSON
    // then: INVALID_STATUS is emitted and exit is 1
    const root = makeRoot();

    const { captured, exitCode } = await runSmoke([
      'run',
      '--project',
      root,
      '--record',
      'login:running',
      '--json'
    ]);

    expect(exitCode).toBe(1);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'smoke.run',
      code: 'INVALID_STATUS',
      message: 'bad status "running" (expected pending|pass|fail)',
      data: { projectRoot: root }
    });
    expect(existsSync(statePath(root))).toBe(false);
  });
});

describe('integration — project root resolution', () => {
  it('when --project is omitted inside a marked workspace, should resolve the project root', async () => {
    // given: a cwd carrying a valid .peaks/config.json marker and smoke state
    // when: smoke run executes without --project
    // then: the resolved project root is the workspace directory
    const root = makeRoot();
    mkdirSync(join(root, '.peaks'), { recursive: true });
    writeFileSync(join(root, '.peaks', 'config.json'), '{}', 'utf8');
    writeState(root, [makePath('login', 'Login flow', { status: 'pass' })]);
    process.chdir(root);

    const { captured, exitCode } = await runSmoke(['run', '--json']);

    expect(exitCode).toBe(0);
    const envelope = parseEnvelope(captured);
    expect(String(envelope.data['projectRoot']).toLowerCase()).toBe(root.toLowerCase());
    expect(envelope.data['summary']).toMatchObject({ passedPaths: 1 });
  });

  it('when --project is omitted without any project marker, should fall back to cwd', async () => {
    // given: a cwd with only a smoke state file and no project markers
    // when: smoke run executes without --project
    // then: the cwd itself is used as the project root
    const root = makeRoot();
    writeState(root, [makePath('login', 'Login flow')]);
    process.chdir(root);

    const { captured, exitCode } = await runSmoke(['run', '--json']);

    expect(exitCode).toBe(0);
    const envelope = parseEnvelope(captured);
    expect(String(envelope.data['projectRoot']).toLowerCase()).toBe(root.toLowerCase());
    expect(envelope.data['summary']).toMatchObject({ totalPaths: 1, pendingPaths: 1 });
  });
});

describe('render — run-and-repair summary and warnings', () => {
  it('when run-and-repair records mixed valid and invalid pairs, should skip bad ones and report repair lines', async () => {
    // given: three pending paths and a record string mixing valid, malformed and invalid pairs
    // when: smoke run-and-repair executes as JSON with notes
    // then: only valid pairs are recorded and repair warnings include each failed path with note
    const root = makeRoot();
    writeState(root, [
      makePath('login', 'Login flow'),
      makePath('logout', 'Logout flow'),
      makePath('profile', 'Profile page')
    ]);

    const { captured, exitCode } = await runSmoke([
      'run-and-repair',
      '--project',
      root,
      '--record',
      'login:pass,broken,:pass,logout:nope,logout:fail,profile:fail',
      '--notes',
      'run-note',
      '--json'
    ]);

    expect(exitCode).toBe(0);
    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('smoke.run-and-repair');
    expect(envelope.data['needsRepair']).toBe(true);
    expect(envelope.data['summary']).toMatchObject({
      totalPaths: 3,
      passedPaths: 1,
      failedPaths: 2,
      pendingPaths: 0
    });
    expect(envelope.warnings).toEqual([
      'Repair needed for 2 path(s):',
      '  - Logout flow (note: run-note)',
      '  - Profile page (note: run-note)',
      'Re-run the failing paths, or enter peaks-rd repair-loop.'
    ]);
    const stored = readState(root);
    expect(stored.paths.find((p) => p.id === 'login')?.status).toBe('pass');
    expect(stored.paths.find((p) => p.id === 'logout')?.status).toBe('fail');
    expect(stored.paths.find((p) => p.id === 'profile')?.status).toBe('fail');
  });

  it('when every path passes, should report all-pass warnings and needsRepair false', async () => {
    // given: a state with one passing path
    // when: smoke run-and-repair executes without --record as JSON
    // then: needsRepair is false and the warning says all paths pass
    const root = makeRoot();
    writeState(root, [makePath('login', 'Login flow', { status: 'pass' })]);

    const { captured, exitCode } = await runSmoke(['run-and-repair', '--project', root, '--json']);

    expect(exitCode).toBe(0);
    const envelope = parseEnvelope(captured);
    expect(envelope.data['needsRepair']).toBe(false);
    expect(envelope.warnings).toEqual(['All paths pass.']);
  });

  it('when failing paths include one without a note in human mode, should format boundaries correctly', async () => {
    // given: one failed path with a note and one failed path without a note
    // when: smoke run-and-repair executes without --record and without --json
    // then: stdout shows the data, stderr lists both paths and the run still exits 0
    const root = makeRoot();
    writeState(root, [
      makePath('a', 'Alpha', { status: 'fail', lastRunNote: 'keep this' }),
      makePath('b', 'Beta', { status: 'fail' })
    ]);

    const { captured, exitCode } = await runSmoke(['run-and-repair', '--project', root]);

    expect(exitCode).toBe(0);
    expect(captured.stdout.join('\n')).toContain('"needsRepair": true');
    const stderr = captured.stderr.join('\n');
    expect(stderr).toContain('warning: Repair needed for 2 path(s):');
    expect(stderr).toContain('warning:   - Alpha (note: keep this)');
    expect(stderr).toContain('warning:   - Beta');
    expect(stderr).toContain('warning: Re-run the failing paths, or enter peaks-rd repair-loop.');
  });
});

describe('a11y — human-readable recorded failure output', () => {
  it('when an invalid status is recorded without --json, should print the expected statuses', async () => {
    // given: a fresh project root and an unknown status value
    // when: smoke run records "login:running" without --json
    // then: stderr explains the status expectation and exit is 1
    const root = makeRoot();

    const { captured, exitCode } = await runSmoke([
      'run',
      '--project',
      root,
      '--record',
      'login:running'
    ]);

    expect(exitCode).toBe(1);
    expect(captured.stdout.join('\n')).toBe('');
    expect(captured.stderr.join('\n')).toContain(
      'INVALID_STATUS: bad status "running" (expected pending|pass|fail)'
    );
  });
});
