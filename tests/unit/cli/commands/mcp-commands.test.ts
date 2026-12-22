// tests/unit/cli/commands/mcp-commands.test.ts
//
// `peaks mcp serve|install|uninstall` CLI surface: server entry/invocation
// derivation, child-process handover (spawn/error/exit branches), adapter
// resolution and the install/uninstall registration envelopes. Child process
// spawning, context detection and the harness runner are injected, so no real
// harness binary or MCP server is ever started.
//
// Dimensions covered: behavior, render, integration, a11y.

import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

type RunnerPlan = 'ok' | 'remove-fail' | 'remove-unknown' | 'add-fail';

const control = vi.hoisted(() => {
  const listeners = new Map<string, Array<(...listenerArgs: unknown[]) => void>>();
  const spawnCalls: Array<{
    command: string;
    args: string[];
    options: Record<string, unknown>;
  }> = [];
  return {
    listeners,
    spawnCalls,
    emit(event: string, ...args: unknown[]): void {
      for (const listener of listeners.get(event) ?? []) listener(...args);
    },
    interpreterArgsOverride: null as string[] | null,
    detectedIde: 'claude-code',
    detectCalls: [] as Array<{ env: unknown; cwd: string; parsedStdin: unknown }>,
    serverArgv: ['node', 'peaks.js', 'mcp', 'serve'] as string[],
    runnerPlan: 'ok' as RunnerPlan,
    runnerCalls: [] as Array<{ command: string; args: readonly string[] }>
  };
});

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  const spawnMock = (
    command: string,
    args: string[],
    options: Record<string, unknown>
  ): ReturnType<typeof actual.spawn> => {
    control.spawnCalls.push({ command, args: [...args], options });
    const child = {
      on: (event: string, listener: (...listenerArgs: unknown[]) => void): unknown => {
        const existing = control.listeners.get(event) ?? [];
        existing.push(listener);
        control.listeners.set(event, existing);
        return child;
      }
    };
    return child as unknown as ReturnType<typeof actual.spawn>;
  };
  return { ...actual, spawn: spawnMock as unknown as typeof actual.spawn };
});

vi.mock('../../../../src/services/web/daemon-supervisor.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/web/daemon-supervisor.js')>();
  return {
    ...actual,
    interpreterArgs: (entry: string) =>
      control.interpreterArgsOverride ?? actual.interpreterArgs(entry)
  };
});

vi.mock('../../../../src/services/ide/hook-translator.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/ide/hook-translator.js')>();
  return {
    ...actual,
    detectIdeFromContext: (input: Parameters<typeof actual.detectIdeFromContext>[0]) => {
      control.detectCalls.push({
        env: input.env,
        cwd: input.cwd,
        parsedStdin: input.parsedStdin
      });
      return control.detectedIde as unknown as ReturnType<typeof actual.detectIdeFromContext>;
    }
  };
});

vi.mock('../../../../src/services/distribution/mcp-install.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/distribution/mcp-install.js')>();
  const runner = (
    command: Parameters<typeof actual.spawnMcpInstallRunner>[0]
  ): ReturnType<typeof actual.spawnMcpInstallRunner> => {
    control.runnerCalls.push({ command: command.command, args: command.args });
    const isRemove = command.args.includes('remove');
    if (isRemove) {
      if (control.runnerPlan === 'remove-unknown') {
        return { ok: false, answered: false, detail: 'timed out' };
      }
      if (control.runnerPlan === 'remove-fail') {
        return { ok: false, detail: 'no entry' };
      }
      return { ok: true, detail: '' };
    }
    if (control.runnerPlan === 'add-fail') {
      return { ok: false, detail: 'already registered' };
    }
    return { ok: true, detail: '' };
  };
  return {
    ...actual,
    resolveMcpServerArgv: () => control.serverArgv,
    spawnMcpInstallRunner: runner as unknown as typeof actual.spawnMcpInstallRunner
  };
});

import {
  mcpServeInvocation,
  mcpServerEntryPath,
  registerMcpCommands
} from '../../../../src/cli/commands/mcp-commands.js';

declareDimensions('tests/unit/cli/commands/mcp-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-mcp-cmd-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.spawnCalls.length = 0;
  control.listeners.clear();
  control.interpreterArgsOverride = null;
  control.detectedIde = 'claude-code';
  control.detectCalls.length = 0;
  control.serverArgv = ['node', 'peaks.js', 'mcp', 'serve'];
  control.runnerPlan = 'ok';
  control.runnerCalls.length = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

async function runMcp(args: readonly string[]): Promise<{
  captured: CapturedIo;
  exitCode: number;
  envelope: Record<string, unknown>;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerMcpCommands(program, io);
  await program.parseAsync(['mcp', ...args], { from: 'user' });
  const last = captured.stdout.at(-1) ?? '{}';
  let envelope: Record<string, unknown> = {};
  try {
    envelope = JSON.parse(last) as Record<string, unknown>;
  } catch {
    envelope = {};
  }
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0,
    envelope
  };
}

describe('(behavior) server invocation', () => {
  it('when server entry and invocation are queried, should resolve the source-tree entry and argv', () => {
    // given: the source tree module loaded under vitest
    // when: mcpServerEntryPath and mcpServeInvocation are called
    // then: the entry is server-main.ts and the default argv ends with it
    const entry = mcpServerEntryPath();
    expect(entry).toContain(join('services', 'mcp'));
    expect(entry.endsWith('server-main.ts')).toBe(true);
    const defaultInvocation = mcpServeInvocation();
    expect(defaultInvocation.command).toBe(process.execPath);
    expect(defaultInvocation.args.at(-1)).toBe(entry);
    const explicit = mcpServeInvocation('/some/entry.js');
    expect(explicit.args).toEqual(['/some/entry.js']);
  });

  it('when mcp serve runs without --project, should spawn the server in the current directory', async () => {
    // given: a registered mcp serve command with no project flag
    // when: serve is parsed
    // then: spawn receives inherit stdio, windowsHide and process.cwd()
    await runMcp(['serve']);
    expect(control.spawnCalls).toHaveLength(1);
    const call = control.spawnCalls[0];
    expect(call?.command).toBe(process.execPath);
    expect(call?.options).toEqual({
      stdio: 'inherit',
      cwd: ws.path,
      windowsHide: true
    });
    expect(call?.args.at(-1)?.endsWith('server-main.ts')).toBe(true);
  });

  it('when mcp serve receives --project, should spawn the server in that directory', async () => {
    // given: an explicit project path
    // when: serve is parsed with --project
    // then: spawn cwd is the supplied path
    await runMcp(['serve', '--project', ws.path]);
    expect(control.spawnCalls[0]?.options['cwd']).toBe(ws.path);
  });

  it('when the child emits an error, should report MCP_SERVE_SPAWN_FAILED and exit 1', async () => {
    // given: a spawned server whose error event fires
    // when: the error listener runs
    // then: the failure envelope is printed to stderr and exitCode becomes 1
    const { captured } = await runMcp(['serve']);
    control.emit('error', new Error('spawn ENOENT'));
    expect(captured.stderrText()).toContain(
      'MCP_SERVE_SPAWN_FAILED: Could not start the MCP server: spawn ENOENT'
    );
    expect(captured.stderrText()).toContain('- Check that the build is present');
    expect(process.exitCode).toBe(1);
  });

  it('when interpreterArgs returns no entry path, should fall back to an empty entry', async () => {
    // given: an interpreter that yields an empty argv
    // when: the serve error handler runs
    // then: it still renders the failure envelope without throwing
    control.interpreterArgsOverride = [];
    const { captured } = await runMcp(['serve']);
    expect(control.spawnCalls[0]?.args).toEqual([]);
    control.emit('error', new Error('missing entry'));
    expect(captured.stderrText()).toContain('MCP_SERVE_SPAWN_FAILED');
    expect(process.exitCode).toBe(1);
  });

  it('when the child dies from a signal, should set exitCode 1', async () => {
    // given: a spawned server that exits via signal
    // when: the exit listener receives a signal
    // then: the command reports failure with exitCode 1
    await runMcp(['serve']);
    control.emit('exit', null, 'SIGTERM');
    expect(process.exitCode).toBe(1);
  });

  it('when the child exits with a numeric code, should mirror that code', async () => {
    // given: a spawned server that exits with code 3
    // when: the exit listener receives code 3 and no signal
    // then: process.exitCode becomes 3
    await runMcp(['serve']);
    control.emit('exit', 3, null);
    expect(process.exitCode).toBe(3);
  });

  it('when the child exits with a null code and no signal, should set exitCode 0', async () => {
    // given: a spawned server whose exit reports null code and null signal
    // when: the exit listener runs after a prior non-zero exit code
    // then: process.exitCode is reset to 0
    await runMcp(['serve']);
    process.exitCode = 5;
    control.emit('exit', null, null);
    expect(process.exitCode).toBe(0);
  });
});

describe('(integration) mcp install and uninstall', () => {
  it('when install targets claude-code, should sweep remove then add and report ok', async () => {
    // given: the real claude-code adapter profile and a healthy runner
    // when: mcp install --ide claude-code --json runs
    // then: the report is ok with two runner calls and the registered summary
    const { envelope, exitCode } = await runMcp(['install', '--ide', 'claude-code', '--json']);
    expect(exitCode).toBe(0);
    expect(control.runnerCalls).toHaveLength(2);
    expect(control.runnerCalls[0]?.args).toContain('remove');
    expect(control.runnerCalls[1]?.args).toContain('add');
    expect(envelope).toMatchObject({ ok: true, command: 'mcp.install' });
    const data = envelope['data'] as Record<string, unknown>;
    expect(data['ide']).toBe('claude-code');
    expect(data['skipped']).toBe(false);
    expect(data['summary']).toBe("claude-code: install ok — registered in scope 'user'");
  });

  it('when the add step fails, should report MCP_REGISTRATION_FAILED and exit 1', async () => {
    // given: a runner whose add command fails
    // when: mcp install --ide claude-code --json runs
    // then: the failure envelope carries the failed summary and exit code 1
    control.runnerPlan = 'add-fail';
    const { envelope, exitCode } = await runMcp(['install', '--ide', 'claude-code', '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'MCP_REGISTRATION_FAILED',
      message: 'the registration was not written: already registered'
    });
    const data = envelope['data'] as Record<string, unknown>;
    expect(data['summary']).toBe(
      'claude-code: install FAILED — the registration was not written: already registered'
    );
  });

  it('when the adapter declares no mcpInstall profile, should skip rather than fail', async () => {
    // given: the cursor adapter, which declares no registration profile
    // when: mcp install --ide cursor --json runs
    // then: the envelope succeeds with skipped true and no runner calls
    const { envelope, exitCode } = await runMcp(['install', '--ide', 'cursor', '--json']);
    expect(exitCode).toBe(0);
    expect(control.runnerCalls).toHaveLength(0);
    const data = envelope['data'] as Record<string, unknown>;
    expect(data['ide']).toBe('cursor');
    expect(data['skipped']).toBe(true);
    expect(data['summary']).toBe('cursor: skipped — adapter declares no mcpInstall profile');
  });

  it('when uninstall removes a registration, should report the removed scope', async () => {
    // given: a healthy uninstall runner
    // when: mcp uninstall --ide claude-code --json runs
    // then: only the remove step runs and the envelope reports one removed scope
    const { envelope, exitCode } = await runMcp(['uninstall', '--ide', 'claude-code', '--json']);
    expect(exitCode).toBe(0);
    expect(control.runnerCalls).toHaveLength(1);
    expect(control.runnerCalls[0]?.args).toContain('remove');
    const data = envelope['data'] as Record<string, unknown>;
    expect(data['summary']).toBe("claude-code: uninstall ok — removed 'peaks' from 1 scope(s)");
  });

  it('when no registration was present, should report uninstall success with the detail', async () => {
    // given: a runner whose remove step exits non-zero with a verdict
    // when: mcp uninstall --ide claude-code --json runs
    // then: the absence is a successful uninstall with the absent scope counted
    control.runnerPlan = 'remove-fail';
    const { envelope, exitCode } = await runMcp(['uninstall', '--ide', 'claude-code', '--json']);
    expect(exitCode).toBe(0);
    const data = envelope['data'] as Record<string, unknown>;
    expect(data['summary']).toBe(
      "claude-code: uninstall ok — no 'peaks' registration was present in any declared scope"
    );
  });

  it('when a removal scope never answered, should report MCP_REGISTRATION_FAILED', async () => {
    // given: a runner whose remove step returns answered false
    // when: mcp uninstall --ide claude-code --json runs
    // then: the unconfirmed removal fails the command with exit code 1
    control.runnerPlan = 'remove-unknown';
    const { envelope, exitCode } = await runMcp(['uninstall', '--ide', 'claude-code', '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'MCP_REGISTRATION_FAILED' });
    const data = envelope['data'] as Record<string, unknown>;
    expect(data['summary']).toBe(
      "claude-code: uninstall FAILED — the 'peaks' removal is unconfirmed: 1 scope(s) never answered"
    );
  });
});

describe('(behavior) adapter resolution', () => {
  it('when --ide is omitted, should detect the harness from context', async () => {
    // given: context detection returning claude-code
    // when: mcp install runs without --ide
    // then: detectIdeFromContext is consulted and claude-code is installed
    const { envelope, exitCode } = await runMcp(['install', '--json']);
    expect(exitCode).toBe(0);
    expect(control.detectCalls).toHaveLength(1);
    expect(control.detectCalls[0]?.cwd).toBe(ws.path);
    expect(control.detectCalls[0]?.parsedStdin).toBeNull();
    expect((envelope['data'] as Record<string, unknown>)['ide']).toBe('claude-code');
  });

  it('when --ide is empty, should fall back to context detection', async () => {
    // given: an empty --ide value and detection returning an unknown harness
    // when: mcp install --ide= --json runs
    // then: detection is called and the unknown harness is reported unsupported
    control.detectedIde = 'unknown-ide';
    const { envelope, exitCode } = await runMcp(['install', '--ide=', '--json']);
    expect(exitCode).toBe(1);
    expect(control.detectCalls).toHaveLength(1);
    expect(envelope).toMatchObject({ ok: false, code: 'MCP_HARNESS_UNSUPPORTED' });
  });

  it('when --ide names no registered adapter, should fail with MCP_HARNESS_UNSUPPORTED', async () => {
    // given: an explicit unsupported harness id
    // when: mcp install --ide no-such-ide --json runs
    // then: the failure envelope names the offending id and sets exit code 1
    const { envelope, exitCode } = await runMcp(['install', '--ide', 'no-such-ide', '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'mcp.install',
      code: 'MCP_HARNESS_UNSUPPORTED'
    });
    expect((envelope['data'] as Record<string, unknown>)['ide']).toBe('no-such-ide');
    expect(control.runnerCalls).toHaveLength(0);
  });
});

describe('(render) output channels', () => {
  it('when --json is absent on a successful install, should print the registration data', async () => {
    // given: a successful claude-code install without --json
    // when: mcp install runs
    // then: stdout is the data object parsed as JSON and stderr stays empty
    const { captured, exitCode } = await runMcp(['install', '--ide', 'claude-code']);
    expect(exitCode).toBe(0);
    const data = JSON.parse(captured.text()) as Record<string, unknown>;
    expect(data['ide']).toBe('claude-code');
    expect(data['skipped']).toBe(false);
    expect(captured.stderrText()).toBe('');
  });

  it('when --json is absent on an unsupported harness, should print the failure to stderr', async () => {
    // given: an unsupported harness without --json
    // when: mcp uninstall runs
    // then: stderr carries the code, message and next action
    const { captured, exitCode } = await runMcp(['uninstall', '--ide', 'no-such-ide']);
    expect(exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain(
      "MCP_HARNESS_UNSUPPORTED: No adapter is registered for harness 'no-such-ide'."
    );
    expect(captured.stderrText()).toContain('- Pass --ide with a registered adapter id');
  });
});

describe('(a11y) status and guidance', () => {
  it('when serve child exits by signal, should signal failure through exit code', async () => {
    // given: a server process killed by a signal
    // when: its exit event is handled
    // then: exitCode is non-zero so an MCP client sees the failure
    await runMcp(['serve']);
    expect(process.exitCode).toBe(0);
    control.emit('exit', null, 'SIGKILL');
    expect(process.exitCode).toBe(1);
  });

  it('when install runs against an unsupported harness, should suggest passing --ide', async () => {
    // given: a harness id with no adapter
    // when: mcp install runs with json output
    // then: the next action tells the caller to pass a registered ide
    const { envelope } = await runMcp(['install', '--ide', 'mystery', '--json']);
    expect(envelope['nextActions']).toEqual(['Pass --ide with a registered adapter id']);
  });
});
