// tests/unit/cli/commands/gate-commands.test.ts
//
// `peaks gate enforce` and `peaks gate bypass`: hook payload reading (env
// seam, TTY, stdin stream), MCP/worktree/SOP dispatch branches, fail-open
// error handling, and bypass validation/persistence/error paths.
//
// Dimensions covered: behavior, render, integration, a11y.

import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';
import type { EnforceDecision } from '../../../../src/services/sop/gate-enforce-service.js';

declareDimensions('tests/unit/cli/commands/gate-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  enforce: null as ((project: string, command: string) => Promise<EnforceDecision>) | null
}));

vi.mock('../../../../src/services/sop/gate-enforce-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/sop/gate-enforce-service.js')>();
  return {
    ...actual,
    enforceBashCommand: (project: string, command: string) =>
      control.enforce !== null
        ? control.enforce(project, command)
        : actual.enforceBashCommand(project, command)
  };
});

import { registerGateCommands } from '../../../../src/cli/commands/gate-commands.js';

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

const LEASE_ENV_VARS = [
  'PEAKS_WORKTREE_LEASE_ID',
  'PEAKS_CONTAINER_LEASE_ID',
  'PEAKS_SUB_AGENT_DISPATCH_PROVENANCE'
];

const roots: string[] = [];

beforeEach(() => {
  process.exitCode = 0;
  control.enforce = null;
});

afterEach(() => {
  process.exitCode = 0;
  control.enforce = null;
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-gate-cmd-'));
  roots.push(root);
  return root;
}

function isolateEnv(): void {
  for (const name of ADAPTER_ENV_VARS) withEnv(name, undefined);
  for (const name of LEASE_ENV_VARS) withEnv(name, undefined);
  withEnv('PEAKS_TEST_SEAM', '1');
}

async function runGate(
  root: string,
  args: readonly string[],
  stdin: string | undefined
): Promise<CapturedIo> {
  isolateEnv();
  withEnv('PEAKS_HOME', join(root, 'peaks-home'));
  withEnv('PEAKS_HOOK_STDIN', stdin);
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerGateCommands(program, io);
  await program.parseAsync(['gate', ...args], { from: 'user' });
  return captured;
}

function parseEnvelope(captured: CapturedIo): {
  ok: boolean;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
} {
  return JSON.parse(captured.stdout.join('\n')) as {
    ok: boolean;
    code?: string;
    message?: string;
    data: Record<string, unknown>;
    nextActions: string[];
  };
}

function bashPayload(command: string): string {
  return JSON.stringify({ tool_name: 'Bash', tool_input: { command } });
}

type FakeStdin = EventEmitter & {
  isTTY?: boolean;
  setEncoding: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
};

function fakeStdin(emits: Array<[string, unknown[]]>, isTTY = false): FakeStdin {
  const fake = new EventEmitter() as FakeStdin;
  fake.isTTY = isTTY;
  fake.setEncoding = vi.fn();
  fake.pause = vi.fn();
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

async function runGateWithFakeStdin(
  root: string,
  args: readonly string[],
  fake: unknown
): Promise<CapturedIo> {
  isolateEnv();
  withEnv('PEAKS_HOME', join(root, 'peaks-home'));
  withEnv('PEAKS_HOOK_STDIN', undefined);
  const descriptor = Object.getOwnPropertyDescriptor(process, 'stdin');
  Object.defineProperty(process, 'stdin', { value: fake, configurable: true });
  try {
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerGateCommands(program, io);
    await program.parseAsync(['gate', ...args], { from: 'user' });
    return captured;
  } finally {
    if (descriptor) Object.defineProperty(process, 'stdin', descriptor);
  }
}

describe('(behavior) gate enforce payload branches', () => {
  it('when stdin is empty, should allow and mark the decision skipped', async () => {
    // given: an empty payload string through the env seam
    // when: gate enforce runs with --json
    // then: the envelope reports allow with skipped true and exit code 0
    const root = makeProject();

    const captured = await runGate(root, ['enforce', '--project', root, '--json'], '');

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({ decision: 'allow', skipped: true });
    expect(process.exitCode).toBe(0);
  });

  it('when stdin is malformed JSON, should fail open to the skipped allow', async () => {
    // given: a non-JSON payload through the env seam
    // when: gate enforce runs
    // then: parsing fails open and the envelope is a skipped allow
    const root = makeProject();

    const captured = await runGate(root, ['enforce', '--project', root, '--json'], '{broken');

    const envelope = parseEnvelope(captured);
    expect(envelope.data).toMatchObject({ decision: 'allow', skipped: true });
  });

  it('when an MCP tool is outside the read-only whitelist, should deny before the SOP branch', async () => {
    // given: a Claude-shaped payload naming an unknown peaks MCP tool
    // when: gate enforce runs with --json
    // then: the MCP gate blocks the call with exit code 2
    const root = makeProject();
    const payload = JSON.stringify({ tool_name: 'mcp__peaks__evil_tool', tool_input: {} });

    const captured = await runGate(root, ['enforce', '--project', root, '--json'], payload);

    expect(captured.stdout.join('\n')).toContain('mcp-surface-gate:NOT_IN_READONLY_SURFACE');
    expect(captured.stderrText()).toContain('mcp-surface-gate:NOT_IN_READONLY_SURFACE');
    expect(process.exitCode).toBe(2);
  });

  it('when a Bash command is allowed by the real SOP gate, should emit the allow envelope', async () => {
    // given: a project with no SOP registry and a harmless Bash command
    // when: gate enforce runs with --json
    // then: the envelope is an allow decision, not skipped
    const root = makeProject();

    const captured = await runGate(
      root,
      ['enforce', '--project', root, '--json'],
      bashPayload('echo hi')
    );

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.decision).toBe('allow');
    expect(envelope.data.skipped).toBeUndefined();
    expect(process.exitCode).toBe(0);
  });

  it('when the SOP gate denies a Bash command, should emit a deny block', async () => {
    // given: a mocked SOP decision denying the command
    // when: gate enforce runs with --json
    // then: the block envelope is printed and exit code is 2
    const root = makeProject();
    control.enforce = async () => ({ decision: 'deny', reason: 'blocked by test', matched: [] });

    const captured = await runGate(
      root,
      ['enforce', '--project', root, '--json'],
      bashPayload('rm -rf /')
    );

    expect(captured.stdout.join('\n')).toContain('"permissionDecision":"deny"');
    expect(captured.stderrText()).toContain('blocked by test');
    expect(process.exitCode).toBe(2);
  });

  it('when the SOP gate allows with warnings, should surface each warning as a hint', async () => {
    // given: a mocked allow decision carrying a warning
    // when: gate enforce runs with --json
    // then: the warning is written to stderr and the allow still renders
    const root = makeProject();
    control.enforce = async () => ({ decision: 'allow', warnings: ['warn-one'] });

    const captured = await runGate(
      root,
      ['enforce', '--project', root, '--json'],
      bashPayload('echo hi')
    );

    expect(captured.stderrText()).toContain('warn-one');
    expect(parseEnvelope(captured).data.decision).toBe('allow');
  });

  it('when the enforcer throws, should fail open with an internal error hint', async () => {
    // given: an enforcer that rejects with an error
    // when: gate enforce runs
    // then: stderr reports the fail-open hint and the command does not block
    const root = makeProject();
    control.enforce = async () => {
      throw new Error('boom');
    };

    const captured = await runGate(
      root,
      ['enforce', '--project', root, '--json'],
      bashPayload('echo hi')
    );

    expect(captured.stderrText()).toContain(
      'gate enforce: internal error, allowing command (boom)'
    );
    expect(captured.stdout).toEqual([]);
    expect(process.exitCode).toBe(0);
  });
});

describe('(integration) gate enforce worktree gate', () => {
  it('when an Agent requests worktree isolation without a grant, should deny', async () => {
    // given: an Agent payload with worktree isolation and no authorization
    // when: gate enforce runs with --json
    // then: the worktree gate emits a hard block and exit code 2
    const root = makeProject();
    const payload = JSON.stringify({ tool_name: 'Agent', tool_input: { isolation: 'worktree' } });

    const captured = await runGate(root, ['enforce', '--project', root, '--json'], payload);

    expect(captured.stdout.join('\n')).toContain('worktree-gate:');
    expect(captured.stdout.join('\n')).toContain('"permissionDecision":"deny"');
    expect(captured.stderrText()).toContain('worktree-gate:');
    expect(process.exitCode).toBe(2);
  });

  it('when an Agent call is not worktree-isolated, should allow via the worktree layer', async () => {
    // given: an Agent payload without worktree isolation
    // when: gate enforce runs with --json
    // then: the envelope allows with layer worktree-auth
    const root = makeProject();
    const payload = JSON.stringify({ tool_name: 'Agent', tool_input: {} });

    const captured = await runGate(root, ['enforce', '--project', root, '--json'], payload);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({ decision: 'allow', layer: 'worktree-auth' });
    expect(process.exitCode).toBe(0);
  });
});

describe('(integration) gate enforce stdin lifecycle', () => {
  it('when stdin is a TTY and no seam is set, should use an empty payload', async () => {
    // given: a TTY stdin fake and PEAKS_HOOK_STDIN unset
    // when: gate enforce runs
    // then: the empty payload short-circuits to a skipped allow
    const root = makeProject();
    const fake = fakeStdin([], true);

    const captured = await runGateWithFakeStdin(
      root,
      ['enforce', '--project', root, '--json'],
      fake
    );

    expect(parseEnvelope(captured).data).toMatchObject({ decision: 'allow', skipped: true });
    expect(fake.setEncoding).not.toHaveBeenCalled();
  });

  it('when stdin streams chunks and ends, should concatenate the payload', async () => {
    // given: a non-TTY stdin fake emitting two chunks then end
    // when: gate enforce runs
    // then: the concatenated Bash payload reaches the SOP gate
    const root = makeProject();
    const payload = bashPayload('echo hi');
    const fake = fakeStdin([
      ['data', [payload.slice(0, 10)]],
      ['data', [payload.slice(10)]],
      ['end', []]
    ]);

    const captured = await runGateWithFakeStdin(
      root,
      ['enforce', '--project', root, '--json'],
      fake
    );

    expect(fake.setEncoding).toHaveBeenCalledWith('utf8');
    expect(parseEnvelope(captured).data.decision).toBe('allow');
  });

  it('when stdin errors mid-stream, should resolve with the partial payload', async () => {
    // given: a non-TTY stdin fake that emits partial data then an error
    // when: gate enforce runs
    // then: the partial payload fails JSON parsing and falls back to skipped allow
    const root = makeProject();
    const fake = fakeStdin([
      ['data', ['{"tool_name":']],
      ['error', [new Error('stream failed')]]
    ]);

    const captured = await runGateWithFakeStdin(
      root,
      ['enforce', '--project', root, '--json'],
      fake
    );

    expect(parseEnvelope(captured).data).toMatchObject({ decision: 'allow', skipped: true });
  });
});

describe('(a11y) gate bypass validation and persistence', () => {
  it('when --reason is blank, should refuse with BYPASS_REASON_REQUIRED', async () => {
    // given: a bypass invocation whose reason is whitespace only
    // when: gate bypass runs with --json
    // then: the refusal names the flag and exit code is 1
    const root = makeProject();

    const captured = await runGate(
      root,
      ['bypass', '--sop', 'sop-x', '--phase', 'rd', '--reason', '   ', '--project', root, '--json'],
      undefined
    );

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('BYPASS_REASON_REQUIRED');
    expect(envelope.data).toMatchObject({ sop: 'sop-x', phase: 'rd' });
    expect(process.exitCode).toBe(1);
  });

  it('when a valid bypass is recorded, should return the incremented count', async () => {
    // given: a temp project with no prior bypasses
    // when: gate bypass runs with a reason
    // then: the envelope reports count 1 and the one-shot hint
    const root = makeProject();

    const captured = await runGate(
      root,
      [
        'bypass',
        '--sop',
        'sop-x',
        '--phase',
        'rd',
        '--reason',
        'needed for a hotfix',
        '--project',
        root,
        '--json'
      ],
      undefined
    );

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({ sop: 'sop-x', phase: 'rd', count: 1 });
    expect(envelope.nextActions[0]).toContain('allowed once');
    expect(process.exitCode).toBe(0);
  });

  it('when the bypass limit is reached, should return BYPASS_LIMIT_REACHED', async () => {
    // given: three already-recorded bypasses for the same SOP
    // when: the fourth bypass runs
    // then: the GateBypassError code is surfaced and exit code is 1
    const root = makeProject();
    const baseArgs = [
      'bypass',
      '--sop',
      'sop-limit',
      '--phase',
      'rd',
      '--reason',
      'hotfix',
      '--project',
      root,
      '--json'
    ];
    for (let i = 0; i < 3; i += 1) {
      const okRun = await runGate(root, baseArgs, undefined);
      expect(parseEnvelope(okRun).ok).toBe(true);
    }
    process.exitCode = 0;

    const captured = await runGate(root, baseArgs, undefined);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('BYPASS_LIMIT_REACHED');
    expect(process.exitCode).toBe(1);
  });

  it('when the project path is a file, should return GATE_BYPASS_FAILED', async () => {
    // given: a file path passed as --project so run-state cannot be written
    // when: gate bypass runs
    // then: the generic catch reports GATE_BYPASS_FAILED and exit code 1
    const root = makeProject();
    const filePath = join(root, 'project-file.txt');
    writeFileSync(filePath, 'x', 'utf8');
    mkdirSync(join(root, 'unused'), { recursive: true });

    const captured = await runGate(
      root,
      [
        'bypass',
        '--sop',
        'sop-x',
        '--phase',
        'rd',
        '--reason',
        'hotfix',
        '--project',
        filePath,
        '--json'
      ],
      undefined
    );

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('GATE_BYPASS_FAILED');
    expect(process.exitCode).toBe(1);
  });
});
