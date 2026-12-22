// tests/unit/cli/commands/runtime-compact-commands.test.ts
//
// `peaks runtime compact` resolution and result rendering through the
// registered Commander tree. Registry files live in temp project roots and
// compact calls are driven with prototype spies so no vendor binary is needed.
//
// Dimensions covered: behavior, integration, render, a11y.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';

import {
  ensureRegistryDir,
  join as reexportedJoin,
  registerRuntimeCommands,
  registryFileFor
} from '../../../../src/cli/commands/runtime-commands.js';
import { RuntimeService } from '../../../../src/services/runtime/runtime-service.js';
import { AdapterRegistry } from '../../../../src/services/adapter/adapter-registry.js';
import type {
  VendorAdapter,
  VendorCompactResult
} from '../../../../src/services/runtime/vendor-adapter.js';

declareDimensions('tests/unit/cli/commands/runtime-compact-commands.test.ts', [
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
  const root = mkdtempSync(join(tmpdir(), 'peaks-runtime-compact-'));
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

function fakeCompactResult(
  exitCode: number,
  warning?: string
): VendorCompactResult & { warning?: string } {
  return {
    exitCode,
    stdout: exitCode === 0 ? 'compacted' : '',
    stderr: exitCode === 0 ? '' : 'stderr text',
    ...(warning === undefined ? {} : { warning })
  };
}

function fakeAdapter(compact: VendorAdapter['compact']): VendorAdapter {
  return {
    id: 'custom',
    displayName: 'Custom',
    detect: async () => true,
    compact
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(behavior) runtime compact resolution and results', () => {
  it('when --via names an unknown adapter, should surface the built-in no-op warning', async () => {
    // given: a temp project with no registry file
    // when: runtime compact runs with --via unknown-vendor
    // then: RuntimeService returns its warning and exit code stays 0
    const root = makeRoot();
    const result = await runRuntime([
      'compact',
      '--project',
      root,
      '--via',
      'unknown-vendor',
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.envelope.data).toMatchObject({
      via: 'unknown-vendor',
      source: 'built-in',
      compact: { exitCode: 0 }
    });
    expect(result.envelope.warnings[0]).toContain(
      'no built-in adapter registered for id="unknown-vendor"'
    );
    expect(result.envelope.nextActions).toEqual(['Compact completed.']);
  });

  it('when a built-in adapter exits 127, should warn about the missing binary and exit 1', async () => {
    // given: compactVia returns 127 plus an adapter warning
    // when: runtime compact runs with --via codex
    // then: both warnings are reported and exit code is 1
    const root = makeRoot();
    vi.spyOn(RuntimeService.prototype, 'compactVia').mockResolvedValue(
      fakeCompactResult(127, 'adapter warning')
    );
    const result = await runRuntime(['compact', '--project', root, '--via', 'codex', '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope.warnings).toEqual([
      'adapter warning',
      'built-in adapter "codex" binary not found on PATH; compact is a no-op'
    ]);
    expect(result.envelope.nextActions).toEqual([
      'Compact exited with code 127. Check stderr above.'
    ]);
  });

  it('when a built-in adapter exits non-zero, should report the exit code and no warnings', async () => {
    // given: compactVia returns exit code 3 without a warning
    // when: runtime compact runs with --via codex
    // then: warnings stay empty and the next action names exit code 3
    const root = makeRoot();
    vi.spyOn(RuntimeService.prototype, 'compactVia').mockResolvedValue(fakeCompactResult(3));
    const result = await runRuntime(['compact', '--project', root, '--via', 'codex', '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope.warnings).toEqual([]);
    expect(result.envelope.nextActions).toEqual([
      'Compact exited with code 3. Check stderr above.'
    ]);
  });

  it('when a registered adapter succeeds, should report the registry source and pass force', async () => {
    // given: a valid registry file and a resolved fake adapter recording force
    // when: runtime compact runs with --via custom --force
    // then: source is registry, force true is forwarded and exit code is 0
    const root = makeRoot();
    const registryFile = join(root, '.peaks', 'runtime', 'adapters.json');
    mkdirSync(join(root, '.peaks', 'runtime'), { recursive: true });
    writeFileSync(
      registryFile,
      JSON.stringify({
        version: 1,
        adapters: [{ id: 'custom', displayName: 'Custom', binary: 'fake', args: [] }]
      }),
      'utf8'
    );
    let seenForce: boolean | undefined;
    vi.spyOn(AdapterRegistry.prototype, 'resolve').mockReturnValue(
      fakeAdapter(async (args) => {
        seenForce = args?.force;
        return { exitCode: 0, stdout: 'done', stderr: '' };
      })
    );
    const result = await runRuntime([
      'compact',
      '--project',
      root,
      '--via',
      'custom',
      '--force',
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    expect(seenForce).toBe(true);
    expect(result.envelope.data).toMatchObject({
      via: 'custom',
      source: 'registry',
      compact: { exitCode: 0, stdout: 'done', stderr: '' }
    });
    expect(result.envelope.warnings).toEqual([]);
    expect(result.envelope.nextActions).toEqual(['Compact completed.']);
  });

  it('when a registered adapter exits 127, should warn about the binary and exit 1', async () => {
    // given: the registered adapter resolves to a 127 result
    // when: runtime compact runs with --via custom
    // then: the registry warning names the adapter and exit is 1
    const root = makeRoot();
    vi.spyOn(AdapterRegistry.prototype, 'resolve').mockReturnValue(
      fakeAdapter(async () => ({ exitCode: 127, stdout: '', stderr: 'missing' }))
    );
    const result = await runRuntime(['compact', '--project', root, '--via', 'custom', '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope.warnings).toEqual([
      'binary for adapter "custom" not found on PATH; compact is a no-op'
    ]);
    expect(result.envelope.nextActions).toEqual([
      'Compact exited with code 127. Check stderr above.'
    ]);
  });

  it('when a registered adapter exits 2, should forward the non-zero code with no warnings', async () => {
    // given: the registered adapter resolves to exit code 2
    // when: runtime compact runs with --via custom
    // then: warnings are empty and the next action names code 2
    const root = makeRoot();
    vi.spyOn(AdapterRegistry.prototype, 'resolve').mockReturnValue(
      fakeAdapter(async () => ({ exitCode: 2, stdout: '', stderr: 'bad' }))
    );
    const result = await runRuntime(['compact', '--project', root, '--via', 'custom', '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope.warnings).toEqual([]);
    expect(result.envelope.nextActions).toEqual([
      'Compact exited with code 2. Check stderr above.'
    ]);
  });

  it('when no --via is passed and a vendor is detected, should compact the detected vendor', async () => {
    // given: CODEX_HOME set and a compactVia spy
    // when: runtime compact runs without --via
    // then: compactVia receives codex and force false
    const root = makeRoot();
    const home = makeRoot();
    neutralEnv(home);
    withEnv('CODEX_HOME', join(home, 'codex-home'));
    const compactVia = vi
      .spyOn(RuntimeService.prototype, 'compactVia')
      .mockResolvedValue(fakeCompactResult(0));
    const result = await runRuntime(['compact', '--project', root, '--json']);
    expect(result.exitCode).toBe(0);
    expect(compactVia).toHaveBeenCalledWith('codex', false);
    expect(result.envelope.data).toMatchObject({ via: 'codex', source: 'built-in' });
  });

  it('when no --via is passed and no vendor is detected, should fail with NO_VENDOR_SPECIFIED', async () => {
    // given: a neutral env/home with no vendor sentinel
    // when: runtime compact runs without --via
    // then: the envelope fails with NO_VENDOR_SPECIFIED and exit 1
    const root = makeRoot();
    const home = makeRoot();
    neutralEnv(home);
    const result = await runRuntime(['compact', '--project', root, '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      command: 'runtime.compact',
      code: 'NO_VENDOR_SPECIFIED'
    });
    expect(result.envelope.data['detected']).toMatchObject({ vendor: 'unknown' });
    expect(result.envelope.nextActions[0]).toContain('Pass --via <vendor-id>');
  });

  it('when compactVia throws, should fail with RUNTIME_COMPACT_FAILED', async () => {
    // given: compactVia rejects with an error
    // when: runtime compact runs with --via codex --json
    // then: the envelope carries RUNTIME_COMPACT_FAILED and exit 1
    const root = makeRoot();
    vi.spyOn(RuntimeService.prototype, 'compactVia').mockRejectedValue(
      new Error('compact exploded')
    );
    const result = await runRuntime(['compact', '--project', root, '--via', 'codex', '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      command: 'runtime.compact',
      code: 'RUNTIME_COMPACT_FAILED',
      message: 'compact exploded'
    });
  });
});

describe('(integration) registry file handling and cwd fallback', () => {
  it('when the adapter registry is corrupt, should fall back to the built-in path', async () => {
    // given: a corrupt .peaks/runtime/adapters.json plus a compactVia spy
    // when: runtime compact runs for codex
    // then: the corrupt registry is ignored and the built-in adapter runs
    const root = makeRoot();
    mkdirSync(join(root, '.peaks', 'runtime'), { recursive: true });
    writeFileSync(join(root, '.peaks', 'runtime', 'adapters.json'), '{bad json', 'utf8');
    const compactVia = vi
      .spyOn(RuntimeService.prototype, 'compactVia')
      .mockResolvedValue(fakeCompactResult(0));
    const result = await runRuntime(['compact', '--project', root, '--via', 'codex', '--json']);
    expect(result.exitCode).toBe(0);
    expect(compactVia).toHaveBeenCalledWith('codex', false);
    expect(result.envelope.data).toMatchObject({ via: 'codex', source: 'built-in' });
  });

  it('when --project is omitted or --via is empty, should resolve cwd and detect the vendor', async () => {
    // given: cwd set to a temp directory and CODEX_HOME configured
    // when: compact runs with an empty --via and then with no --via
    // then: both invocations use codex against the cwd root
    const cwd = makeRoot();
    const home = makeRoot();
    neutralEnv(home);
    withEnv('CODEX_HOME', join(home, 'codex-home'));
    const compactVia = vi
      .spyOn(RuntimeService.prototype, 'compactVia')
      .mockResolvedValue(fakeCompactResult(0));
    const previousCwd = process.cwd();
    process.chdir(cwd);
    try {
      const first = await runRuntime(['compact', '--via', '', '--json']);
      const second = await runRuntime(['compact', '--json']);
      expect(first.exitCode).toBe(0);
      expect(second.exitCode).toBe(0);
      expect(compactVia).toHaveBeenCalledWith('codex', false);
    } finally {
      process.chdir(previousCwd);
      compactVia.mockRestore();
    }
  });

  it('when registry helpers are called, should create the runtime dir and return its path', () => {
    // given: a fresh temp project root
    // when: registryFileFor and ensureRegistryDir run
    // then: the .peaks/runtime directory exists and the path matches join
    const root = makeRoot();
    const file = registryFileFor(root);
    expect(file).toBe(join(root, '.peaks', 'runtime', 'adapters.json'));
    expect(existsSync(join(root, '.peaks', 'runtime'))).toBe(true);
    expect(() => ensureRegistryDir(file)).not.toThrow();
    expect(reexportedJoin('a', 'b')).toBe(join('a', 'b'));
  });
});

describe('(render) compact output shape', () => {
  it('when a built-in compact succeeds, should emit only exitCode, stdout and stderr', async () => {
    // given: compactVia returns 0 with output and a warning
    // when: runtime compact runs with --json
    // then: the compact object omits warning and carries the three output fields
    const root = makeRoot();
    vi.spyOn(RuntimeService.prototype, 'compactVia').mockResolvedValue({
      exitCode: 0,
      stdout: 'done',
      stderr: 'note',
      warning: 'ignored?'
    });
    const result = await runRuntime(['compact', '--project', root, '--via', 'codex', '--json']);
    expect(result.envelope.data['compact']).toEqual({
      exitCode: 0,
      stdout: 'done',
      stderr: 'note'
    });
    expect(result.envelope.warnings).toEqual(['ignored?']);
  });
});

describe('(a11y) human-facing compact failure text', () => {
  it('when compact fails without --json, should print the failure code on stderr', async () => {
    // given: compactVia rejects with an error
    // when: runtime compact runs without --json
    // then: stderr carries RUNTIME_COMPACT_FAILED and the process exits 1
    const root = makeRoot();
    vi.spyOn(RuntimeService.prototype, 'compactVia').mockRejectedValue(
      new Error('compact exploded')
    );
    const result = await runRuntime(['compact', '--project', root, '--via', 'codex']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('RUNTIME_COMPACT_FAILED: compact exploded');
  });
});
