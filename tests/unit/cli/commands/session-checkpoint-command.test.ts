// tests/unit/cli/commands/session-checkpoint-command.test.ts
//
// `peaks session checkpoint` through the registered Commander tree: canonical
// session resolution, session-id refusal, reason validation, list splitting,
// JSON/human render paths and the exit-code contract.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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
import { registerSessionCheckpointCommand } from '../../../../src/cli/commands/session-checkpoint-command.js';

declareDimensions('tests/unit/cli/commands/session-checkpoint-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;
let savedPeaksCaller: string | undefined;
let savedClaudeSid: string | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-session-checkpoint-cmd-');
  savedExitCode = process.exitCode;
  process.exitCode = undefined;
  savedPeaksCaller = process.env['PEAKS_CALLER_ID'];
  savedClaudeSid = process.env['CLAUDE_CODE_SESSION_ID'];
  delete process.env['PEAKS_CALLER_ID'];
  delete process.env['CLAUDE_CODE_SESSION_ID'];
});

afterEach(() => {
  process.exitCode = savedExitCode;
  if (savedPeaksCaller === undefined) delete process.env['PEAKS_CALLER_ID'];
  else process.env['PEAKS_CALLER_ID'] = savedPeaksCaller;
  if (savedClaudeSid === undefined) delete process.env['CLAUDE_CODE_SESSION_ID'];
  else process.env['CLAUDE_CODE_SESSION_ID'] = savedClaudeSid;
  vi.restoreAllMocks();
  cleanupTmpWorkspace();
});

function writeCanonicalSession(root: string, sessionId: string): void {
  const runtime = join(root, '.peaks', '_runtime');
  mkdirSync(runtime, { recursive: true });
  writeFileSync(
    join(runtime, 'session.json'),
    JSON.stringify({ sessionId, projectRoot: root }),
    'utf8'
  );
}

async function run(args: readonly string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
}> {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
    out.push(String(chunk));
    return true;
  }) as never);
  vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
    err.push(String(chunk));
    return true;
  }) as never);
  const { io } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerSessionCheckpointCommand(program.command('session'), io);
  await program.parseAsync(['session', 'checkpoint', ...args], { from: 'user' });
  return {
    stdout: out.join(''),
    stderr: err.join(''),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(behavior) checkpoint writes with explicit and canonical sessions', () => {
  it('when an explicit session id is given, should write the snapshot with defaults', async () => {
    // given: a project root and an explicit valid session id
    // when: session checkpoint runs with --project and --session-id
    // then: the snapshot is written and the human line reports retained 1
    const result = await run(['--project', ws.path, '--session-id', 'sid-explicit']);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('checkpoint: ');
    expect(result.stdout).toContain('(reason=periodic, retained=1)');
    const dir = join(ws.path, '.peaks', '_runtime', 'sid-explicit', 'checkpoints');
    expect(readdirSync(dir).filter((name) => name.endsWith('.json'))).toHaveLength(1);
  });

  it('when --session-id is omitted, should resolve the canonical project session', async () => {
    // given: a canonical session.json binding in the project
    // when: session checkpoint runs without --session-id
    // then: the checkpoint lands under the bound session id
    writeCanonicalSession(ws.path, 'sid-canonical');
    const result = await run(['--project', ws.path, '--reason', 'context-fill']);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('(reason=context-fill, retained=1)');
    const dir = join(ws.path, '.peaks', '_runtime', 'sid-canonical', 'checkpoints');
    expect(existsSync(dir)).toBe(true);
  });

  it('when --project is omitted, should use the current working directory as project root', async () => {
    // given: a canonical session binding in the temporary cwd
    // when: session checkpoint runs without --project
    // then: the checkpoint is written under the cwd's runtime tree
    writeCanonicalSession(ws.path, 'sid-cwd');
    const result = await run(['--reason', 'periodic']);
    expect(result.exitCode).toBe(0);
    expect(existsSync(join(ws.path, '.peaks', '_runtime', 'sid-cwd', 'checkpoints'))).toBe(true);
  });

  it('when list options are supplied, should trim and drop blank entries in the snapshot', async () => {
    // given: newline-separated list values with blank lines and spaces
    // when: session checkpoint runs with --json and every optional field
    // then: the persisted snapshot carries trimmed non-empty arrays and text fields
    const result = await run([
      '--project',
      ws.path,
      '--session-id',
      'sid-lists',
      '--current-plan',
      'plan A',
      '--git-status',
      ' M file.ts',
      '--open-questions',
      'q1\n\n q2 \n',
      '--recent-decisions',
      'd1',
      '--recent-artifact-paths',
      'a/b.md',
      '--skills-active',
      'peaks-code',
      '--todo-state',
      'todo 1',
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    const envelope = JSON.parse(result.stdout) as {
      ok: boolean;
      data: { path: string; reason: string; totalRetained: number };
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.reason).toBe('periodic');
    const snapshot = JSON.parse(readFileSync(envelope.data.path, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(snapshot['currentPlan']).toBe('plan A');
    expect(snapshot['gitStatus']).toBe(' M file.ts');
    expect(snapshot['openQuestions']).toEqual(['q1', 'q2']);
    expect(snapshot['recentDecisions']).toEqual(['d1']);
    expect(snapshot['recentArtifactPaths']).toEqual(['a/b.md']);
    expect(snapshot['skillsActive']).toEqual(['peaks-code']);
    expect(snapshot['todoState']).toEqual(['todo 1']);
  });

  it('when the reason option is set, should record the requested reason', async () => {
    // given: an explicit session and the user-pause reason
    // when: session checkpoint runs with --reason user-pause --json
    // then: the envelope reports the requested reason and retained count
    const result = await run([
      '--project',
      ws.path,
      '--session-id',
      'sid-reason',
      '--reason',
      'user-pause',
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as {
      ok: boolean;
      data: { reason: string; totalRetained: number };
    };
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.reason).toBe('user-pause');
    expect(envelope.data.totalRetained).toBe(1);
  });
});

describe('(render) JSON envelopes and human output', () => {
  it('when --json is set on a successful write, should emit an ok envelope with data', async () => {
    // given: a project with no session binding
    // when: session checkpoint runs with an explicit session id and --json
    // then: stdout is parseable JSON wrapping the checkpoint result
    const result = await run(['--project', ws.path, '--session-id', 'sid-json', '--json']);
    const envelope = JSON.parse(result.stdout) as {
      ok: boolean;
      data: { sessionId: string; path: string };
    };
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.sessionId).toBe('sid-json');
    expect(envelope.data.path).toContain('sid-json/checkpoints/');
  });

  it('when the reason is unknown in JSON mode, should emit INVALID_REASON and exit 1', async () => {
    // given: an explicit session and an unknown reason
    // when: session checkpoint runs with --reason bogus --json
    // then: the stdout envelope carries INVALID_REASON and the exit code is 1
    const result = await run([
      '--project',
      ws.path,
      '--session-id',
      'sid-bad-reason',
      '--reason',
      'bogus',
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as { ok: boolean; error: string };
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.error).toContain('INVALID_REASON');
    expect(envelope.error).toContain('context-fill, periodic');
  });

  it('when the reason is unknown in human mode, should write INVALID_REASON to stderr and exit 1', async () => {
    // given: an explicit session and an unknown reason
    // when: session checkpoint runs without --json
    // then: stderr names INVALID_REASON and stdout stays empty
    const result = await run([
      '--project',
      ws.path,
      '--session-id',
      'sid-bad-reason',
      '--reason',
      'bogus'
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('INVALID_REASON');
    expect(result.stdout).toBe('');
  });

  it('when no active session exists in JSON mode, should emit NO_ACTIVE_SESSION and exit 1', async () => {
    // given: a project with no session binding
    // when: session checkpoint runs without --session-id and with --json
    // then: the stdout envelope carries NO_ACTIVE_SESSION and exit code 1
    const result = await run(['--project', ws.path, '--json']);
    const envelope = JSON.parse(result.stdout) as { ok: boolean; error: string };
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.error).toContain('NO_ACTIVE_SESSION');
  });

  it('when no active session exists in human mode, should write NO_ACTIVE_SESSION to stderr', async () => {
    // given: a project with no session binding
    // when: session checkpoint runs without --session-id and without --json
    // then: stderr names NO_ACTIVE_SESSION and exit code is 1
    const result = await run(['--project', ws.path]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('NO_ACTIVE_SESSION');
  });
});

describe('(integration) invalid session ids reach the service refusal', () => {
  it('when an unsafe session id is passed in JSON mode, should emit an error envelope', async () => {
    // given: a traversal-shaped session id
    // when: session checkpoint runs with --session-id ../escape --json
    // then: the service refusal is wrapped in a JSON error envelope and exit 1
    const result = await run(['--project', ws.path, '--session-id', '../escape', '--json']);
    const envelope = JSON.parse(result.stdout) as { ok: boolean; error: string };
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.error).toContain('Invalid session id: ../escape');
  });

  it('when an unsafe session id is passed in human mode, should write the refusal to stderr', async () => {
    // given: a traversal-shaped session id
    // when: session checkpoint runs with --session-id ../escape
    // then: stderr names the invalid session id and exit code is 1
    const result = await run(['--project', ws.path, '--session-id', '../escape']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('Invalid session id: ../escape');
  });
});

describe('(a11y) command help and user-facing text', () => {
  it('when the command is registered, should describe the retained checkpoint cap', () => {
    // given: a fresh program and a captured io
    // when: registerSessionCheckpointCommand registers the checkpoint command
    // then: its description names the retained maximum and the checkpoint path shape
    const { io } = makeCapturedIo();
    const program = new Command();
    registerSessionCheckpointCommand(program.command('session'), io);
    const session = program.commands.find((c) => c.name() === 'session');
    const checkpoint = session?.commands.find((c) => c.name() === 'checkpoint');
    expect(checkpoint?.description()).toContain('max 10 retained');
    expect(checkpoint?.description()).toContain('_runtime/<sessionId>/checkpoints/<iso>.json');
    const longs = checkpoint?.options.map((o) => o.long) ?? [];
    expect(longs).toEqual(
      expect.arrayContaining([
        '--reason',
        '--project',
        '--session-id',
        '--current-plan',
        '--open-questions',
        '--recent-decisions',
        '--recent-artifact-paths',
        '--git-status',
        '--skills-active',
        '--todo-state',
        '--json'
      ])
    );
  });
});
