// tests/unit/cli/commands/baseline-guard-command.test.ts
//
// `peaks baseline run-guard` through its registered Commander command: the
// journey selector, both UNKNOWN_JOURNEY refusals, the all-pass, failed and
// skipped exit-code envelopes and the project-root default. Guard execution is
// injected so no contract probes the real repository.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/baseline-guard-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Summary = {
  pass: number;
  fail: number;
  skipped: number;
  total: number;
  results: unknown[];
};

const control = vi.hoisted(() => ({
  contractsSeen: [] as string[],
  contextSeen: null as { projectRoot: string; sessionId: string } | null,
  hiddenContract: false,
  summary: { pass: 0, fail: 0, skipped: 0, total: 0, results: [] } as Summary
}));

vi.mock('../../../../src/services/capability-guard-runner/registry.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/capability-guard-runner/registry.js')
    >();
  return {
    ...actual,
    getGuardContract: (journeyId: Parameters<typeof actual.getGuardContract>[0]) =>
      control.hiddenContract ? undefined : actual.getGuardContract(journeyId)
  };
});

vi.mock('../../../../src/services/capability-guard-runner/runner.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/capability-guard-runner/runner.js')
    >();
  return {
    ...actual,
    runAllGuards: async (
      contracts: ReadonlyArray<{ journeyId: string }>,
      ctx: { projectRoot: string; sessionId: string }
    ) => {
      control.contractsSeen = contracts.map((contract) => contract.journeyId);
      control.contextSeen = { projectRoot: ctx.projectRoot, sessionId: ctx.sessionId };
      return control.summary as Awaited<ReturnType<typeof actual.runAllGuards>>;
    }
  };
});

import { registerBaselineRunGuardCommand } from '../../../../src/cli/commands/baseline-guard-command.js';
import { P0_JOURNEY_IDS } from '../../../../src/services/capability-baseline/types.js';

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings?: string[];
  nextActions?: string[];
};

type RunResult = {
  captured: CapturedIo;
  exitCode: number;
  envelope: Envelope;
};

let savedExitCode: string | number | null | undefined;

async function runGuardCommand(
  args: readonly string[],
  omitProjectDefault = false
): Promise<RunResult> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const baseline = new Command('baseline');
  baseline.exitOverride();
  registerBaselineRunGuardCommand(baseline, io);
  if (omitProjectDefault) {
    const command = baseline.commands.find((entry) => entry.name() === 'run-guard');
    command?.setOptionValueWithSource('project', undefined, 'cli');
  }
  await baseline.parseAsync(['run-guard', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  const envelope = JSON.parse(captured.text()) as Envelope;
  return { captured, exitCode, envelope };
}

function setSummary(overrides: Partial<Summary>): void {
  control.summary = { pass: 0, fail: 0, skipped: 0, total: 0, results: [], ...overrides };
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.contractsSeen = [];
  control.contextSeen = null;
  control.hiddenContract = false;
  setSummary({});
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

describe('(behavior) run-guard journey selection', () => {
  it('when run-guard is registered, should expose journey, project and json options', () => {
    // given: a fresh baseline parent command
    // when: registerBaselineRunGuardCommand attaches run-guard
    // then: the command and its three option flags are present
    const { io } = makeCapturedIo();
    const baseline = new Command('baseline');
    registerBaselineRunGuardCommand(baseline, io);
    const run = baseline.commands.find((command) => command.name() === 'run-guard');
    expect(run?.options.map((option) => option.long)).toEqual(['--journey', '--project', '--json']);
    expect(run?.description()).toContain('Runs all 15 journeys');
  });

  it('when --journey is absent, should run every registered contract and succeed', async () => {
    // given: a summary where all fifteen contracts pass
    // when: run-guard runs without a journey selector
    // then: all fifteen contracts are submitted and the ok envelope exits 0
    setSummary({ pass: 15, fail: 0, skipped: 0, total: 15 });
    const run = await runGuardCommand(['--project', '/tmp/project', '--json']);
    expect(run.exitCode).toBe(0);
    expect(control.contractsSeen).toEqual([...P0_JOURNEY_IDS]);
    expect(control.contextSeen).toEqual({ projectRoot: '/tmp/project', sessionId: 'cli' });
    expect(run.envelope).toMatchObject({
      ok: true,
      command: 'baseline.run-guard',
      data: { pass: 15, fail: 0, skipped: 0, total: 15 },
      warnings: [],
      nextActions: []
    });
  });

  it('when --journey names a valid journey, should run only that contract', async () => {
    // given: a passing summary for a single journey
    // when: run-guard runs with --journey J07
    // then: only J07 is submitted and the ok envelope exits 0
    setSummary({ pass: 1, fail: 0, skipped: 0, total: 1 });
    const run = await runGuardCommand(['--journey', 'J07', '--project', '/tmp/project']);
    expect(run.exitCode).toBe(0);
    expect(control.contractsSeen).toEqual(['J07']);
    expect(run.envelope).toMatchObject({
      ok: true,
      command: 'baseline.run-guard',
      data: { pass: 1, total: 1 }
    });
  });

  it('when --journey is unknown, should refuse UNKNOWN_JOURNEY without running guards', async () => {
    // given: a journey id outside the P0 registry
    // when: run-guard runs with --journey J99
    // then: UNKNOWN_JOURNEY is emitted with the allowed ids and exit is 1
    const run = await runGuardCommand(['--journey', 'J99', '--project', '/tmp/project']);
    expect(run.exitCode).toBe(1);
    expect(control.contractsSeen).toEqual([]);
    expect(run.envelope).toMatchObject({
      ok: false,
      code: 'UNKNOWN_JOURNEY',
      message: `unknown journey "J99"; expected one of ${P0_JOURNEY_IDS.join(', ')}`
    });
  });

  it('when a valid id has no registered contract, should refuse UNKNOWN_JOURNEY', async () => {
    // given: the registry reports no contract for a known journey id
    // when: run-guard runs with --journey J01
    // then: the refusal names the missing contract and no guard runs
    control.hiddenContract = true;
    const run = await runGuardCommand(['--journey', 'J01', '--project', '/tmp/project']);
    expect(run.exitCode).toBe(1);
    expect(control.contractsSeen).toEqual([]);
    expect(run.envelope).toMatchObject({
      ok: false,
      code: 'UNKNOWN_JOURNEY',
      message: 'no guard contract is registered for J01'
    });
  });
});

describe('(render) and (a11y) run-guard failure envelopes and defaults', () => {
  it('when a guard contract fails, should emit GUARD_FAILED and exit 1', async () => {
    // given: a summary with two failed contracts out of fifteen
    // when: run-guard runs
    // then: GUARD_FAILED carries the counts and the process exit code is 1
    setSummary({ pass: 13, fail: 2, skipped: 0, total: 15 });
    const run = await runGuardCommand(['--project', '/tmp/project']);
    expect(run.exitCode).toBe(1);
    expect(run.captured.stderr).toEqual([]);
    expect(run.envelope).toMatchObject({
      ok: false,
      code: 'GUARD_FAILED',
      message: '2 failed, 0 skipped of 15 guard contracts',
      data: { pass: 13, fail: 2, skipped: 0, total: 15 }
    });
  });

  it('when contracts are skipped, should emit GUARD_SKIPPED and exit 2', async () => {
    // given: a summary with skipped contracts and no failures
    // when: run-guard runs
    // then: GUARD_SKIPPED is emitted and the exit code stays 2
    setSummary({ pass: 12, fail: 0, skipped: 3, total: 15 });
    const run = await runGuardCommand(['--project', '/tmp/project']);
    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      code: 'GUARD_SKIPPED',
      message: '0 failed, 3 skipped of 15 guard contracts'
    });
  });

  it('when --project is left at its default, should pass the dot root to guards', async () => {
    // given: a passing summary and no explicit project option value
    // when: run-guard runs with the project option default cleared
    // then: the guard context receives the dot project root
    setSummary({ pass: 15, fail: 0, skipped: 0, total: 15 });
    const run = await runGuardCommand(['--json'], true);
    expect(run.exitCode).toBe(0);
    expect(control.contextSeen).toEqual({ projectRoot: '.', sessionId: 'cli' });
  });
});
