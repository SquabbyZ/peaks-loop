// tests/unit/cli/commands/adapter-commands-s2a.test.ts
//
// `peaks adapter list|register` through the registered Commander commands
// against temp project roots. Exercises the real AdapterRegistry persistence
// under `.peaks/runtime/adapters.json` and the failure envelopes for corrupt
// registries and invalid records.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

import { registerAdapterS2ACommands } from '../../../../src/cli/commands/adapter-commands-s2a.js';

declareDimensions('tests/unit/cli/commands/adapter-commands-s2a.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let project: string;
let savedExitCode: number | string | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-adapter-cmd-');
  project = join(ws.path, 'project');
  mkdirSync(project, { recursive: true });
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

async function run(
  args: readonly string[],
  relaxRequired = false
): Promise<{
  stdout: string[];
  stderr: string[];
  exitCode: number;
  envelope: Record<string, unknown>;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerAdapterS2ACommands(program, io);
  if (relaxRequired) {
    const adapterCmd = program.commands.find((cmd) => cmd.name() === 'adapter');
    const registerCmd = adapterCmd?.commands.find((cmd) => cmd.name() === 'register');
    for (const option of registerCmd?.options ?? []) {
      (option as { mandatory: boolean }).mandatory = false;
    }
  }
  await program.parseAsync(['node', 'peaks', 'adapter', ...args], { from: 'node' });
  const last = captured.stdout[captured.stdout.length - 1] ?? '{}';
  let envelope: Record<string, unknown> = {};
  try {
    envelope = JSON.parse(last) as Record<string, unknown>;
  } catch {
    envelope = {};
  }
  return {
    stdout: captured.stdout,
    stderr: captured.stderr,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0,
    envelope
  };
}

describe('(behavior) adapter register', () => {
  it('when a minimal record is registered, should persist it and report created', async () => {
    // given: a temp project and a valid id/binary pair
    // when: adapter register runs with --json
    // then: the envelope reports created true and the registry file contains the record
    const res = await run([
      'register',
      '--id',
      'my-cli',
      '--binary',
      'my-cli',
      '--project',
      project,
      '--json'
    ]);
    expect(res.exitCode).toBe(0);
    expect(res.envelope).toMatchObject({
      ok: true,
      command: 'adapter.register',
      data: { created: true }
    });
    const adapter = (res.envelope['data'] as Record<string, unknown>)['adapter'] as Record<
      string,
      unknown
    >;
    expect(adapter).toEqual({ id: 'my-cli', displayName: 'my-cli', binary: 'my-cli' });
    const file = join(project, '.peaks', 'runtime', 'adapters.json');
    expect(readFileSync(file, 'utf8')).toContain('my-cli');
  });

  it('when --name and repeated --arg are supplied, should store displayName and args', async () => {
    // given: explicit display name and two repeated --arg values
    // when: adapter register runs
    // then: the stored record carries the name and args array
    const res = await run([
      'register',
      '--id',
      'vendor',
      '--name',
      'Vendor CLI',
      '--binary',
      'vendor-bin',
      '--arg',
      'fast',
      '--arg',
      'quiet',
      '--project',
      project,
      '--json'
    ]);
    expect(res.exitCode).toBe(0);
    const adapter = (res.envelope['data'] as Record<string, unknown>)['adapter'] as Record<
      string,
      unknown
    >;
    expect(adapter).toEqual({
      id: 'vendor',
      displayName: 'Vendor CLI',
      binary: 'vendor-bin',
      args: ['fast', 'quiet']
    });
  });

  it('when the same id is registered twice without --force, should warn and keep the original', async () => {
    // given: an already-registered adapter id
    // when: adapter register runs again without --force
    // then: created is false, a warning explains --force, and the old binary remains
    await run([
      'register',
      '--id',
      'vendor',
      '--binary',
      'first-bin',
      '--project',
      project,
      '--json'
    ]);
    const res = await run([
      'register',
      '--id',
      'vendor',
      '--binary',
      'second-bin',
      '--project',
      project,
      '--json'
    ]);
    expect(res.exitCode).toBe(0);
    expect(res.envelope).toMatchObject({ ok: true, data: { created: false } });
    const warnings = res.envelope['warnings'] as string[];
    expect(warnings[0]).toContain('already registered; pass --force to overwrite');
    const adapter = (res.envelope['data'] as Record<string, unknown>)['adapter'] as Record<
      string,
      unknown
    >;
    expect(adapter['binary']).toBe('first-bin');
  });

  it('when --force is supplied for an existing id, should overwrite without the duplicate warning', async () => {
    // given: an already-registered adapter id
    // when: adapter register runs again with --force and a new binary
    // then: the record is replaced and warnings are empty
    await run([
      'register',
      '--id',
      'vendor',
      '--binary',
      'first-bin',
      '--project',
      project,
      '--json'
    ]);
    const res = await run([
      'register',
      '--id',
      'vendor',
      '--binary',
      'second-bin',
      '--name',
      'Replaced',
      '--force',
      '--project',
      project,
      '--json'
    ]);
    expect(res.exitCode).toBe(0);
    expect(res.envelope['warnings']).toEqual([]);
    const adapter = (res.envelope['data'] as Record<string, unknown>)['adapter'] as Record<
      string,
      unknown
    >;
    expect(adapter['binary']).toBe('second-bin');
    expect(adapter['displayName']).toBe('Replaced');
  });

  it('when the binary is a path, should reject with INVALID_ADAPTER_RECORD', async () => {
    // given: a binary value containing a path separator
    // when: adapter register runs
    // then: it exits 1 with INVALID_ADAPTER_RECORD and the id in data
    const res = await run([
      'register',
      '--id',
      'vendor',
      '--binary',
      '/usr/bin/vendor',
      '--project',
      project,
      '--json'
    ]);
    expect(res.exitCode).toBe(1);
    expect(res.envelope).toMatchObject({
      ok: false,
      command: 'adapter.register',
      code: 'INVALID_ADAPTER_RECORD',
      data: { id: 'vendor' }
    });
    const actions = res.envelope['nextActions'] as string[];
    expect(actions[0]).toContain('--id with /^[a-z0-9][a-z0-9._-]*$/');
  });

  it('when --project is omitted, should resolve the registry under the current directory', async () => {
    // given: cwd is the temp workspace and no --project flag
    // when: adapter register runs
    // then: the registry file is written under the cwd project
    const res = await run(['register', '--id', 'cwd-cli', '--binary', 'cwd-bin', '--json']);
    expect(res.exitCode).toBe(0);
    const file = join(ws.path, '.peaks', 'runtime', 'adapters.json');
    expect(readFileSync(file, 'utf8')).toContain('cwd-cli');
  });

  it('when --project is an empty string, should fall back to the current directory', async () => {
    // given: an empty --project value passed on the command line
    // when: adapter register runs
    // then: the registry is still resolved from cwd and the command succeeds
    const res = await run([
      'register',
      '--id',
      'empty-project-cli',
      '--binary',
      'empty-bin',
      '--project',
      '',
      '--json'
    ]);
    expect(res.exitCode).toBe(0);
    const file = join(ws.path, '.peaks', 'runtime', 'adapters.json');
    expect(readFileSync(file, 'utf8')).toContain('empty-project-cli');
  });

  it('when mandatory flags are missing, should fall back to empty values and reject the record', async () => {
    // given: a register invocation with --arg but no --id, --name, or --binary
    // when: the action handler builds the record from missing fields
    // then: it rejects with INVALID_ADAPTER_RECORD instead of persisting
    const res = await run(['register', '--arg', 'x', '--project', project, '--json'], true);
    expect(res.exitCode).toBe(1);
    expect(res.envelope).toMatchObject({
      ok: false,
      code: 'INVALID_ADAPTER_RECORD',
      data: { id: '' }
    });
  });

  it('when no flags at all are supplied, should fall back to empty values and reject the record', async () => {
    // given: a register invocation with no id, name, binary, or arg flags
    // when: the action handler builds the record from missing fields
    // then: it rejects with INVALID_ADAPTER_RECORD instead of persisting
    const res = await run(['register', '--project', project, '--json'], true);
    expect(res.exitCode).toBe(1);
    expect(res.envelope).toMatchObject({
      ok: false,
      code: 'INVALID_ADAPTER_RECORD',
      data: { id: '' }
    });
  });
});

describe('(render) adapter list', () => {
  it('when no adapters are registered, should report an empty list and onboarding hint', async () => {
    // given: a fresh project with no registry file
    // when: adapter list runs with --json
    // then: count is 0 and the next action suggests registering one
    const res = await run(['list', '--project', project, '--json']);
    expect(res.exitCode).toBe(0);
    expect(res.envelope).toMatchObject({
      ok: true,
      command: 'adapter.list',
      data: { projectRoot: project, records: [], count: 0 }
    });
    const actions = res.envelope['nextActions'] as string[];
    expect(actions[0]).toContain('No adapters registered yet');
  });

  it('when adapters are registered, should list them and hide the empty hint', async () => {
    // given: a registered vendor adapter persisted on disk
    // when: adapter list runs with --json
    // then: count is 1 and the next action names the runtime compact invocation
    await run([
      'register',
      '--id',
      'vendor',
      '--binary',
      'vendor-bin',
      '--project',
      project,
      '--json'
    ]);
    const res = await run(['list', '--project', project, '--json']);
    expect(res.exitCode).toBe(0);
    expect(res.envelope).toMatchObject({ ok: true, data: { count: 1 } });
    const actions = res.envelope['nextActions'] as string[];
    expect(actions[0]).toContain('peaks runtime compact --via <id>');
  });

  it('when --json is omitted, should print the data block and a next line', async () => {
    // given: a fresh project and the default human output mode
    // when: adapter list runs
    // then: stdout contains the serialized data followed by the next-action hint
    const res = await run(['list', '--project', project]);
    expect(res.exitCode).toBe(0);
    const text = res.stdout.join('\n');
    expect(text).toContain('"count": 0');
    expect(text).toContain('next: No adapters registered yet');
  });
});

describe('(a11y) adapter failures', () => {
  it('when the registry file is corrupt, list should fail with ADAPTER_LIST_FAILED', async () => {
    // given: a malformed adapters.json under the project
    // when: adapter list runs
    // then: it exits 1 with ADAPTER_LIST_FAILED
    const runtimeDir = join(project, '.peaks', 'runtime');
    mkdirSync(runtimeDir, { recursive: true });
    writeFileSync(join(runtimeDir, 'adapters.json'), '{broken', 'utf8');
    const res = await run(['list', '--project', project, '--json']);
    expect(res.exitCode).toBe(1);
    expect(res.envelope).toMatchObject({
      ok: false,
      command: 'adapter.list',
      code: 'ADAPTER_LIST_FAILED'
    });
    expect(String(res.envelope['message'])).toContain('not valid JSON');
  });

  it('when the registry file is corrupt, register should fail with ADAPTER_REGISTER_FAILED', async () => {
    // given: a malformed adapters.json under the project
    // when: adapter register runs
    // then: it exits 1 with ADAPTER_REGISTER_FAILED
    const runtimeDir = join(project, '.peaks', 'runtime');
    mkdirSync(runtimeDir, { recursive: true });
    writeFileSync(join(runtimeDir, 'adapters.json'), '{broken', 'utf8');
    const res = await run([
      'register',
      '--id',
      'vendor',
      '--binary',
      'vendor-bin',
      '--project',
      project,
      '--json'
    ]);
    expect(res.exitCode).toBe(1);
    expect(res.envelope).toMatchObject({
      ok: false,
      command: 'adapter.register',
      code: 'ADAPTER_REGISTER_FAILED'
    });
  });

  it('when the registry parent path is a file, list should fail with ADAPTER_LIST_FAILED', async () => {
    // given: a regular file named .peaks so mkdir of .peaks/runtime fails
    // when: adapter list runs
    // then: it exits 1 with ADAPTER_LIST_FAILED instead of throwing
    writeFileSync(join(project, '.peaks'), 'not a directory', 'utf8');
    const res = await run(['list', '--project', project, '--json']);
    expect(res.exitCode).toBe(1);
    expect(res.envelope).toMatchObject({
      ok: false,
      command: 'adapter.list',
      code: 'ADAPTER_LIST_FAILED'
    });
  });
});
