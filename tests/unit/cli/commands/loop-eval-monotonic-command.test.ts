// tests/unit/cli/commands/loop-eval-monotonic-command.test.ts
//
// `peaks loop check-monotonic <rid>` through its registered Commander command:
// option forwarding, threshold validation, pass/skip/violation envelopes, next
// actions for each verdict, --no-persist, project-root fallback, the catch
// reporter and human output.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

const control = vi.hoisted(() => ({
  result: null as null | Record<string, unknown>,
  throwError: null as unknown,
  calls: [] as Array<Record<string, unknown>>
}));

vi.mock('../../../../src/services/loop/monotonic-runner.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/loop/monotonic-runner.js')>();
  return {
    ...actual,
    runMonotonicCheck: (
      options: Parameters<typeof actual.runMonotonicCheck>[0]
    ): ReturnType<typeof actual.runMonotonicCheck> => {
      control.calls.push({ ...options });
      if (control.throwError !== null) throw control.throwError;
      return control.result as unknown as ReturnType<typeof actual.runMonotonicCheck>;
    }
  };
});

import { DEFAULT_MONOTONIC_THRESHOLD } from '../../../../src/services/loop/monotonic-guard.js';
import { registerLoopCheckMonotonicCommand } from '../../../../src/cli/commands/loop-eval-monotonic-command.js';

declareDimensions('tests/unit/cli/commands/loop-eval-monotonic-command.test.ts', [
  'behavior',
  'render',
  'integration',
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

type ResultOverrides = {
  status?: string;
  violation?: boolean;
  persistedAt?: string | null;
  threshold?: number;
  currentCycle?: number;
  previousCycle?: number | null;
  code?: string;
  reason?: string;
  regressions?: unknown[];
  rows?: unknown[];
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeResult(overrides: ResultOverrides = {}): Record<string, unknown> {
  const violation = overrides.violation ?? false;
  const previousCycle = overrides.previousCycle === undefined ? 1 : overrides.previousCycle;
  const currentCycle = overrides.currentCycle ?? 2;
  const status = overrides.status ?? (violation ? 'block' : 'pass');
  const persistedAt =
    overrides.persistedAt === undefined ? 'jsonl:s-1#cycle=2' : overrides.persistedAt;
  const threshold = overrides.threshold ?? DEFAULT_MONOTONIC_THRESHOLD;
  const code = overrides.code ?? (violation ? 'MONOTONIC_VIOLATION' : 'MONOTONIC_OK');
  const reason =
    overrides.reason ??
    (violation ? 'MONOTONICITY_VIOLATION: 1 evaluator regressed' : 'all evaluators held');
  const rows = overrides.rows ?? [
    {
      evaluator: 'karpathy',
      score: 1,
      gateAction: 'pass',
      degraded: false,
      observedAt: '2026-01-01T00:00:00.000Z'
    }
  ];
  return {
    projectRoot: '/unused-result-root',
    sid: 'unused-result-sid',
    rid: 'unused-result-rid',
    currentCycle,
    previousCycle,
    persistedAt,
    rows,
    report: {
      status,
      ok: !violation,
      reason,
      threshold,
      previousCycle,
      currentCycle,
      regressions: overrides.regressions ?? [],
      monotonicityViolation: violation,
      code
    }
  };
}

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-monotonic-cmd-'));
  roots.push(root);
  return root;
}

async function runMonotonic(
  args: readonly string[],
  parseJson = true
): Promise<{
  captured: CapturedIo;
  exitCode: number;
  envelope: Envelope;
}> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerLoopCheckMonotonicCommand(program, io);
  await program.parseAsync(['loop', 'check-monotonic', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  const envelope = parseJson ? (JSON.parse(captured.text()) as Envelope) : ({} as Envelope);
  return { captured, exitCode, envelope };
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.result = makeResult();
  control.throwError = null;
  control.calls = [];
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.result = null;
  control.throwError = null;
  control.calls = [];
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(behavior) check-monotonic option forwarding and verdicts', () => {
  it('when the run passes with defaults, should forward options and emit the pass envelope', async () => {
    // given: a temp project and a mocked passing monotonic result
    // when: check-monotonic runs with a session, rid and --json
    // then: default threshold and persist reach the runner and the envelope lists every field
    const root = makeProject();

    const run = await runMonotonic(['req-1', '--session', 's-1', '--project', root, '--json']);

    expect(run.exitCode).toBe(0);
    expect(control.calls).toEqual([
      {
        projectRoot: root,
        sid: 's-1',
        rid: 'req-1',
        threshold: DEFAULT_MONOTONIC_THRESHOLD,
        persist: true
      }
    ]);
    expect(run.envelope).toMatchObject({
      ok: true,
      command: 'loop.check-monotonic',
      data: {
        rid: 'req-1',
        sessionId: 's-1',
        projectRoot: root,
        currentCycle: 2,
        previousCycle: 1,
        persistedAt: 'jsonl:s-1#cycle=2',
        threshold: DEFAULT_MONOTONIC_THRESHOLD,
        status: 'pass',
        code: 'MONOTONIC_OK',
        monotonicityViolation: false,
        regressions: [],
        reason: 'all evaluators held'
      },
      nextActions: [
        'All evaluators held or improved.',
        'Verifier verdict-aggregate can consume this envelope via `peaks verdict aggregate --from-rid req-1`.'
      ]
    });
    expect((run.envelope.data.rows as unknown[]).length).toBe(1);
  });

  it('when the runner returns skip, should emit the no-op next actions', async () => {
    // given: a skip verdict with no previous cycle
    // when: check-monotonic runs with --json
    // then: the skip guidance is reported and the exit code stays 0
    const root = makeProject();
    control.result = makeResult({
      status: 'skip',
      previousCycle: null,
      currentCycle: 1,
      code: 'MONOTONIC_NO_PREVIOUS',
      reason: 'no previous cycle recorded'
    });

    const run = await runMonotonic(['req-skip', '--session', 's-1', '--project', root, '--json']);

    expect(run.exitCode).toBe(0);
    expect(run.envelope.data).toMatchObject({
      status: 'skip',
      previousCycle: null,
      code: 'MONOTONIC_NO_PREVIOUS'
    });
    expect(run.envelope.nextActions).toEqual([
      'Cycle is the first run or incomparable; monotonicity guard is a no-op.',
      'A future cycle will surface a violation if any evaluator regresses.'
    ]);
  });

  it('when a violation is reported, should exit 1 and branch on persistedAt presence', async () => {
    // given: two violation results, one with persistedAt and one from --no-persist
    // when: check-monotonic runs for each
    // then: exit is 1, the inspect action names the persisted path or fallback, and persist forwards false
    const root = makeProject();
    const cases: Array<{ persistedAt: string | null; extraArgs: string[]; inspect: string }> = [
      {
        persistedAt: 'jsonl:s-1#cycle=3',
        extraArgs: [],
        inspect: 'Inspect jsonl:s-1#cycle=3.'
      },
      {
        persistedAt: null,
        extraArgs: ['--no-persist'],
        inspect: 'Inspect the persisted cycle row at .peaks/_runtime/<sid>/loop/<rid>/cycle-N.json.'
      }
    ];

    for (const entry of cases) {
      control.calls = [];
      control.result = makeResult({
        violation: true,
        persistedAt: entry.persistedAt,
        currentCycle: 3
      });
      const run = await runMonotonic([
        'req-violation',
        '--session',
        's-1',
        '--project',
        root,
        ...entry.extraArgs,
        '--json'
      ]);
      expect(run.exitCode).toBe(1);
      expect(control.calls[0]?.persist).toBe(entry.persistedAt === null ? false : true);
      expect(run.envelope.data).toMatchObject({
        status: 'block',
        code: 'MONOTONIC_VIOLATION',
        monotonicityViolation: true
      });
      expect(run.envelope.nextActions).toEqual([
        'Investigate which evaluator regressed most and the previous cycle threshold.',
        entry.inspect
      ]);
    }
  });

  it('when a custom threshold is valid, should forward its numeric value', async () => {
    // given: a valid 0.5 threshold and a result reporting that threshold
    // when: check-monotonic runs with --threshold 0.5
    // then: the runner receives 0.5 and the envelope reports it
    const root = makeProject();
    control.result = makeResult({ threshold: 0.5 });

    const run = await runMonotonic([
      'req-t',
      '--session',
      's-1',
      '--project',
      root,
      '--threshold',
      '0.5',
      '--json'
    ]);

    expect(run.exitCode).toBe(0);
    expect(control.calls[0]?.threshold).toBe(0.5);
    expect(run.envelope.data.threshold).toBe(0.5);
  });
});

describe('(behavior) threshold validation refusals', () => {
  it('when --threshold is non-finite, negative or above 1, should refuse INVALID_THRESHOLD', async () => {
    // given: threshold values abc, -0.1 and 1.5
    // when: check-monotonic runs for each value
    // then: INVALID_THRESHOLD exits 1 with the echoed value and the runner is never called
    const root = makeProject();

    for (const raw of ['abc', '-0.1', '1.5']) {
      const run = await runMonotonic([
        'req-bad',
        '--session',
        's-1',
        '--project',
        root,
        '--threshold',
        raw,
        '--json'
      ]);
      expect(run.exitCode, raw).toBe(1);
      expect(run.envelope).toMatchObject({
        ok: false,
        command: 'loop.check-monotonic',
        code: 'INVALID_THRESHOLD',
        message: `threshold must be a finite number in [0,1] (got "${raw}")`,
        data: { rid: 'req-bad' },
        nextActions: ['Pass --threshold 0.05 (default) or any number in [0,1].']
      });
    }
    expect(control.calls).toEqual([]);
  });
});

describe('(integration) project-root resolution without --project', () => {
  it('when --project is omitted in a bare workspace, should fall back to cwd', async () => {
    // given: an empty temp workspace used as cwd
    // when: check-monotonic runs without --project
    // then: the runner and envelope both receive the cwd as projectRoot
    const ws: TmpWorkspace = useTmpWorkspace('peaks-monotonic-cwd-');
    try {
      const run = await runMonotonic(['req-cwd', '--session', 's-cwd', '--json']);

      expect(run.exitCode).toBe(0);
      expect(control.calls[0]?.projectRoot).toBe(ws.path);
      expect(run.envelope.data.projectRoot).toBe(ws.path);
    } finally {
      cleanupTmpWorkspace();
    }
  });
});

describe('(render) and (a11y) human output, failures and registration', () => {
  it('when check-monotonic succeeds without --json, should print data and next lines', async () => {
    // given: a passing result
    // when: check-monotonic runs with human output
    // then: stdout carries the data JSON and the next: guidance while stderr stays empty
    const root = makeProject();

    const run = await runMonotonic(['req-human', '--session', 's-1', '--project', root], false);

    expect(run.exitCode).toBe(0);
    expect(run.captured.stderr).toEqual([]);
    expect(run.captured.text()).toContain('"rid": "req-human"');
    expect(run.captured.text()).toContain('next: All evaluators held or improved.');
  });

  it('when the runner throws, should emit LOOP_CHECK_MONOTONIC_FAILED in both output modes', async () => {
    // given: the runner throwing an Error
    // when: check-monotonic runs with --json and then without it
    // then: JSON carries the failure envelope and human mode prints the code on stderr, both exit 1
    const root = makeProject();
    control.throwError = new Error('runner exploded');

    const jsonRun = await runMonotonic([
      'req-fail',
      '--session',
      's-1',
      '--project',
      root,
      '--json'
    ]);
    expect(jsonRun.exitCode).toBe(1);
    expect(jsonRun.envelope).toMatchObject({
      ok: false,
      command: 'loop.check-monotonic',
      code: 'LOOP_CHECK_MONOTONIC_FAILED',
      message: 'runner exploded',
      data: { rid: 'req-fail' },
      nextActions: ['Verify the rid and session binding.']
    });

    const humanRun = await runMonotonic(['req-fail', '--session', 's-1', '--project', root], false);
    expect(humanRun.exitCode).toBe(1);
    expect(humanRun.captured.stdout).toEqual([]);
    expect(humanRun.captured.stderrText()).toContain(
      'LOOP_CHECK_MONOTONIC_FAILED: runner exploded'
    );
    expect(humanRun.captured.stderrText()).toContain('- Verify the rid and session binding.');
  });

  it('when the program already has a loop parent, should attach check-monotonic to it', () => {
    // given: a program that already has a loop command
    // when: registerLoopCheckMonotonicCommand attaches its verb
    // then: only one loop parent exists, preserving its description, with check-monotonic and options
    const { io } = makeCapturedIo();
    const program = new Command();
    program.command('loop').description('existing loop parent');
    registerLoopCheckMonotonicCommand(program, io);

    const loops = program.commands.filter((command) => command.name() === 'loop');
    expect(loops).toHaveLength(1);
    expect(loops[0]?.description()).toBe('existing loop parent');
    const commandNames = loops[0]?.commands.map((command) => command.name()) ?? [];
    expect(commandNames).toEqual(['check-monotonic']);
    const command = loops[0]?.commands[0];
    expect(command?.usage()).toContain('<rid>');
    expect(command?.options.map((option) => option.long)).toEqual([
      '--session',
      '--project',
      '--threshold',
      '--no-persist',
      '--json'
    ]);
  });
});
