// tests/unit/cli/commands/runtime-commands.test.ts
//
// `peaks runtime detect|list` through the registered Commander tree. Vendor
// detection runs against controlled env/home; errors are injected through
// prototype/module spies.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';

import { registerRuntimeCommands } from '../../../../src/cli/commands/runtime-commands.js';
import * as detectorModule from '../../../../src/services/runtime/runtime-detector.js';
import { RuntimeService } from '../../../../src/services/runtime/runtime-service.js';

declareDimensions('tests/unit/cli/commands/runtime-commands.test.ts', [
  'behavior',
  'integration',
  'render',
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

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-runtime-cmd-'));
  roots.push(root);
  return root;
}

function neutralEnv(emptyHome: string): void {
  withEnv('CLAUDE_CODE', undefined);
  withEnv('CLAUDE_CODE_ENTRYPOINT', undefined);
  withEnv('CODEX_HOME', undefined);
  withEnv('GITHUB_COPILOT', undefined);
  withEnv('HOME', emptyHome);
  withEnv('USERPROFILE', emptyHome);
}

async function runRuntime(args: readonly string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
  envelope: Envelope;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerRuntimeCommands(program, io);
  const previousExitCode = process.exitCode;
  process.exitCode = 0;
  await program.parseAsync(['runtime', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  process.exitCode = previousExitCode;
  const raw = captured.stdout.join('');
  let envelope: Envelope = {
    ok: false,
    command: '',
    data: {},
    warnings: [],
    nextActions: []
  };
  try {
    envelope = JSON.parse(raw) as Envelope;
  } catch {
    envelope = { ok: false, command: '', data: {}, warnings: [], nextActions: [] };
  }
  return { stdout: captured.text(), stderr: captured.stderrText(), exitCode, envelope };
}

afterEach(() => {
  vi.restoreAllMocks();
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(behavior) runtime detect', () => {
  it('when CODEX_HOME is set, should report codex and suggest its compact command', async () => {
    // given: a neutral home with CODEX_HOME pointing at a temp directory
    // when: runtime detect runs with --json
    // then: the codex vendor is reported with the matching next action
    const home = makeRoot();
    neutralEnv(home);
    withEnv('CODEX_HOME', join(home, 'codex-home'));
    const result = await runRuntime(['detect', '--json']);
    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({
      ok: true,
      command: 'runtime.detect',
      data: { vendor: 'codex', reason: 'CODEX_HOME / ~/.codex matched' }
    });
    expect(result.envelope.nextActions).toEqual([
      'Run `peaks runtime compact --via codex` to invoke its compact verb.'
    ]);
  });

  it('when no vendor sentinel exists, should report unknown and point at adapter register', async () => {
    // given: a neutral home with no sentinel env vars or dot directories
    // when: runtime detect runs with --json
    // then: unknown is reported with the custom-adapter next action
    const home = makeRoot();
    neutralEnv(home);
    const result = await runRuntime(['detect', '--json']);
    expect(result.exitCode).toBe(0);
    expect(result.envelope.data).toMatchObject({ vendor: 'unknown' });
    expect(result.envelope.nextActions[0]).toContain('No vendor sentinel detected');
  });

  it('when detect runs without --json, should print the data payload and next line', async () => {
    // given: CLAUDE_CODE is set to 1
    // when: runtime detect runs without --json
    // then: stdout carries the vendor JSON followed by a next line
    const home = makeRoot();
    neutralEnv(home);
    withEnv('CLAUDE_CODE', '1');
    const result = await runRuntime(['detect']);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('"vendor": "claude-code"');
    expect(result.stdout).toContain('next: Run `peaks runtime compact --via claude-code`');
  });

  it('when detectRuntime throws, should fail with RUNTIME_DETECT_FAILED and exit 1', async () => {
    // given: the detector throws an unexpected error
    // when: runtime detect runs with --json
    // then: the envelope carries RUNTIME_DETECT_FAILED and the process exits 1
    vi.spyOn(detectorModule, 'detectRuntime').mockImplementation(() => {
      throw new Error('detector exploded');
    });
    const result = await runRuntime(['detect', '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      command: 'runtime.detect',
      code: 'RUNTIME_DETECT_FAILED',
      message: 'detector exploded'
    });
  });
});

describe('(behavior) runtime list', () => {
  it('when list runs with --json, should enumerate the three built-in adapters', async () => {
    // given: a fresh RuntimeService over the default built-in adapters
    // when: runtime list runs with --json
    // then: all three adapters are listed with id and displayName
    const result = await runRuntime(['list', '--json']);
    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({ ok: true, command: 'runtime.list' });
    expect(result.envelope.data['builtIn']).toEqual([
      { id: 'claude-code', displayName: 'Claude Code' },
      { id: 'codex', displayName: 'Codex' },
      { id: 'copilot', displayName: 'GitHub Copilot' }
    ]);
    expect(result.envelope.nextActions[0]).toContain('peaks adapter register');
  });

  it('when listing adapters throws, should fail with RUNTIME_LIST_FAILED', async () => {
    // given: listBuiltInAdapters throws
    // when: runtime list runs with --json
    // then: the envelope is RUNTIME_LIST_FAILED with exit code 1
    vi.spyOn(RuntimeService.prototype, 'listBuiltInAdapters').mockImplementation(() => {
      throw new Error('list exploded');
    });
    const result = await runRuntime(['list', '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      command: 'runtime.list',
      code: 'RUNTIME_LIST_FAILED',
      message: 'list exploded'
    });
  });
});

describe('(integration) environment-driven detect branches', () => {
  it('when CODEX_HOME points at a directory, should detect codex without touching home', async () => {
    // given: an empty home and a CODEX_HOME path inside it
    // when: runtime detect runs with --json
    // then: detection succeeds from the env var alone
    const home = makeRoot();
    neutralEnv(home);
    withEnv('CODEX_HOME', join(home, 'missing-dir'));
    const result = await runRuntime(['detect', '--json']);
    expect(result.envelope.data).toMatchObject({ vendor: 'codex' });
  });
});

describe('(render) detect payload shape', () => {
  it('when detect reports unknown, should include vendor and reason fields', async () => {
    // given: a neutral home
    // when: runtime detect runs with --json
    // then: the data object has exactly vendor and reason strings
    const home = makeRoot();
    neutralEnv(home);
    const result = await runRuntime(['detect', '--json']);
    expect(Object.keys(result.envelope.data).sort()).toEqual(['reason', 'vendor']);
    expect(typeof result.envelope.data['reason']).toBe('string');
  });
});

describe('(a11y) human-facing detect failure text', () => {
  it('when detect fails without --json, should print the failure code on stderr', async () => {
    // given: the detector throws an error
    // when: runtime detect runs without --json
    // then: stderr carries RUNTIME_DETECT_FAILED and exit code is 1
    vi.spyOn(detectorModule, 'detectRuntime').mockImplementation(() => {
      throw new Error('detector exploded');
    });
    const result = await runRuntime(['detect']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('RUNTIME_DETECT_FAILED: detector exploded');
  });
});
