// tests/unit/runtime/process-supervisor-env.test.ts
//
// ProcessSupervisor passes an injected child environment through to spawn,
// and leaves the spawn options env-free when the caller supplies none.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

interface FakeChild {
  pid: number;
  on: () => void;
  kill: () => void;
}

const spawnMock = vi.hoisted(() =>
  vi.fn<(binary: string, args: readonly string[], opts: Record<string, unknown>) => FakeChild>()
);

vi.mock('node:child_process', () => ({
  spawn: spawnMock
}));

import { ProcessSupervisor } from '../../../packages/peaks-loop-internal-runtime/src/process-supervisor.js';

declareDimensions(
  'tests/unit/runtime/process-supervisor-env.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the assertions cover spawn call options' },
    { dim: 'a11y', reason: 'no user-visible text or exit code' }
  ]
);

const roots: string[] = [];

function makeRuntimeDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-supervisor-env-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('Scenario: behavior — child environment passthrough', () => {
  it('when an env object is supplied, should pass it to spawn', async () => {
    // given: a supervisor and an explicit child environment
    // when:  spawn runs
    // then:  spawn receives that exact env object
    spawnMock.mockReset();
    spawnMock.mockReturnValue({ pid: 101, on: vi.fn(), kill: vi.fn() });
    const sup = new ProcessSupervisor({ runtimeDir: makeRuntimeDir() });
    const env = { ...process.env, PEAKS_DISPATCH_RECORD: '/x/dispatch-a.json' };
    await sup.spawn('claude', ['-p', 'x'], { detach: false, rid: 'r-env', env });
    const opts = spawnMock.mock.calls[0]?.[2];
    expect(opts?.['env']).toEqual(env);
  });

  it('when no env is supplied, should leave spawn options env-free', async () => {
    // given: a supervisor with no env option
    // when:  spawn runs
    // then:  the spawn options contain no env key
    spawnMock.mockReset();
    spawnMock.mockReturnValue({ pid: 102, on: vi.fn(), kill: vi.fn() });
    const sup = new ProcessSupervisor({ runtimeDir: makeRuntimeDir() });
    await sup.spawn('claude', ['-p', 'x'], { detach: false, rid: 'r-noenv' });
    const opts = spawnMock.mock.calls[0]?.[2];
    expect(opts).toBeDefined();
    expect(opts).not.toHaveProperty('env');
  });
});
