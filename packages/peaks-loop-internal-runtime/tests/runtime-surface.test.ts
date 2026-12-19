// packages/peaks-loop-internal-runtime/tests/runtime-surface.test.ts
//
// The package's own public surface — the contract the barrel publishes to a
// consumer (a sub-agent detached by peaks-code).
//
// WHY THIS FILE EXISTS. The package's `test` script ran
// `vitest run tests/unit/runtime`, a directory that is not in this package: the
// runtime cases moved to the root suite, so `pnpm -r --filter "./packages/*" run
// test` exited 1 on every OS with "No test files found". A green that collected
// nothing is a red, so this file is the package's own evidence. It imports
// `../src/index.js` — the same barrel a consumer imports — and asserts the
// version contract and the exported collaborators.
//
// WHAT IS CONSTRUCTED HERE IS ONLY WHAT IS CHEAP AND SIDE-EFFECT FREE. Adapters
// take no arguments, the registry is empty, and the supervisor/lifecycle point at
// a temp directory that is created and removed without being written to. Nothing
// spawns a vendor CLI or starts a process.
//
// Run with: pnpm -F peaks-loop-internal-runtime test

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  AutoCompactAdapter,
  ClaudeAdapter,
  CodexAdapter,
  CopilotAdapter,
  LifecycleOwner,
  ProcessSupervisor,
  PromptBuilder,
  ResourceBudgetGuard,
  RUNTIME_NPM_VERSION,
  RUNTIME_VERSION,
  SpawnErrorRecordUnwrittenError,
  StatusProtocol,
  VendorAdapterRegistry,
  defaultRegistry,
  dispatchDetached,
  writeDispatchRecord
} from '../src/index.js';
import type { WriteDispatchRecordOptions } from '../src/index.js';

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

describe('Scenario: the package publishes its version contract', () => {
  it('when the barrel is imported, should expose RUNTIME_VERSION as a semver string', () => {
    // given: the barrel is imported above
    // when:  the root protocol version is read
    // then:  it is a semver string a consumer can compare against
    const version = RUNTIME_VERSION;
    expect(typeof version).toBe('string');
    expect(version).toMatch(SEMVER);
  });

  it('when the barrel is imported, should expose RUNTIME_NPM_VERSION as a semver string', () => {
    // given: the barrel is imported above
    // when:  the independent npm version is read
    // then:  it is present and semver-shaped
    const version = RUNTIME_NPM_VERSION;
    expect(typeof version).toBe('string');
    expect(version).toMatch(SEMVER);
  });

  it('when both versions are compared, should keep the npm version independent', () => {
    // given: the two version constants the module documents as tracking different things
    // when:  they are compared
    // then:  a root bump must not silently collapse them into one number
    expect(RUNTIME_NPM_VERSION).not.toBe(RUNTIME_VERSION);
  });

  it('when the writer surface is consumed, should export the writer, its options type and its error', () => {
    // given: the barrel's writer exports
    // when:  the options type is used and the error class is constructed
    // then:  the named options type and typed error are part of the public surface
    const options: WriteDispatchRecordOptions = { lockMaxWaitMs: 10 };
    const error = new SpawnErrorRecordUnwrittenError(
      'C:\\tmp\\dispatch.json',
      Object.assign(new Error('missing'), { code: 'ENOENT' }) as NodeJS.ErrnoException
    );
    expect(options.lockMaxWaitMs).toBe(10);
    expect(typeof writeDispatchRecord).toBe('function');
    expect(error.code).toBe('SPAWN_ERROR_RECORD_UNWRITTEN');
    expect(error.recordPath).toBe('C:\\tmp\\dispatch.json');
    expect(error.spawnErrorCode).toBe('ENOENT');
  });
});

describe('Scenario: the vendor adapter registry is usable', () => {
  it('when the default registry is built, should hold one adapter per vendor', () => {
    // given: the default registry the runtime falls back to
    // when:  its adapters are listed and their ids sorted
    // then:  claude, codex and copilot are all registered
    const registry = defaultRegistry();
    const ids = registry
      .list()
      .map((adapter) => adapter.id)
      .sort();
    expect(ids).toEqual(['claude', 'codex', 'copilot']);
  });

  it('when an adapter is registered and fetched, should return the same instance', () => {
    // given: an empty registry and one adapter
    // when:  the adapter is registered and fetched by id
    // then:  the registered instance comes back, and an unknown id yields undefined
    const registry = new VendorAdapterRegistry();
    const adapter = new ClaudeAdapter();
    registry.register(adapter);
    expect(registry.get('claude')).toBe(adapter);
    expect(registry.get('codex')).toBeUndefined();
  });

  it('when each adapter is constructed, should publish a binary and a prompt budget', () => {
    // given: the three vendor adapters
    // when:  each adapter's public surface is read
    // then:  every one names a binary, a byte budget and headless arguments
    const adapters = [new ClaudeAdapter(), new CodexAdapter(), new CopilotAdapter()];
    for (const adapter of adapters) {
      expect(adapter.binary.length).toBeGreaterThan(0);
      expect(adapter.maxPromptBytes).toBeGreaterThan(0);
      expect(adapter.headlessArgs('hi').length).toBeGreaterThan(0);
    }
  });
});

describe('Scenario: the runtime collaborators are constructible', () => {
  it('when the collaborators are constructed, should expose their public entry points', () => {
    // given: a scratch directory the collaborators only store as a path
    // when:  the supervisor, lifecycle and pure collaborators are constructed
    // then:  the public methods the dispatch path calls are functions
    const dir = mkdtempSync(join(tmpdir(), 'peaks-runtime-surface-'));
    try {
      const supervisor = new ProcessSupervisor({ runtimeDir: dir });
      const lifecycle = new LifecycleOwner(dir);
      expect(typeof supervisor.spawn).toBe('function');
      expect(typeof lifecycle.register).toBe('function');
      expect(typeof lifecycle.markExit).toBe('function');
      expect(typeof lifecycle.reap).toBe('function');
      expect(new PromptBuilder()).toBeInstanceOf(PromptBuilder);
      expect(new AutoCompactAdapter()).toBeInstanceOf(AutoCompactAdapter);
      expect(new StatusProtocol()).toBeInstanceOf(StatusProtocol);
      expect(new ResourceBudgetGuard({ maxRssMb: 512, maxCpuPct: 80 })).toBeInstanceOf(
        ResourceBudgetGuard
      );
      expect(typeof dispatchDetached).toBe('function');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
