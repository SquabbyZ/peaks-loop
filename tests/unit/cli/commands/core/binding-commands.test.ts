// tests/unit/cli/commands/core/binding-commands.test.ts
//
// `peaks binding status` through its registered Commander command: JSON and
// --format json envelopes, the table renderer, empty-instance handling, stale
// warnings, no-binding failure and project-root discovery fallbacks.

import { Command } from 'commander';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/core/binding-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

import { registerBindingCommands } from '../../../../../src/cli/commands/core/binding-commands.js';
import { writeBinding } from '../../../../../src/services/session/binding-store.js';
import type {
  Binding,
  InstanceRecord
} from '../../../../../src/services/session/binding-store-schema.js';

const ISO = '2026-01-01T00:00:00.000Z';
const ENV_KEYS = ['PEAKS_OUTER_SESSION_ID', 'CLAUDE_CODE_SESSION_ID'] as const;

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings?: string[];
  nextActions?: string[];
};

type RunResult = {
  captured: CapturedIo;
  exitCode: number;
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;
let savedEnv: Record<string, string | undefined> = {};

function makeInstance(overrides: Partial<InstanceRecord> = {}): InstanceRecord {
  return {
    startedAt: ISO,
    roles: ['rd'],
    callerId: 'outer-1#100',
    lastHeartbeat: ISO,
    ...overrides
  };
}

function makeBinding(
  instances: Record<string, InstanceRecord>,
  overrides: Partial<Binding> = {}
): Binding {
  return {
    ownerHint: 'outer-1#100',
    pid: 4242,
    lastHeartbeat: ISO,
    scope: ws.path,
    instances,
    ...overrides
  };
}

async function runBinding(args: readonly string[]): Promise<RunResult> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command('peaks');
  program.exitOverride();
  registerBindingCommands(program, io);
  await program.parseAsync(['binding', 'status', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  return { captured, exitCode };
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

beforeEach(() => {
  ws = useTmpWorkspace('peaks-binding-commands-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

describe('(behavior) binding status envelopes', () => {
  it('when the commands are registered, should expose status with its options', () => {
    // given: a fresh program
    // when: registerBindingCommands attaches the binding group
    // then: binding status carries project, format and json flags
    const { io } = makeCapturedIo();
    const program = new Command('peaks');
    registerBindingCommands(program, io);
    const binding = program.commands.find((command) => command.name() === 'binding');
    const status = binding?.commands.find((command) => command.name() === 'status');
    expect(binding?.commands.map((command) => command.name())).toEqual(['status']);
    expect(status?.options.map((option) => option.long)).toEqual([
      '--project',
      '--format',
      '--json'
    ]);
    expect(status?.description()).toContain('Print the current binding-store contents');
  });

  it('when --json is set and no binding exists, should emit a null payload with a note', async () => {
    // given: a project root without a binding file
    // when: binding status runs with --json
    // then: the payload reports binding null, source none and the init hint
    const run = await runBinding(['--project', ws.path, '--json']);
    expect(run.exitCode).toBe(0);
    expect(run.captured.stderr).toEqual([]);
    expect(envelopeOf(run.captured)).toMatchObject({
      ok: true,
      command: 'binding.status',
      data: {
        binding: null,
        source: 'none',
        projectRoot: ws.path,
        stale: false,
        outerSessionId: 'unknown'
      },
      warnings: [],
      nextActions: []
    });
    expect((envelopeOf(run.captured).data as Record<string, unknown>).note).toBe(
      'no binding found; run `peaks workspace init --project <repo>` to create one'
    );
  });

  it('when --format json is used with a binding, should emit the binding payload', async () => {
    // given: a canonical binding whose caller matches the outer session id
    // when: binding status runs with --format json
    // then: the binding is reported as canonical, fresh and without a note
    process.env.PEAKS_OUTER_SESSION_ID = 'outer-1';
    const binding = makeBinding({ 'sid-a': makeInstance() });
    writeBinding(ws.path, binding);
    const run = await runBinding(['--project', ws.path, '--format', 'json']);
    expect(run.exitCode).toBe(0);
    expect(run.captured.stderr).toEqual([]);
    const envelope = envelopeOf(run.captured);
    expect(envelope.data).toMatchObject({
      binding,
      source: 'canonical',
      projectRoot: ws.path,
      stale: false,
      outerSessionId: 'outer-1'
    });
    expect(envelope.data).not.toHaveProperty('note');
  });

  it('when table mode finds no binding, should fail NO_BINDING and exit 1', async () => {
    // given: a project root without a binding file
    // when: binding status runs in table mode
    // then: NO_BINDING and the init action are written to stderr with exit 1
    const run = await runBinding(['--project', ws.path]);
    expect(run.exitCode).toBe(1);
    expect(run.captured.stdout).toEqual([]);
    expect(run.captured.stderrText()).toContain('NO_BINDING: no binding found for the project');
    expect(run.captured.stderrText()).toContain(
      '- Run `peaks workspace init --project <repo>` to create one'
    );
  });
});

describe('(render) and (integration) binding table and root resolution', () => {
  it('when table mode has instances, should render the table, source and count', async () => {
    // given: a binding with two instances and a matching outer session prefix
    // when: binding status runs in table mode
    // then: the table rows, canonical source and instance count reach stdout without warnings
    process.env.PEAKS_OUTER_SESSION_ID = 'outer-1';
    writeBinding(
      ws.path,
      makeBinding({
        'sid-a': makeInstance({ roles: ['rd', 'qa'] }),
        'sid-b': makeInstance({ callerId: 'other#2', roles: [] })
      })
    );
    const run = await runBinding(['--project', ws.path]);
    expect(run.exitCode).toBe(0);
    expect(run.captured.stderr).toEqual([]);
    expect(run.captured.stdout).toHaveLength(3);
    expect(run.captured.stdout[0]).toContain('sid');
    expect(run.captured.stdout[0]).toContain('callerId');
    expect(run.captured.stdout[0]).toContain('sid-a');
    expect(run.captured.stdout[0]).toContain('outer-1#100');
    expect(run.captured.stdout[0]).toContain('rd,qa');
    expect(run.captured.stdout[0]).toContain('sid-b');
    expect(run.captured.stdout[1]).toContain('source: canonical');
    expect(run.captured.stdout[2]).toContain('instances: 2');
  });

  it('when the outer session mismatches every instance, should warn stale on stderr', async () => {
    // given: a binding whose caller id does not match the outer session
    // when: binding status runs in table mode
    // then: the stale warning names the outer session id on stderr
    process.env.PEAKS_OUTER_SESSION_ID = 'other-session';
    writeBinding(ws.path, makeBinding({ 'sid-a': makeInstance() }));
    const run = await runBinding(['--project', ws.path]);
    expect(run.exitCode).toBe(0);
    expect(run.captured.stderrText()).toContain('other-session');
    expect(run.captured.stderrText()).toContain('this binding is stale');
    expect(run.captured.stdout[1]).toContain('source: canonical');
  });

  it('when a binding has no instances, should print the empty note and stale warning', async () => {
    // given: a valid binding with an empty instance map
    // when: binding status runs in table mode
    // then: stdout reports the empty-instance note and zero instances
    process.env.PEAKS_OUTER_SESSION_ID = 'outer-1';
    writeBinding(ws.path, makeBinding({}));
    const run = await runBinding(['--project', ws.path]);
    expect(run.exitCode).toBe(0);
    expect(run.captured.stdout[0]).toBe('  (binding has no instances)');
    expect(run.captured.stdout[1]).toContain('source: canonical');
    expect(run.captured.stdout[2]).toContain('instances: 0');
    expect(run.captured.stderrText()).toContain('this binding is stale');
  });

  it('when --project is omitted inside a git root, should resolve that git root', async () => {
    // given: the temp workspace carries a .git directory and a binding
    // when: binding status runs without --project
    // then: the resolved project root is the workspace
    mkdirSync(join(ws.path, '.git'));
    writeBinding(ws.path, makeBinding({ 'sid-a': makeInstance() }));
    const run = await runBinding(['--json']);
    expect(run.exitCode).toBe(0);
    expect(envelopeOf(run.captured).data).toMatchObject({ projectRoot: ws.path });
  });

  it('when --project is omitted outside any project marker, should fall back to cwd', async () => {
    // given: a fresh workspace with no git, config or runtime marker
    // when: binding status runs without --project
    // then: the payload reports cwd as project root and no binding
    const run = await runBinding(['--json']);
    expect(run.exitCode).toBe(0);
    expect(envelopeOf(run.captured).data).toMatchObject({
      projectRoot: ws.path,
      binding: null,
      source: 'none'
    });
  });

  it('when a legacy marker is removed, should still resolve the runtime root after cleanup', async () => {
    // given: a workspace whose .git directory is deleted before the query
    // when: binding status runs without --project
    // then: the result is still scoped to the workspace
    const gitDir = join(ws.path, '.git');
    mkdirSync(gitDir);
    rmSync(gitDir, { recursive: true, force: true });
    const run = await runBinding(['--json']);
    expect(run.exitCode).toBe(0);
    expect(envelopeOf(run.captured).data).toMatchObject({ projectRoot: ws.path });
  });
});
