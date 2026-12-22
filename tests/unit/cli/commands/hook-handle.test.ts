// tests/unit/cli/commands/hook-handle.test.ts
//
// `peaks hook handle`: stdin payload parsing, IDE detection, tool-face gate,
// Bash code-ban + SOP gate dispatch, login-gate warning, root-pollution deny,
// allow/deny rendering and the fail-open error envelope.
//
// Dimensions covered: behavior, render, integration, a11y.

import { EventEmitter } from 'node:events';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/hook-handle.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type EnforceReply = { decision: 'allow' | 'deny'; reason?: string };

const control = vi.hoisted(() => ({
  face: { handled: false, reason: '' },
  callerLease: false,
  peaksLease: false,
  activeSkill: {
    skill: null as string | null,
    callerId: null as string | null,
    sessionId: null as string | null,
    mode: null as string | null,
    source: 'none' as 'env' | 'file' | 'canonical' | 'none'
  },
  enforce: (_root: string, _cmd: string): Promise<EnforceReply> =>
    Promise.resolve({ decision: 'allow' }),
  enforceCalls: [] as string[]
}));

vi.mock('../../../../src/services/hooks/tool-face-gate.js', () => ({
  handleToolFaceGate: () =>
    control.face.handled
      ? { handled: true, decision: 'deny', reason: control.face.reason }
      : { handled: false }
}));

vi.mock('../../../../src/services/audit/enforcers/active-skill-resolver.js', () => ({
  hasLeaseForCaller: () => control.callerLease,
  hasPeaksLeaseInSession: () => control.peaksLease,
  resolveActiveSkillForCaller: () => control.activeSkill
}));

vi.mock('../../../../src/services/sop/gate-enforce-service.js', () => ({
  enforceBashCommand: (root: string, command: string) => {
    control.enforceCalls.push(command);
    return control.enforce(root, command);
  }
}));

import { registerHookHandleCommand } from '../../../../src/cli/commands/hook-handle.js';

const ADAPTER_ENV_VARS = [
  'CLAUDE_PROJECT_DIR',
  'TRAE_PROJECT_DIR',
  'CURSOR_PROJECT_DIR',
  'CODEX_PROJECT_DIR',
  'HERMES_PROJECT_DIR',
  'OPENCLAW_PROJECT_DIR',
  'QODER_PROJECT_DIR',
  'TONGYI_LINGMA_PROJECT_DIR',
  'ZCODE_PROJECT_DIR'
];

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-hook-handle-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.face = { handled: false, reason: '' };
  control.callerLease = false;
  control.peaksLease = false;
  control.activeSkill = {
    skill: null,
    callerId: null,
    sessionId: null,
    mode: null,
    source: 'none'
  };
  control.enforce = () => Promise.resolve({ decision: 'allow' });
  control.enforceCalls = [];
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function clearAdapterEnv(overrides: Record<string, string | undefined> = {}): void {
  for (const name of ADAPTER_ENV_VARS) {
    withEnv(name, overrides[name]);
  }
}

async function runHook(
  args: readonly string[],
  stdin: string,
  envOverrides: Record<string, string | undefined> = {}
): Promise<CapturedIo> {
  clearAdapterEnv(envOverrides);
  withEnv('PEAKS_HOOK_STDIN', stdin);
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerHookHandleCommand(program, io);
  await program.parseAsync(['hook', 'handle', '--project', ws.path, ...args], { from: 'user' });
  return captured;
}

async function runWithFakeStdin(fake: unknown): Promise<CapturedIo> {
  clearAdapterEnv();
  withEnv('PEAKS_HOOK_STDIN', undefined);
  const descriptor = Object.getOwnPropertyDescriptor(process, 'stdin');
  Object.defineProperty(process, 'stdin', { value: fake, configurable: true });
  try {
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerHookHandleCommand(program, io);
    await program.parseAsync(['hook', 'handle', '--project', ws.path, '--json'], { from: 'user' });
    return captured;
  } finally {
    if (descriptor) Object.defineProperty(process, 'stdin', descriptor);
  }
}

function fakeStdin(
  emits: Array<[string, unknown[]]>,
  isTTY = false
): EventEmitter & { isTTY?: boolean; setEncoding: ReturnType<typeof vi.fn> } {
  const fake = new EventEmitter() as EventEmitter & {
    isTTY?: boolean;
    setEncoding: ReturnType<typeof vi.fn>;
  };
  fake.isTTY = isTTY;
  fake.setEncoding = vi.fn();
  const originalOn = fake.on.bind(fake);
  let scheduled = false;
  fake.on = ((event: string, listener: (...args: unknown[]) => void) => {
    originalOn(event, listener);
    if (!scheduled) {
      scheduled = true;
      queueMicrotask(() => {
        for (const [name, args] of emits) fake.emit(name, ...args);
      });
    }
    return fake;
  }) as typeof fake.on;
  return fake;
}

function lastJson(captured: CapturedIo): Record<string, unknown> {
  const last = captured.stdout[captured.stdout.length - 1] ?? '{}';
  return JSON.parse(last) as Record<string, unknown>;
}

function stdoutJson(captured: CapturedIo, index = 0): Record<string, unknown> {
  const raw = captured.stdout[index] ?? '{}';
  return JSON.parse(raw) as Record<string, unknown>;
}

function bashPayload(command: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ tool_name: 'Bash', tool_input: { command }, ...extra });
}

describe('(behavior) payload dispatch and enforcer outcomes', () => {
  it('when a Read tool payload arrives, should allow it', async () => {
    // given: a Claude-shaped Read payload and no face gate
    // when: hook handle runs with --json
    // then: the envelope reports an allow decision for Read
    const captured = await runHook(
      ['--json'],
      JSON.stringify({ tool_name: 'Read', tool_input: {} })
    );
    expect(lastJson(captured)).toMatchObject({
      ok: true,
      data: { ide: 'claude-code', tool: 'Read', decision: 'allow' }
    });
  });

  it('when a Write targets an unallowlisted root file, should deny with no-root-pollution', async () => {
    // given: a Write payload whose absolute target is at the project root
    // when: hook handle runs with --json
    // then: the decision is deny with the no-root-pollution enforcer
    const filePath = join(ws.path, 'notes.md');
    const captured = await runHook(
      ['--json'],
      JSON.stringify({ tool_name: 'Write', tool_input: { file_path: filePath } })
    );
    const decision = stdoutJson(captured);
    expect(decision).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' }
    });
    expect(JSON.stringify(decision)).toContain('no-root-pollution');
    const hint = JSON.parse(captured.stderr[captured.stderr.length - 1] ?? '{}') as {
      data: { enforcer: string; decision: string };
    };
    expect(hint.data).toMatchObject({ decision: 'deny', enforcer: 'no-root-pollution' });
  });

  it('when a Write targets a non-root path, should allow it', async () => {
    // given: a Write payload targeting docs/note.md inside the project
    // when: hook handle runs
    // then: root pollution allows and the decision is allow
    const filePath = join(ws.path, 'docs', 'note.md');
    const captured = await runHook(
      ['--json'],
      JSON.stringify({ tool_name: 'Write', tool_input: { file_path: filePath } })
    );
    expect(lastJson(captured)).toMatchObject({
      data: { decision: 'allow', tool: 'Write' }
    });
  });

  it('when a Bash command matches the code ban for a scoped caller, should deny before SOP', async () => {
    // given: a lease-owning caller resolving the peaks-code skill
    // when: hook handle receives git commit from that session
    // then: it denies with code-ban and never calls the SOP enforce service
    control.callerLease = true;
    control.peaksLease = true;
    control.activeSkill = {
      skill: 'peaks-code',
      callerId: 'caller-1',
      sessionId: 'sid-1',
      mode: null,
      source: 'canonical'
    };
    const captured = await runHook(
      ['--json'],
      bashPayload('git commit -m test', { session_id: 'caller-1' })
    );
    const hint = JSON.parse(captured.stderr[captured.stderr.length - 1] ?? '{}') as {
      data: { enforcer: string; decision: string };
    };
    expect(hint.data).toMatchObject({ enforcer: 'code-ban', decision: 'deny' });
    expect(control.enforceCalls).toEqual([]);
  });

  it('when a caller id has no lease, should resolve unscoped and still deny git apply', async () => {
    // given: a session_id without a lease and the unscoped resolver naming peaks-rd
    // when: hook handle receives git apply
    // then: the code ban still denies with code-ban
    control.activeSkill = {
      skill: 'peaks-rd',
      callerId: null,
      sessionId: null,
      mode: null,
      source: 'env'
    };
    const captured = await runHook(
      ['--json'],
      bashPayload('git apply patch.diff', { caller_id: 'caller-2' })
    );
    expect(captured.stdout[0]).toContain('permissionDecision');
    const hint = JSON.parse(captured.stderr[captured.stderr.length - 1] ?? '{}') as {
      data: { enforcer: string };
    };
    expect(hint.data.enforcer).toBe('code-ban');
  });

  it('when identity is absent but a peaks lease exists, should deny the commit as unresolved', async () => {
    // given: no caller id in payload and a peaks lease in the session
    // when: hook handle runs git commit without --json
    // then: stdout holds the deny JSON mentioning the unresolved identity and stderr is empty
    control.peaksLease = true;
    const captured = await runHook([], bashPayload('git commit -m x'));
    expect(captured.stdout[0]).toContain('could not be identified');
    expect(captured.stderr).toEqual([]);
  });

  it('when the SOP gate denies, should emit a deny without an enforcer field', async () => {
    // given: the enforce service returns deny with a reason
    // when: hook handle runs a normal echo command
    // then: the hint envelope omits enforcer and carries the reason
    control.enforce = () => Promise.resolve({ decision: 'deny', reason: 'sop says no' });
    const captured = await runHook(['--json'], bashPayload('echo hi'));
    expect(control.enforceCalls).toEqual(['echo hi']);
    const hint = JSON.parse(captured.stderr[captured.stderr.length - 1] ?? '{}') as {
      data: Record<string, unknown>;
    };
    expect(hint.data).toMatchObject({ decision: 'deny', reason: 'sop says no' });
    expect(hint.data['enforcer']).toBeUndefined();
  });

  it('when a Bash command is empty or whitespace, should skip the Bash hook', async () => {
    // given: a Bash payload whose command is only whitespace
    // when: hook handle runs
    // then: the enforce service is never called and the result is allow
    const captured = await runHook(['--json'], bashPayload('   '));
    expect(control.enforceCalls).toEqual([]);
    expect(lastJson(captured)).toMatchObject({ data: { decision: 'allow', tool: 'Bash' } });
  });
});

describe('(integration) IDE detection, stdin seam and tool-face gate', () => {
  it('when stdin is malformed JSON or blank, should treat it as an empty payload and allow', async () => {
    // given: malformed JSON and a whitespace-only stdin string
    // when: hook handle parses each payload
    // then: both fall back to null with an empty tool name and allow
    const malformed = await runHook(['--json'], '{not-json');
    expect(lastJson(malformed)).toMatchObject({
      ok: true,
      data: { ide: 'claude-code', tool: '', decision: 'allow' }
    });
    const blank = await runHook(['--json'], '   \n ');
    expect(lastJson(blank)).toMatchObject({ data: { decision: 'allow', tool: '' } });
  });

  it('when a cursor-shaped payload arrives, should resolve toolName and command fallbacks', async () => {
    // given: a payload using toolName/toolInput camelCase keys
    // when: hook handle runs the Bash branch
    // then: it detects cursor and invoke the SOP gate with the command
    const captured = await runHook(
      ['--json'],
      JSON.stringify({ toolName: 'Bash', toolInput: { command: 'echo hi' } })
    );
    expect(lastJson(captured)).toMatchObject({
      data: { ide: 'cursor', tool: 'Bash', decision: 'allow' }
    });
    expect(control.enforceCalls).toEqual(['echo hi']);
  });

  it('when TRAE_PROJECT_DIR is set, should detect trae and parse its event shape', async () => {
    // given: TRAE_PROJECT_DIR in env and a Trae beforeToolCall payload
    // when: hook handle runs with the face gate denying
    // then: the deny decision uses the trae beforeToolCall shape
    control.face = { handled: true, reason: 'face blocked' };
    const captured = await runHook(
      ['--json'],
      JSON.stringify({ eventName: 'beforeToolCall', parameters: { command: 'rm -rf x' } }),
      { TRAE_PROJECT_DIR: ws.path }
    );
    const decision = stdoutJson(captured);
    expect(decision).toMatchObject({
      hookSpecificOutput: {
        hookEventName: 'beforeToolCall',
        permissionDecision: 'deny',
        permissionDecisionReason: 'face blocked'
      }
    });
    const hint = JSON.parse(captured.stderr[captured.stderr.length - 1] ?? '{}') as {
      data: { ide: string; enforcer: string; tool: string };
    };
    expect(hint.data).toMatchObject({
      ide: 'trae',
      tool: 'beforeToolCall',
      enforcer: 'tool-face'
    });
  });

  it('when the tool-face gate handles the call, should deny with tool-face', async () => {
    // given: the tool-face gate returns handled with a reason
    // when: hook handle runs a Read payload
    // then: the decision is deny and the hint names the tool-face enforcer
    control.face = { handled: true, reason: 'tool not on face' };
    const captured = await runHook(
      ['--json'],
      JSON.stringify({ tool_name: 'Read', tool_input: {} })
    );
    const decision = stdoutJson(captured);
    expect(decision).toMatchObject({
      hookSpecificOutput: { permissionDecisionReason: 'tool not on face' }
    });
    const hint = JSON.parse(captured.stderr[captured.stderr.length - 1] ?? '{}') as {
      data: { enforcer: string; tool: string };
    };
    expect(hint.data).toMatchObject({ enforcer: 'tool-face', tool: 'Read' });
  });

  it('when process.stdin is a TTY and no override is set, should treat stdin as empty', async () => {
    // given: PEAKS_HOOK_STDIN unset and a fake TTY stdin
    // when: hook handle reads stdin
    // then: it short-circuits to an empty payload and allows
    const captured = await runWithFakeStdin(fakeStdin([], true));
    expect(lastJson(captured)).toMatchObject({ data: { tool: '', decision: 'allow' } });
  });

  it('when process.stdin streams chunks and ends, should concatenate buffers and strings', async () => {
    // given: a fake non-TTY stdin that emits a Buffer chunk, a string chunk and end
    // when: hook handle reads stdin
    // then: both chunks combine into the Read payload and allow
    const fake = fakeStdin([
      ['data', [Buffer.from('{"tool_name":')]],
      ['data', ['"Read","tool_input":{}}']],
      ['end', []]
    ]);
    const captured = await runWithFakeStdin(fake);
    expect(lastJson(captured)).toMatchObject({ data: { tool: 'Read', decision: 'allow' } });
    expect(fake.setEncoding).toHaveBeenCalledWith('utf8');
  });

  it('when process.stdin errors, should resolve with the data read so far', async () => {
    // given: a fake stdin that emits a partial chunk then an error event
    // when: hook handle reads stdin
    // then: parsing fails open to null and the decision is allow
    const fake = fakeStdin([
      ['data', ['{"tool_name":']],
      ['error', [new Error('stdin failed')]]
    ]);
    const captured = await runWithFakeStdin(fake);
    expect(lastJson(captured)).toMatchObject({ data: { tool: '', decision: 'allow' } });
  });
});

describe('(render) decision and envelope output', () => {
  it('when --json is set on allow, should print the decision line then the JSON envelope', async () => {
    // given: a Read payload
    // when: hook handle runs with --json
    // then: stdout holds an empty decision line and the ok envelope
    const captured = await runHook(
      ['--json'],
      JSON.stringify({ tool_name: 'Read', tool_input: {} })
    );
    expect(captured.stdout.slice(0, 2)).toEqual(['', '\n']);
    expect(lastJson(captured)).toMatchObject({ ok: true, command: 'hook.handle' });
  });

  it('when --json is omitted on allow, should emit only the decision line', async () => {
    // given: a Read payload
    // when: hook handle runs without --json
    // then: stdout contains only the decision write and no envelope JSON
    const captured = await runHook([], JSON.stringify({ tool_name: 'Read', tool_input: {} }));
    expect(captured.stdout).toEqual(['', '\n']);
    expect(captured.stderr).toEqual([]);
  });
});

describe('(a11y) warnings and fail-open errors', () => {
  it('when a destructive Bash command is allowed by SOP, should warn on stderr', async () => {
    // given: enforce allows and the command contains rm -rf
    // when: hook handle runs
    // then: stderr carries the login-gate warning and the decision stays allow
    const captured = await runHook(['--json'], bashPayload('rm -rf /tmp/foo'));
    expect(captured.stderr.join('')).toContain('login-gate: destructive command detected');
    expect(lastJson(captured)).toMatchObject({ ok: true, data: { decision: 'allow' } });
  });

  it('when the SOP gate throws an Error with --json, should fail open with a hint and fail envelope', async () => {
    // given: enforce rejects with an Error
    // when: hook handle runs an echo command with --json
    // then: stderr gets the internal-error hint and stdout gets HOOK_HANDLE_FAILED
    control.enforce = () => Promise.reject(new Error('boom'));
    const captured = await runHook(['--json'], bashPayload('echo hi'));
    expect(captured.stderr.join('')).toContain(
      'hook handle: internal error, allowing command (boom)'
    );
    const envelope = JSON.parse(captured.stdout[captured.stdout.length - 1] ?? '{}') as {
      ok: boolean;
      code: string;
      message: string;
    };
    expect(envelope).toMatchObject({ ok: false, code: 'HOOK_HANDLE_FAILED', message: 'boom' });
  });

  it('when the SOP gate throws a non-Error without --json, should only emit the hint', async () => {
    // given: enforce rejects with a plain string
    // when: hook handle runs without --json
    // then: stderr names the string error and no failure envelope is printed
    control.enforce = () => Promise.reject('string-failure');
    const captured = await runHook([], bashPayload('echo hi'));
    expect(captured.stderr.join('')).toContain(
      'hook handle: internal error, allowing command (string-failure)'
    );
    expect(captured.stdout).toEqual([]);
    const jsonRun = await runHook(['--json'], bashPayload('echo hi'));
    const envelope = JSON.parse(jsonRun.stdout[jsonRun.stdout.length - 1] ?? '{}') as {
      message: string;
    };
    expect(envelope.message).toBe('unknown');
  });
});
