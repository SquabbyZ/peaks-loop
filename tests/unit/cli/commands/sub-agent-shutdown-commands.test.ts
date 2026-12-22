// tests/unit/cli/commands/sub-agent-shutdown-commands.test.ts
//
// `peaks sub-agent shutdown register|unregister|list`: registration file
// append/remove/read, session and dispatch-id resolution, path-segment guards,
// malformed JSON tolerance, both parent-registration paths, and failure
// envelopes against a temp workspace.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { registerSubAgentShutdownCommands } from '../../../../src/cli/commands/sub-agent-shutdown-commands.js';

declareDimensions('tests/unit/cli/commands/sub-agent-shutdown-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-shutdown-cmd-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function seedSession(sessionId: string): void {
  const runtimeDir = join(ws.path, '.peaks', '_runtime');
  mkdirSync(runtimeDir, { recursive: true });
  writeFileSync(join(runtimeDir, 'session.json'), JSON.stringify({ sessionId }), 'utf8');
}

function registrationsFile(sid: string, dispatchId: string): string {
  return join(
    ws.path,
    '.peaks',
    '_runtime',
    sid,
    'dispatch',
    dispatchId,
    'service-registrations.json'
  );
}

async function runShutdown(
  args: readonly string[],
  options: { existingParent?: boolean } = {}
): Promise<{
  stdout: string[];
  stderr: string[];
  exitCode: number;
  payload: Record<string, unknown>;
}> {
  const existingParent = options.existingParent !== false;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  if (existingParent) program.command('sub-agent');
  registerSubAgentShutdownCommands(program, io);
  const prefix = existingParent ? ['sub-agent', 'shutdown'] : ['sub-agent-shutdown', 'shutdown'];
  await program.parseAsync([...prefix, ...args], { from: 'user' });
  const text = captured.stdout.join('\n');
  let payload: Record<string, unknown> = {};
  const start = text.indexOf('{');
  if (start >= 0) {
    try {
      payload = JSON.parse(text.slice(start)) as Record<string, unknown>;
    } catch {
      payload = {};
    }
  }
  return {
    stdout: captured.stdout,
    stderr: captured.stderr,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0,
    payload
  };
}

describe('Scenario: behavior — register and file accumulation', () => {
  it('when no session is bound and no dispatch env is set, should land under unknown-sid/current', async () => {
    // given: an unbound temp workspace and no PEAKS_DISPATCH_ID
    // when: shutdown register runs with pid, name and url
    // then: the entry is written under unknown-sid/current with the url preserved
    withEnv('PEAKS_DISPATCH_ID', undefined);
    const { exitCode, payload } = await runShutdown([
      'register',
      '--pid',
      '4242',
      '--name',
      'vite',
      '--url',
      'http://localhost:5173'
    ]);
    expect(exitCode).toBe(0);
    const file = String(payload['file']);
    expect(file.replace(/\\/g, '/')).toContain(
      '/.peaks/_runtime/unknown-sid/dispatch/current/service-registrations.json'
    );
    expect(payload['reg']).toEqual({
      pid: 4242,
      name: 'vite',
      url: 'http://localhost:5173'
    });
    const stored = JSON.parse(readFileSync(file, 'utf8')) as Array<Record<string, unknown>>;
    expect(stored).toEqual([{ pid: 4242, name: 'vite', url: 'http://localhost:5173' }]);
  });

  it('when a second entry omits --url, should append it without a url property', async () => {
    // given: one registered service under an explicit dispatch id
    // when: a second service registers on the same dispatch id without --url
    // then: the file holds both entries and the second has no url key
    withEnv('PEAKS_DISPATCH_ID', undefined);
    const first = await runShutdown([
      'register',
      '--pid',
      '10',
      '--name',
      'one',
      '--url',
      'http://localhost:1',
      '--dispatch-id',
      'd-explicit'
    ]);
    expect(first.exitCode).toBe(0);
    const second = await runShutdown([
      'register',
      '--pid',
      '11',
      '--name',
      'two',
      '--dispatch-id',
      'd-explicit'
    ]);
    expect(second.exitCode).toBe(0);
    const stored = JSON.parse(
      readFileSync(registrationsFile('unknown-sid', 'd-explicit'), 'utf8')
    ) as Array<Record<string, unknown>>;
    expect(stored).toEqual([
      { pid: 10, name: 'one', url: 'http://localhost:1' },
      { pid: 11, name: 'two' }
    ]);
    expect('url' in (stored[1] ?? {})).toBe(false);
  });

  it('when a session is bound and PEAKS_DISPATCH_ID is set, should resolve both from disk and env', async () => {
    // given: a bound session and PEAKS_DISPATCH_ID=d-env
    // when: shutdown register runs without --dispatch-id
    // then: the registration lands under the bound session and env dispatch id
    seedSession('sid-bound');
    withEnv('PEAKS_DISPATCH_ID', 'd-env');
    const { exitCode, payload } = await runShutdown([
      'register',
      '--pid',
      '77',
      '--name',
      'mock-api'
    ]);
    expect(exitCode).toBe(0);
    expect(String(payload['file']).replace(/\\/g, '/')).toContain(
      '/.peaks/_runtime/sid-bound/dispatch/d-env/service-registrations.json'
    );
  });

  it('when --dispatch-id is empty, should fall back to PEAKS_DISPATCH_ID', async () => {
    // given: PEAKS_DISPATCH_ID=d-fallback and an empty --dispatch-id value
    // when: shutdown register runs
    // then: the empty flag is treated as absent and the env id is used
    withEnv('PEAKS_DISPATCH_ID', 'd-fallback');
    const { exitCode, payload } = await runShutdown([
      'register',
      '--pid',
      '5',
      '--name',
      'empty-flag',
      '--dispatch-id',
      ''
    ]);
    expect(exitCode).toBe(0);
    expect(String(payload['file']).replace(/\\/g, '/')).toContain(
      '/dispatch/d-fallback/service-registrations.json'
    );
  });
});

describe('Scenario: behavior — list and unregister', () => {
  it('when no registration file exists, should list an empty array', async () => {
    // given: a workspace with no service-registrations.json
    // when: shutdown list runs with --json
    // then: the envelope reports ok with an empty registrations array
    const { exitCode, payload } = await runShutdown(['list', '--json']);
    expect(exitCode).toBe(0);
    expect(payload).toMatchObject({
      ok: true,
      command: 'sub-agent.shutdown.list',
      data: { registrations: [] }
    });
  });

  it('when registrations exist, should list them without --json as the data object', async () => {
    // given: two registered services on the default dispatch id
    // when: shutdown list runs without --json
    // then: stdout data carries both registrations
    withEnv('PEAKS_DISPATCH_ID', undefined);
    await runShutdown(['register', '--pid', '21', '--name', 'a']);
    await runShutdown(['register', '--pid', '22', '--name', 'b']);
    const { exitCode, payload } = await runShutdown(['list']);
    expect(exitCode).toBe(0);
    expect(payload['registrations']).toEqual([
      { pid: 21, name: 'a' },
      { pid: 22, name: 'b' }
    ]);
  });

  it('when the registration file contains malformed JSON, should treat it as empty', async () => {
    // given: a corrupt service-registrations.json under the current dispatch id
    // when: shutdown list runs with --json
    // then: the malformed file is tolerated and an empty list is returned
    const file = registrationsFile('unknown-sid', 'current');
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, '{', 'utf8');
    withEnv('PEAKS_DISPATCH_ID', undefined);
    const { exitCode, payload } = await runShutdown(['list', '--json']);
    expect(exitCode).toBe(0);
    const data = payload['data'] as { registrations: unknown[] };
    expect(data.registrations).toEqual([]);
  });

  it('when unregister runs with no existing file, should create an empty registration file', async () => {
    // given: no registration file
    // when: shutdown unregister targets pid 999 on dispatch id d-none
    // then: the file is created with an empty array and the pid is echoed
    withEnv('PEAKS_DISPATCH_ID', undefined);
    const { exitCode, payload } = await runShutdown([
      'unregister',
      '--pid',
      '999',
      '--dispatch-id',
      'd-none'
    ]);
    expect(exitCode).toBe(0);
    expect(payload['removed']).toBe('999');
    const stored = JSON.parse(
      readFileSync(registrationsFile('unknown-sid', 'd-none'), 'utf8')
    ) as unknown[];
    expect(stored).toEqual([]);
  });

  it('when unregister targets one registered pid, should remove only that entry', async () => {
    // given: two registered services on dispatch id d-remove
    // when: shutdown unregister removes pid 111
    // then: only the 222 entry remains on disk
    await runShutdown(['register', '--pid', '111', '--name', 'keep', '--dispatch-id', 'd-remove']);
    await runShutdown(['register', '--pid', '222', '--name', 'keep', '--dispatch-id', 'd-remove']);
    const { exitCode } = await runShutdown([
      'unregister',
      '--pid',
      '111',
      '--dispatch-id',
      'd-remove'
    ]);
    expect(exitCode).toBe(0);
    const stored = JSON.parse(
      readFileSync(registrationsFile('unknown-sid', 'd-remove'), 'utf8')
    ) as Array<Record<string, unknown>>;
    expect(stored).toEqual([{ pid: 222, name: 'keep' }]);
  });
});

describe('Scenario: a11y — path guards and failure envelopes', () => {
  it('when register receives an unsafe dispatch id, should fail REGISTER_FAILED', async () => {
    // given: a dispatch id carrying a traversal segment
    // when: shutdown register runs
    // then: stderr names REGISTER_FAILED and the invalid dispatch id, exit 1
    const { stdout, stderr, exitCode } = await runShutdown([
      'register',
      '--pid',
      '1',
      '--name',
      'x',
      '--dispatch-id',
      '../escape'
    ]);
    expect(exitCode).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr.join('\n')).toContain('REGISTER_FAILED');
    expect(stderr.join('\n')).toContain('Invalid dispatch id');
  });

  it('when the bound session id is unsafe, should fail REGISTER_FAILED', async () => {
    // given: a session binding whose id contains a traversal segment
    // when: shutdown register runs with a safe dispatch id
    // then: the session-id guard refuses and REGISTER_FAILED is reported
    seedSession('../evil');
    const { stderr, exitCode } = await runShutdown([
      'register',
      '--pid',
      '1',
      '--name',
      'x',
      '--dispatch-id',
      'safe'
    ]);
    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain('REGISTER_FAILED');
    expect(stderr.join('\n')).toContain('Invalid session id');
  });

  it('when unregister receives an unsafe dispatch id, should fail UNREGISTER_FAILED', async () => {
    // given: a dispatch id carrying a traversal segment
    // when: shutdown unregister runs
    // then: stderr names UNREGISTER_FAILED and exit code is 1
    const { stderr, exitCode } = await runShutdown([
      'unregister',
      '--pid',
      '1',
      '--dispatch-id',
      '../escape'
    ]);
    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain('UNREGISTER_FAILED');
  });

  it('when list receives an unsafe dispatch id, should fail LIST_FAILED as JSON', async () => {
    // given: an unsafe dispatch id with --json
    // when: shutdown list runs
    // then: the JSON envelope carries LIST_FAILED and exit code is 1
    const { exitCode, payload } = await runShutdown([
      'list',
      '--dispatch-id',
      '../escape',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(payload).toMatchObject({ ok: false, code: 'LIST_FAILED' });
    expect(String(payload['message'])).toContain('Invalid dispatch id');
  });
});

describe('Scenario: integration — parent fallback registration', () => {
  it('when no sub-agent parent exists, should mount under a standalone parent and run list', async () => {
    // given: a bare commander program without a sub-agent group
    // when: registerSubAgentShutdownCommands runs and list is parsed
    // then: the standalone parent owns the shutdown verbs and list succeeds
    const { io } = makeCapturedIo();
    const program = new Command();
    registerSubAgentShutdownCommands(program, io);
    const standalone = program.commands.find(
      (candidate) => candidate.name() === 'sub-agent-shutdown'
    );
    expect(standalone).toBeDefined();
    const shutdown = standalone?.commands.find((candidate) => candidate.name() === 'shutdown');
    expect(shutdown?.commands.map((candidate) => candidate.name())).toEqual([
      'register',
      'unregister',
      'list'
    ]);
    const { exitCode, payload } = await runShutdown(['list', '--json'], {
      existingParent: false
    });
    expect(exitCode).toBe(0);
    expect(payload).toMatchObject({ ok: true, command: 'sub-agent.shutdown.list' });
  });
});
