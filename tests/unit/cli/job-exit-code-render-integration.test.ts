// tests/unit/cli/job-exit-code-render-integration.test.ts
//
// The render and integration halves of `job-exit-code.test.ts` (5.0.8
// file-size campaign): a non-zero exit always comes with `ok: false`, and the
// exit code survives the real command wiring. Every case is moved verbatim;
// the shared drivers live in `_job-exit-code-helpers.ts`.
//
// Dimensions covered:
//   - render:      the envelope `ok` value behind the exit code
//   - integration: real `registerJobCommands` + real job-state fs; only the two
//                  process-spawning / telemetry boundaries are mocked
//   - behavior:    per-invocation exit codes across both channels
//   - a11y:        the exit code itself — the surface a script reads
//
// Run with:
//   pnpm vitest run tests/unit/cli/job-exit-code-render-integration.test.ts

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { declareDimensions } from '../_setup/4dim-template.js';
import { withEnv } from '../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../_setup/tmp-workspace.js';
import {
  asEnvelope,
  COMMIT_SHA,
  JOB_ID,
  runJobExit,
  seedJob,
  SESSION_ID
} from './_job-exit-code-helpers.js';

declareDimensions('tests/unit/cli/job-exit-code-render-integration.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const __autorefresh = vi.hoisted(() => ({ refreshCodegraphAfterSlice: vi.fn() }));
const __events = vi.hoisted(() => ({ shouldThrow: false }));

// The refresh spawns a process, so that boundary is replaced. `codegraphRefreshNotice`
// is NOT replaced: the real rule decides which refresh outcomes become a warning,
// so the advisory control exercises the shipped policy rather than a stub.
vi.mock('../../../src/services/codegraph/codegraph-autorefresh.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../src/services/codegraph/codegraph-autorefresh.js')
  >()),
  refreshCodegraphAfterSlice: __autorefresh.refreshCodegraphAfterSlice
}));

// Only `job-commands.ts` imports this module, so a throwing emit reaches the two
// best-effort catches and nothing else.
vi.mock('../../../src/services/job/job-event-emitter.js', () => ({
  emitJobEvent: () => {
    if (__events.shouldThrow) throw new Error('event sink unavailable');
  }
}));

let ws: TmpWorkspace;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-job-exit-code-');
  withEnv('PEAKS_SESSION_ID', undefined);
  __events.shouldThrow = false;
  __autorefresh.refreshCodegraphAfterSlice.mockReset();
  // A green refresh by default: the real boundary never returns `undefined`,
  // so a case that is not about the refresh must not hand the command one.
  __autorefresh.refreshCodegraphAfterSlice.mockResolvedValue({ refreshed: true });
});

afterEach(() => {
  cleanupTmpWorkspace();
});

describe('Scenario: render — a non-zero exit always comes with ok: false', () => {
  it('when a failure exits 1, should not leave an ok:true envelope behind on either channel', async () => {
    // given: a failure path
    // when: it runs both ways
    // then: no envelope at all without the flag, and ok:false with it
    await seedJob(ws);
    const withoutFlag = await runJobExit(
      [
        'checkpoint',
        '--job-id',
        JOB_ID,
        '--slice-id',
        'no-such-slice',
        '--state',
        'failed',
        '--reason',
        'why'
      ],
      ws.path,
      false
    );
    const withFlag = await runJobExit(
      [
        'checkpoint',
        '--job-id',
        JOB_ID,
        '--slice-id',
        'no-such-slice',
        '--state',
        'failed',
        '--reason',
        'why'
      ],
      ws.path,
      true
    );
    expect(withoutFlag.exitCode).toBe(1);
    expect(withoutFlag.captured.stdout.join('\n').trim()).toBe('');
    expect(withFlag.exitCode).toBe(1);
    expect(asEnvelope(withFlag.captured).ok).toBe(false);
  });
});

describe('Scenario: integration — the exit code survives the real command wiring', () => {
  it('when a failure is followed by a success in the same process, should not carry the code over', async () => {
    // given: a seeded job
    // when: a failure runs, then a success
    // then: each invocation gets its own verdict — the failure set the code for
    //       its own process, and the success does not inherit it
    await seedJob(ws);
    const failure = await runJobExit(
      ['block', '--job-id', JOB_ID, '--slice-id', 'no-such-slice', '--reason', 'why'],
      ws.path,
      false
    );
    const success = await runJobExit(['status', '--job-id', JOB_ID], ws.path, false);
    expect(failure.exitCode).toBe(1);
    expect(success.exitCode).toBe(0);
  });

  it('when the advisory checkpoint exits 0, should have actually run the whole command', async () => {
    // given: a seeded job and a failing refresh
    // when: the advisory checkpoint runs
    // then: the 0 is not vacuous — the boundary really was reached, the slice
    //       really flipped, and the progress mirror really was written
    await seedJob(ws);
    __autorefresh.refreshCodegraphAfterSlice.mockResolvedValue({
      refreshed: false,
      reason: 'index-failed',
      note: 'refresh did not run'
    });
    const { captured, exitCode } = await runJobExit(
      [
        'checkpoint',
        '--job-id',
        JOB_ID,
        '--slice-id',
        'slice-001',
        '--state',
        'done',
        '--commit-sha',
        COMMIT_SHA
      ],
      ws.path,
      false
    );
    // A control that passed because the command bailed early would be
    // indistinguishable from a working one.
    expect(__autorefresh.refreshCodegraphAfterSlice).toHaveBeenCalledTimes(1);
    const state = JSON.parse(
      readFileSync(
        join(ws.path, '.peaks', '_runtime', SESSION_ID, 'job', JOB_ID, 'state.json'),
        'utf8'
      )
    ) as { slices: Array<{ sliceId: string; status: string }> };
    expect(state.slices.find((s) => s.sliceId === 'slice-001')?.status).toBe('done');
    expect(
      existsSync(join(ws.path, '.peaks', '_runtime', SESSION_ID, 'job', JOB_ID, 'progress.json'))
    ).toBe(true);
    expect(exitCode).toBe(0);
    expect(captured.stderrText()).toContain('warning: refresh did not run');
  });

  it('when a failure runs in-process, should restore the runner own exit accounting', async () => {
    // given: a seeded job and the runner's exit code before the invocation
    // when: a failing invocation runs in this very process
    // then: the CLI verdict was 1, and it did not leak into this process
    await seedJob(ws);
    const before = process.exitCode;
    const failure = await runJobExit(
      ['block', '--job-id', JOB_ID, '--slice-id', 'no-such-slice', '--reason', 'why'],
      ws.path,
      false
    );
    expect(failure.exitCode).toBe(1);
    // This is what stops one non-zero case from turning the whole suite's exit
    // code red.
    expect(process.exitCode).toBe(before);
  });
});
