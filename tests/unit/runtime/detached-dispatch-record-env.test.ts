// tests/unit/runtime/detached-dispatch-record-env.test.ts
//
// Detached production wiring: the spawned vendor child receives
// PEAKS_DISPATCH_RECORD pointing at the same record path returned on the
// dispatch result, and that record exists before the child starts.

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { handleToolFaceGate } from '../../../src/services/hooks/tool-face-gate.js';

interface SpawnCall {
  readonly binary: string;
  readonly args: readonly string[];
  readonly opts: { readonly env?: Record<string, string | undefined> };
}

const signal = vi.hoisted(() => ({
  settled: null as NodeJS.ErrnoException | null,
  calls: [] as SpawnCall[]
}));

vi.mock('../../../packages/peaks-loop-internal-runtime/src/process-supervisor', () => ({
  ProcessSupervisor: class {
    spawn = vi.fn(async (binary: string, args: string[], opts: SpawnCall['opts']) => {
      signal.calls.push({ binary, args, opts });
      return {
        pid: 999,
        kill: vi.fn(),
        child: { on: vi.fn() },
        settled: Promise.resolve(signal.settled)
      };
    });
  }
}));
vi.mock('../../../packages/peaks-loop-internal-runtime/src/lifecycle', () => ({
  LifecycleOwner: class {
    register = vi.fn();
    markExit = vi.fn(async () => {});
  }
}));

import { dispatchDetached } from '../../../packages/peaks-loop-internal-runtime/src/dispatch.js';

declareDimensions(
  'tests/unit/runtime/detached-dispatch-record-env.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the assertions cover structured records and call options' },
    { dim: 'a11y', reason: 'no user-visible text or exit code' }
  ]
);

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-detached-env-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  signal.settled = null;
  signal.calls.length = 0;
});

describe('Scenario: integration — detached child receives the record context', () => {
  it('when a detached launch succeeds, should inject the record path env and pre-write the record', async () => {
    // given: a temp detached runtime with no spawn error
    // when:  dispatchDetached runs
    // then:  spawn receives PEAKS_DISPATCH_RECORD equal to the returned record path
    const root = makeRoot();
    const r = await dispatchDetached({
      sid: 's-env',
      rid: 'r-env',
      role: 'qa',
      vendor: 'claude',
      userTask: 'do X',
      files: [],
      refs: [],
      runtimeDir: join(root, 'runtime'),
      subAgentsDir: join(root, 'subagents')
    });
    expect(signal.calls[0]?.opts.env?.PEAKS_DISPATCH_RECORD).toBe(r.dispatchRecordPath);
    expect(existsSync(r.dispatchRecordPath)).toBe(true);
    const record = JSON.parse(readFileSync(r.dispatchRecordPath, 'utf8')) as { status: string };
    expect(record.status).toBe('running');
  });

  it('when the vendor launch fails, should keep the same record path and mark it failed', async () => {
    // given: a spawn that resolves with ENOENT
    // when:  dispatchDetached runs
    // then:  the env still points at the same record and the record is marked failed
    signal.settled = Object.assign(new Error('missing vendor cli'), {
      code: 'ENOENT'
    }) as NodeJS.ErrnoException;
    const root = makeRoot();
    const r = await dispatchDetached({
      sid: 's-fail',
      rid: 'r-fail',
      role: 'qa',
      vendor: 'claude',
      userTask: 'do X',
      files: [],
      refs: [],
      runtimeDir: join(root, 'runtime'),
      subAgentsDir: join(root, 'subagents')
    });
    expect(signal.calls[0]?.opts.env?.PEAKS_DISPATCH_RECORD).toBe(r.dispatchRecordPath);
    const record = JSON.parse(readFileSync(r.dispatchRecordPath, 'utf8')) as {
      status: string;
      spawnError?: { code?: string };
    };
    expect(record.status).toBe('failed');
    expect(record.spawnError?.code).toBe('ENOENT');
  });

  it('when a relative sub-agents dir is used, should inject an absolute path the hook accepts', async () => {
    // given: a relative subAgentsDir/runtimeDir rooted at the current cwd
    // when:  dispatchDetached runs and the hook gate receives its env path
    // then:  the record path is absolute and the out-of-face tool is denied as tool-face
    const root = makeRoot();
    const previousCwd = process.cwd();
    try {
      process.chdir(root);
      const r = await dispatchDetached({
        sid: 's-rel',
        rid: 'r-rel',
        role: 'qa',
        vendor: 'claude',
        userTask: 'do X',
        files: [],
        refs: [],
        runtimeDir: '.peaks/_runtime/s-rel/detached',
        subAgentsDir: '.peaks/_sub_agents/s-rel',
        borders: {
          version: 1,
          stepBudget: { maxSteps: 24 },
          costBudget: { maxCostUsd: 5 },
          toolFace: { role: 'qa', allowedTools: ['read'], source: 'default' },
          stopAssertion: { gate: 'qa:verdict-issued', ref: 'request:r-rel' },
          failureExit: {
            path: 'repair-loop-blocked-txt',
            maxRepairCycles: 3,
            blockCommand: 'peaks job block'
          }
        }
      });
      expect(isAbsolute(r.dispatchRecordPath)).toBe(true);
      expect(signal.calls[0]?.opts.env?.PEAKS_DISPATCH_RECORD).toBe(r.dispatchRecordPath);
      const gate = handleToolFaceGate(root, 'Write', null, {
        PEAKS_DISPATCH_RECORD: r.dispatchRecordPath
      });
      expect(gate.handled).toBe(true);
      if (gate.handled) {
        expect(gate.reason).toContain('tool-face denied: tool "write"');
        expect(gate.reason).not.toContain('unsafe');
        expect(gate.reason).not.toContain('unreadable');
      }
    } finally {
      process.chdir(previousCwd);
    }
  });
});
