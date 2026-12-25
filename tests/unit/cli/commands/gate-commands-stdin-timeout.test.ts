// tests/unit/cli/commands/gate-commands-stdin-timeout.test.ts
//
// `peaks gate enforce` stdin lifecycle when the parent leaves the pipe open:
// a complete JSON payload resolves immediately without waiting for EOF, and a
// pipe that never sends data resolves on the 2s timeout instead of hanging.
//
// Dimensions: behavior, integration, render, a11y.

import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';
import type * as GateEnforceService from '../../../../src/services/sop/gate-enforce-service.js';
import type { EnforceDecision } from '../../../../src/services/sop/gate-enforce-service.js';

declareDimensions('tests/unit/cli/commands/gate-commands-stdin-timeout.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const control = vi.hoisted(() => ({
  enforce: null as ((project: string, command: string) => Promise<EnforceDecision>) | null
}));

vi.mock('../../../../src/services/sop/gate-enforce-service.js', async (importOriginal) => {
  const actual = await importOriginal<typeof GateEnforceService>();
  return {
    ...actual,
    enforceBashCommand: (project: string, command: string) =>
      control.enforce !== null
        ? control.enforce(project, command)
        : actual.enforceBashCommand(project, command)
  };
});

import { registerGateCommands } from '../../../../src/cli/commands/gate-commands.js';

type FakeStdin = EventEmitter & {
  isTTY?: boolean;
  setEncoding: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
};

const ENV_TO_CLEAR = [
  'CLAUDE_PROJECT_DIR',
  'PEAKS_WORKTREE_LEASE_ID',
  'PEAKS_CONTAINER_LEASE_ID',
  'PEAKS_SUB_AGENT_DISPATCH_PROVENANCE'
];

const roots: string[] = [];

beforeEach(() => {
  process.exitCode = 0;
  control.enforce = async () => ({ decision: 'allow' });
  for (const name of ENV_TO_CLEAR) withEnv(name, undefined);
  withEnv('PEAKS_TEST_SEAM', '1');
});

afterEach(() => {
  process.exitCode = 0;
  control.enforce = null;
  vi.restoreAllMocks();
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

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

async function runGateWithFakeStdin(fake: FakeStdin): Promise<CapturedIo> {
  const root = mkdtempSync(join(tmpdir(), 'peaks-gate-stdin-'));
  roots.push(root);
  withEnv('PEAKS_HOME', join(root, 'peaks-home'));
  withEnv('PEAKS_HOOK_STDIN', undefined);
  const descriptor = Object.getOwnPropertyDescriptor(process, 'stdin');
  Object.defineProperty(process, 'stdin', { value: fake, configurable: true });
  try {
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerGateCommands(program, io);
    await program.parseAsync(['gate', 'enforce', '--project', '.', '--json'], { from: 'user' });
    return captured;
  } finally {
    if (descriptor) Object.defineProperty(process, 'stdin', descriptor);
  }
}

function parseEnvelope(captured: CapturedIo): {
  ok: boolean;
  data: Record<string, unknown>;
} {
  return JSON.parse(captured.stdout.join('\n')) as {
    ok: boolean;
    data: Record<string, unknown>;
  };
}

function bashPayload(command: string): string {
  return JSON.stringify({ tool_name: 'Bash', tool_input: { command } });
}

// ── behavior: complete JSON without EOF resolves promptly ───────────────────

describe('(behavior) unclosed stdin payload', () => {
  it('when a complete JSON payload arrives without EOF, should allow without waiting for the timeout', async () => {
    // given: a non-TTY stdin that emits one complete Bash payload and never ends
    // when: gate enforce runs
    // then: the allow decision arrives promptly and the timeout is cleared
    const payload = bashPayload('echo hi');
    const fake = fakeStdin([['data', [payload]]]);
    const enforce = vi.fn(async (): Promise<EnforceDecision> => ({ decision: 'allow' }));
    control.enforce = enforce;
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    const startedAt = Date.now();

    const captured = await runGateWithFakeStdin(fake);

    const elapsed = Date.now() - startedAt;
    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.decision).toBe('allow');
    expect(envelope.data.skipped).toBeUndefined();
    expect(elapsed).toBeLessThan(1_000);
    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 2_000);
    expect(clearTimeoutSpy).toHaveBeenCalled();
    expect(fake.pause).toHaveBeenCalledTimes(1);
    expect(enforce).toHaveBeenCalledWith('.', 'echo hi');
  });
});

// ── integration: timeout resolves when the pipe sends nothing ───────────────

describe('(integration) stdin timeout and timer lifecycle', () => {
  it('when stdin stays open and sends nothing, should resolve after the timeout instead of hanging', async () => {
    // given: a non-TTY stdin that emits nothing and a shimmed setTimeout that fires once
    // when: gate enforce runs
    // then: the 2s timeout resolves an empty payload and the hook emits a skipped allow
    vi.spyOn(globalThis, 'clearTimeout').mockImplementation(() => undefined);
    const unref = vi.fn();
    const setTimeoutSpy = vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation((handler: () => void) => {
        queueMicrotask(handler);
        return { unref } as unknown as ReturnType<typeof setTimeout>;
      });
    const fake = fakeStdin([]);

    const captured = await runGateWithFakeStdin(fake);

    const envelope = parseEnvelope(captured);
    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 2_000);
    expect(unref).toHaveBeenCalledTimes(1);
    expect(envelope.data).toMatchObject({ decision: 'allow', skipped: true });
    expect(fake.pause).toHaveBeenCalledTimes(1);
  });
});

// ── render: the allow envelope shape ────────────────────────────────────────

describe('(render) allow envelope for unclosed stdin', () => {
  it('when a complete Bash payload arrives without EOF, should render one allow envelope', async () => {
    // given: a non-TTY stdin that emits one complete Bash payload and never ends
    // when: gate enforce runs
    // then: stdout is one JSON allow envelope with no skipped flag
    const fake = fakeStdin([['data', [bashPayload('echo hi')]]]);

    const captured = await runGateWithFakeStdin(fake);

    const envelope = parseEnvelope(captured);
    expect(captured.stdout).toHaveLength(1);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({ decision: 'allow' });
    expect(envelope.data).not.toHaveProperty('skipped');
  });
});

// ── a11y: exit code and human-visible error text ────────────────────────────

describe('(a11y) hook exit behavior with open stdin', () => {
  it('when the payload is complete without EOF, should stay at exit code 0 with no error hint', async () => {
    // given: a non-TTY stdin that emits one complete Bash payload and never ends
    // when: gate enforce runs
    // then: the exit code stays 0 and stderr carries no internal error hint
    const fake = fakeStdin([['data', [bashPayload('echo hi')]]]);

    const captured = await runGateWithFakeStdin(fake);

    expect(process.exitCode).toBe(0);
    expect(captured.stderrText()).not.toContain('internal error');
  });
});
