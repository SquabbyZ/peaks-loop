// tests/unit/cli/sub-agent-detached-absolute-paths.test.ts
//
// The detached CLI handler must resolve runtimeDir/subAgentsDir against the
// project root (absolute) so the injected PEAKS_DISPATCH_RECORD passes the
// hook path guard instead of being rejected as a relative path.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { withEnv } from '../_setup/io.js';

vi.mock('peaks-loop-internal-runtime', () => ({
  dispatchDetached: vi.fn(async (input: { subAgentsDir: string; rid: string }) => ({
    pid: 1234,
    dispatchRecordPath: join(input.subAgentsDir, `dispatch-${input.rid}.json`),
    child: { on: vi.fn(), kill: vi.fn() },
    spawnError: null
  })),
  ResourceBudgetGuard: class {
    constructor(_cfg: { maxRssMb: number; maxCpuPct: number }) {}
    sample() {
      return { rssMb: 100, cpuPct: 1 };
    }
    enforce(input: { active: number }, opts: { maxConcurrent: number }) {
      return { throttle: input.active > opts.maxConcurrent };
    }
  }
}));

import { dispatchDetached } from 'peaks-loop-internal-runtime';
import { dispatch } from '../../../src/cli/commands/sub-agent/detached.js';

declareDimensions(
  'tests/unit/cli/sub-agent-detached-absolute-paths.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the test asserts structured call arguments and paths' },
    { dim: 'a11y', reason: 'no user-visible text or exit code' }
  ]
);

describe('Scenario: integration — detached handler passes absolute dirs', () => {
  it('when a project path is supplied, should pass absolute runtime and record dirs', async () => {
    // given: a throwaway absolute project root and a session id
    // when:  the detached handler dispatches
    // then:  dispatchDetached receives absolute dirs under that project root
    const project = mkdtempSync(join(tmpdir(), 'peaks-detached-abs-'));
    withEnv('PEAKS_SESSION_ID', 'sid-detached-abs');
    try {
      const out = await dispatch({
        role: 'rd',
        prompt: 'do X',
        requestId: 'rid-detached-abs',
        mode: 'detached',
        vendor: 'claude',
        project,
        json: true
      });
      expect(out.ok).toBe(true);
      const call = vi.mocked(dispatchDetached).mock.calls.at(-1)?.[0] as
        { runtimeDir: string; subAgentsDir: string } | undefined;
      expect(call).toBeDefined();
      expect(isAbsolute(call?.runtimeDir ?? '')).toBe(true);
      expect(isAbsolute(call?.subAgentsDir ?? '')).toBe(true);
      expect(call?.runtimeDir).toBe(
        resolve(project, '.peaks', '_runtime', 'sid-detached-abs', 'detached')
      );
      expect(call?.subAgentsDir).toBe(
        resolve(project, '.peaks', '_sub_agents', 'sid-detached-abs')
      );
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });
});
