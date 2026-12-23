// tests/unit/cli/commands/loop-eval-run-command.test.ts
//
// `peaks loop run <rid>`: every run-driver terminal code rendered through the
// CLI envelope, threshold/max-cycles option handling, persistence toggle,
// lock refusal, project-root fallback and the catch reporter.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Command } from 'commander';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  buildSpec,
  persistSpec,
  type SpecTerminationStrategy
} from '../../../../src/services/loop/spec-service.js';
import { RUN_LOCKS } from '../../../../src/services/loop/run-driver-support.js';
import { registerLoopRunCommand } from '../../../../src/cli/commands/loop-eval-run-command.js';

declareDimensions('tests/unit/cli/commands/loop-eval-run-command.test.ts', [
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
  data?: Record<string, unknown>;
  nextActions: string[];
};

const SID = 's-loop';
const RID = 'req-loop';
const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeProject(): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'peaks-loop-run-cmd-')));
  roots.push(root);
  return root;
}

function writeSpec(
  root: string,
  strategy: SpecTerminationStrategy,
  maxCycles?: number,
  evaluatorKinds: readonly string[] = ['mystery']
): void {
  persistSpec(
    root,
    SID,
    buildSpec(
      {
        rid: RID,
        evaluators: evaluatorKinds.map((kind) => ({ kind })),
        sla: [],
        termination: {
          strategy,
          ...(maxCycles !== undefined ? { maxCycles } : {})
        }
      },
      RID
    )
  );
}

function seedPreviousBetterCycle(root: string): void {
  const row = {
    evaluator: 'mystery',
    score: 1,
    gateAction: 'pass',
    degraded: false,
    observedAt: '2026-12-22T00:00:00.000Z'
  };
  const metricsDir = join(root, '.peaks', '_runtime', SID, 'metrics');
  mkdirSync(metricsDir, { recursive: true });
  writeFileSync(
    join(metricsDir, 'slices.jsonl'),
    `${JSON.stringify({
      kind: 'monotonic-cycle',
      rid: RID,
      cycle: 1,
      persistedAt: '2026-12-22T00:00:00.000Z',
      scores: [row]
    })}\n`,
    'utf8'
  );
  const cyclesDir = join(root, '.peaks', '_runtime', SID, 'loop', RID, 'cycles');
  mkdirSync(cyclesDir, { recursive: true });
  writeFileSync(
    join(cyclesDir, 'cycle-1.json'),
    JSON.stringify({ cycle: 1, scores: [row] }),
    'utf8'
  );
}

async function runLoop(
  args: readonly string[]
): Promise<{ captured: CapturedIo; envelope: Envelope | null; exitCode: number }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerLoopRunCommand(program, io);
  await program.parseAsync(['loop', 'run', RID, ...args], { from: 'user' });
  const stdout = captured.text();
  let envelope: Envelope | null = null;
  try {
    const parsed = JSON.parse(stdout) as Partial<Envelope>;
    if (parsed !== null && typeof parsed === 'object' && 'ok' in parsed) {
      envelope = parsed as Envelope;
    }
  } catch {
    envelope = null;
  }
  return {
    captured,
    envelope,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

async function withCwd<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const previous = process.cwd();
  process.chdir(dir);
  try {
    return await fn();
  } finally {
    process.chdir(previous);
  }
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  RUN_LOCKS.delete(`${SID}::${RID}`);
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('(behavior) successful loop runs', () => {
  it('when a max-cycles spec runs two cycles, should return RUN_OK and summary data', async () => {
    // given: a two-cycle spec with an unknown evaluator kind (degraded row)
    // when: loop run executes with --json
    // then: the run completes two persisted cycles and prints the ok envelope
    const root = makeProject();
    writeSpec(root, 'max-cycles', 2);
    const { envelope, exitCode } = await runLoop(['--session', SID, '--project', root, '--json']);
    expect(exitCode).toBe(0);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'loop.run',
      data: {
        rid: RID,
        sessionId: SID,
        projectRoot: root,
        code: 'RUN_OK',
        strategy: 'max-cycles',
        maxCycles: 2,
        finalReportCode: 'MONOTONIC_OK',
        summary: { reachedMaxCycles: true, regressionCount: 0, totalCycles: 2 }
      }
    });
    const data = envelope?.data as {
      cycles: Array<{ cycle: number; persistedAt: string | null; monotonicReport: unknown }>;
    };
    expect(data.cycles).toHaveLength(2);
    expect(data.cycles.every((c) => typeof c.persistedAt === 'string')).toBe(true);
    expect(envelope?.nextActions[0]).toBe('Loop completed 2 cycle(s) with 0 regression(s).');
  });

  it('when --no-persist and a manual override are supplied, should run one cycle without persisting', async () => {
    // given: a manual spec
    // when: loop run forces manual strategy, a valid threshold and --no-persist
    // then: one cycle runs with persistedAt null
    const root = makeProject();
    writeSpec(root, 'manual');
    const { envelope, exitCode } = await runLoop([
      '--session',
      SID,
      '--project',
      root,
      '--strategy',
      'manual',
      '--threshold',
      '0.01',
      '--no-persist',
      '--json'
    ]);
    expect(exitCode).toBe(0);
    const data = envelope?.data as {
      strategy: string;
      maxCycles: number;
      cycles: Array<{ persistedAt: string | null }>;
      summary: { totalCycles: number };
    };
    expect(envelope?.ok).toBe(true);
    expect(data.strategy).toBe('manual');
    expect(data.maxCycles).toBe(1);
    expect(data.summary.totalCycles).toBe(1);
    expect(data.cycles[0]?.persistedAt).toBeNull();
  });

  it('when --max-cycles is zero, should fall back to the default cycle cap', async () => {
    // given: a max-cycles spec
    // when: loop run passes --max-cycles 0
    // then: the default cap of five cycles is used
    const root = makeProject();
    writeSpec(root, 'max-cycles', 2);
    const { envelope, exitCode } = await runLoop([
      '--session',
      SID,
      '--project',
      root,
      '--max-cycles',
      '0',
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope?.data).toMatchObject({
      code: 'RUN_OK',
      maxCycles: 5,
      summary: { totalCycles: 5, reachedMaxCycles: true }
    });
  });

  it('when a manual run regresses against a persisted prior cycle, should return RUN_OK_REGRESSION with exit 0', async () => {
    // given: a persisted cycle-1 with a perfect score and a manual spec
    // when: loop run executes with --json
    // then: the regression is recorded, the envelope stays ok and exit code is 0
    const root = makeProject();
    writeSpec(root, 'manual');
    seedPreviousBetterCycle(root);
    const { envelope, exitCode } = await runLoop(['--session', SID, '--project', root, '--json']);
    expect(exitCode).toBe(0);
    expect(envelope).toMatchObject({
      ok: true,
      data: {
        code: 'RUN_OK_REGRESSION',
        finalReportCode: 'MONOTONIC_VIOLATION',
        summary: { regressionCount: 1, totalCycles: 1 }
      }
    });
    expect(envelope?.nextActions[0]).toContain('Run driver exited with RUN_OK_REGRESSION');
  });

  it('when --project is omitted, should resolve the project root from cwd', async () => {
    // given: a temporary workspace used as cwd with a manual spec
    // when: loop run omits --project
    // then: the envelope reports the cwd workspace as project root
    const root = makeProject();
    writeSpec(root, 'manual');
    const { envelope, exitCode } = await withCwd(root, () => runLoop(['--session', SID, '--json']));
    expect(exitCode).toBe(0);
    expect(envelope?.ok).toBe(true);
    expect(resolve(String(envelope?.data?.['projectRoot']))).toBe(resolve(root));
  });
});

describe('(a11y) loop run refusals', () => {
  it('when --threshold is outside [0,1] or not finite, should fail with INVALID_THRESHOLD', async () => {
    // given: a project root with no spec needed for threshold validation
    // when: loop run is called with each invalid threshold spelling
    // then: every spelling fails with INVALID_THRESHOLD and exit code 1
    const root = makeProject();
    for (const threshold of ['abc', '-0.1', '1.5']) {
      const { envelope, exitCode } = await runLoop([
        '--session',
        SID,
        '--project',
        root,
        '--threshold',
        threshold,
        '--json'
      ]);
      expect(exitCode).toBe(1);
      expect(envelope).toMatchObject({
        ok: false,
        code: 'INVALID_THRESHOLD',
        data: { rid: RID }
      });
      expect(envelope?.message).toContain(`got "${threshold}"`);
    }
  });

  it('when no spec exists, should fail with SPEC_NOT_FOUND and the bootstrap action', async () => {
    // given: a project with no spec.yaml for the rid
    // when: loop run executes with --json
    // then: the failure names SPEC_NOT_FOUND and the bootstrap command
    const root = makeProject();
    const { envelope, exitCode } = await runLoop(['--session', SID, '--project', root, '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'SPEC_NOT_FOUND',
      data: { rid: RID, finalReport: null, finalReportCode: null },
      nextActions: [`Create a spec with \`peaks loop spec bootstrap ${RID} --session ${SID}\`.`]
    });
    expect(envelope?.message).toContain('no spec.yaml at');
  });

  it('when the spec fails lint, should fail with SPEC_INVALID and the lint action', async () => {
    // given: a max-cycles spec with no maxCycles, which fails lint
    // when: loop run executes with --json
    // then: the failure reports SPEC_INVALID and points at spec lint
    const root = makeProject();
    writeSpec(root, 'max-cycles');
    const { envelope, exitCode } = await runLoop(['--session', SID, '--project', root, '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'SPEC_INVALID',
      nextActions: ['Re-run `peaks loop spec lint <path>` to see the schema errors.']
    });
    expect(envelope?.message).toContain('failed lint');
  });

  it('when --strategy is unknown, should fail with UNKNOWN_TERMINATION_STRATEGY', async () => {
    // given: a valid manual spec
    // when: loop run overrides the strategy with an unsupported value
    // then: the driver reports the unknown strategy and the edit action
    const root = makeProject();
    writeSpec(root, 'manual');
    const { envelope, exitCode } = await runLoop([
      '--session',
      SID,
      '--project',
      root,
      '--strategy',
      'bogus',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'UNKNOWN_TERMINATION_STRATEGY',
      data: { strategy: 'unknown', maxCycles: 0, cycles: [] }
    });
    expect(envelope?.nextActions[0]).toContain(
      'Edit the spec.yaml and set termination.strategy to one of:'
    );
  });

  it('when a max-cycles run regresses against a prior cycle, should fail with MONOTONICITY_VIOLATION', async () => {
    // given: a persisted better cycle and a max-cycles spec with one cycle
    // when: loop run executes with --json
    // then: the violation aborts the loop, exit code 1 and the inspect action appears
    const root = makeProject();
    writeSpec(root, 'max-cycles', 1);
    seedPreviousBetterCycle(root);
    const { envelope, exitCode } = await runLoop(['--session', SID, '--project', root, '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'MONOTONICITY_VIOLATION',
      data: { finalReportCode: 'MONOTONIC_VIOLATION' }
    });
    expect(envelope?.nextActions[0]).toContain(
      `Inspect the regression rows in the cycles output and the previous cycle row at .peaks/_runtime/${SID}/loop/${RID}/cycles/.`
    );
    expect(envelope?.nextActions[1]).toBe('Fix the regression in the next iteration and re-run.');
  });

  it('when the loop key is already locked, should fail with LOCKED and the wait action', async () => {
    // given: a valid manual spec and a pre-set in-process lock for sid::rid
    // when: loop run executes with --json
    // then: the driver refuses without running a cycle and names the wait action
    const root = makeProject();
    writeSpec(root, 'manual');
    RUN_LOCKS.set(`${SID}::${RID}`, true);
    const { envelope, exitCode } = await runLoop(['--session', SID, '--project', root, '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'LOCKED',
      data: { cycles: [] },
      nextActions: ['Wait for the in-flight loop run to complete, or pick a different rid.']
    });
  });
});

describe('(integration) loop run catch reporter', () => {
  it('when the session id is unsafe and --json is set, should report RUN_FAILED', async () => {
    // given: a session id that is not a single path segment
    // when: loop run executes with --json
    // then: the thrown guard error becomes a structured RUN_FAILED envelope
    const root = makeProject();
    const { envelope, exitCode } = await runLoop([
      '--session',
      '../escape',
      '--project',
      root,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'RUN_FAILED',
      data: { rid: RID },
      nextActions: ['Verify the rid and session binding.']
    });
    expect(envelope?.message).toContain('Invalid session id');
  });

  it('when the session id is unsafe and --json is absent, should print the failure to stderr', async () => {
    // given: an unsafe session id and no --json flag
    // when: loop run executes
    // then: the human printer writes RUN_FAILED to stderr and exits 1
    const root = makeProject();
    const { captured, exitCode } = await runLoop(['--session', '../escape', '--project', root]);
    expect(exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('RUN_FAILED:');
  });
});
