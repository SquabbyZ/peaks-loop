// tests/unit/cli/commands/loop-eval-eval-capture-command.test.ts
//
// `peaks loop eval --capture-score` CLI integration: cycle-N.json persistence,
// score mapping, session guard, path-safety refusals and write-failure fallback.
//
// Dimensions covered: integration (behavior/render/a11y are covered by
// loop-eval-eval-command.test.ts).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  envelope: null as null | Record<string, unknown>,
  calls: [] as Array<{ kind: string; options: Record<string, unknown> }>,
  throwMessage: null as string | null,
  projectRootOverride: undefined as string | null | undefined
}));

vi.mock('../../../../src/services/loop/evaluator-dispatcher.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/loop/evaluator-dispatcher.js')>();
  return {
    ...actual,
    dispatchEvaluator: (
      kind: Parameters<typeof actual.dispatchEvaluator>[0],
      options: Parameters<typeof actual.dispatchEvaluator>[1]
    ) => {
      control.calls.push({ kind, options: { ...options } });
      if (control.throwMessage !== null) throw new Error(control.throwMessage);
      if (control.envelope !== null) {
        return control.envelope as unknown as ReturnType<typeof actual.dispatchEvaluator>;
      }
      return {
        kind,
        passed: true,
        gateAction: 'pass',
        violations: [],
        summary: 'ok',
        wallSeconds: 0.1,
        degraded: false
      } as ReturnType<typeof actual.dispatchEvaluator>;
    }
  };
});

vi.mock('../../../../src/services/config/config-safety.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/config/config-safety.js')>();
  return {
    ...actual,
    findProjectRoot: (startPath: string): string | null => {
      if (control.projectRootOverride !== undefined) return control.projectRootOverride;
      return actual.findProjectRoot(startPath);
    }
  };
});

import { registerLoopEvalCommand } from '../../../../src/cli/commands/loop-eval-eval-command.js';

declareDimensions(
  'tests/unit/cli/commands/loop-eval-eval-capture-command.test.ts',
  ['integration'],
  [
    {
      dim: 'behavior',
      reason: 'evaluator selection and option forwarding live in loop-eval-eval-command.test.ts'
    },
    {
      dim: 'render',
      reason: 'human-readable output is covered by loop-eval-eval-command.test.ts'
    },
    {
      dim: 'a11y',
      reason: 'human-facing failures are covered by loop-eval-eval-command.test.ts'
    }
  ]
);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: {
    rid?: string;
    evaluator?: string;
    verdict?: string;
    passed?: boolean;
    violations?: unknown[];
    summary?: string;
    wallSeconds?: number;
    degraded?: boolean;
    score?: number;
    capture?: { score: number; persistedAt: string | null };
    provided?: string;
  };
  warnings: string[];
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-loop-eval-'));
  roots.push(root);
  return root;
}

function setEnvelope(overrides: Record<string, unknown> = {}): void {
  control.envelope = {
    kind: 'karpathy',
    passed: true,
    gateAction: 'pass',
    violations: [],
    summary: 'evaluator summary',
    wallSeconds: 0.5,
    degraded: false,
    ...overrides
  };
}

async function runEval(args: readonly string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerLoopEvalCommand(program, io);
  const previousExitCode = process.exitCode;
  process.exitCode = 0;
  await program.parseAsync(['loop', 'eval', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  process.exitCode = previousExitCode;
  return { stdout: captured.text(), stderr: captured.stderrText(), exitCode };
}

function parseEnvelope(stdout: string): Envelope {
  return JSON.parse(stdout) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  control.envelope = null;
  control.calls = [];
  control.throwMessage = null;
  control.projectRootOverride = undefined;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(integration) --capture-score persistence', () => {
  it('when --capture-score is used on a passing verdict, should write cycle-1.json with score 1', async () => {
    // given: a passing evaluator envelope and a legal session id
    // when: loop eval runs with --capture-score --json
    // then: cycle-1.json holds the score row and data exposes score and capture
    const root = makeRoot();
    setEnvelope({ kind: 'karpathy', gateAction: 'pass' });
    const result = await runEval([
      'req-cap',
      '--evaluator',
      'karpathy',
      '--session',
      's-cap',
      '--project',
      root,
      '--capture-score',
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.data.score).toBe(1);
    expect(envelope.data.capture?.score).toBe(1);
    const persistedAt = envelope.data.capture?.persistedAt ?? '';
    expect(persistedAt.endsWith('cycle-1.json')).toBe(true);
    const written = JSON.parse(readFileSync(persistedAt, 'utf8')) as {
      cycle: number;
      rid: string;
      sid: string;
      scores: Array<{
        evaluator: string;
        score: number;
        gateAction: string;
        degraded: boolean;
      }>;
    };
    expect(written).toMatchObject({ cycle: 1, rid: 'req-cap', sid: 's-cap' });
    expect(written.scores[0]).toMatchObject({
      evaluator: 'karpathy',
      score: 1,
      gateAction: 'pass',
      degraded: false
    });
  });

  it('when capture runs for warn, block and degraded verdicts, should map scores and increment cycle numbers', async () => {
    // given: the same rid captured repeatedly with different verdict shapes
    // when: warn, block and degraded runs each call --capture-score
    // then: scores are 0.5, 0 and 0.25 and cycle files advance to cycle-4.json
    const root = makeRoot();
    const baseArgs = [
      'req-seq',
      '--evaluator',
      'karpathy',
      '--session',
      's-seq',
      '--project',
      root,
      '--capture-score',
      '--json'
    ];
    const cases: Array<{
      gates: Record<string, unknown>;
      score: number;
      cycle: number;
      code: number;
    }> = [
      { gates: { gateAction: 'warn', passed: false }, score: 0.5, cycle: 2, code: 0 },
      { gates: { gateAction: 'block', passed: false }, score: 0, cycle: 3, code: 1 },
      {
        gates: { gateAction: 'pass', passed: false, degraded: true },
        score: 0.25,
        cycle: 4,
        code: 0
      }
    ];
    setEnvelope({ gateAction: 'pass' });
    const first = await runEval(baseArgs);
    expect(first.exitCode).toBe(0);
    for (const testCase of cases) {
      setEnvelope(testCase.gates);
      const result = await runEval(baseArgs);
      expect(result.exitCode).toBe(testCase.code);
      const envelope = parseEnvelope(result.stdout);
      expect(envelope.data.score).toBe(testCase.score);
      expect(envelope.data.capture?.persistedAt).toContain(`cycle-${testCase.cycle}.json`);
    }
  });

  it('when --capture-score has no session, should fail with CAPTURE_SCORE_NEEDS_SESSION', async () => {
    // given: --capture-score without --session
    // when: loop eval runs with --json
    // then: CAPTURE_SCORE_NEEDS_SESSION is emitted with the session hint
    const root = makeRoot();
    const result = await runEval([
      'req-nosid',
      '--evaluator',
      'karpathy',
      '--project',
      root,
      '--capture-score',
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result.stdout)).toMatchObject({
      ok: false,
      code: 'CAPTURE_SCORE_NEEDS_SESSION',
      data: { rid: 'req-nosid' },
      nextActions: ['Pass --session <sid> alongside --capture-score.']
    });
  });

  it('when --capture-score gets an empty session string, should also require a session', async () => {
    // given: --capture-score with an empty --session value
    // when: loop eval runs with --json
    // then: CAPTURE_SCORE_NEEDS_SESSION is emitted
    const root = makeRoot();
    const result = await runEval([
      'req-emptysid',
      '--evaluator',
      'karpathy',
      '--session',
      '',
      '--project',
      root,
      '--capture-score',
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result.stdout).code).toBe('CAPTURE_SCORE_NEEDS_SESSION');
  });

  it('when --capture-score gets a traversal session id, should refuse with INVALID_SESSION_ID', async () => {
    // given: a traversal-shaped session id and a legal rid
    // when: loop eval runs with --capture-score --json
    // then: INVALID_SESSION_ID is returned and no traversal directory is created
    const root = makeRoot();
    const badSid = '../evil-session-zzz';
    const result = await runEval([
      'req-sidsafe',
      '--evaluator',
      'karpathy',
      '--session',
      badSid,
      '--project',
      root,
      '--capture-score',
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result.stdout)).toMatchObject({
      ok: false,
      code: 'INVALID_SESSION_ID',
      data: { provided: badSid }
    });
    expect(existsSync(join(root, '..', 'evil-session-zzz'))).toBe(false);
  });

  it('when --capture-score gets a traversal request id, should refuse with INVALID_REQUEST_ID', async () => {
    // given: a legal session id and a traversal-shaped rid
    // when: loop eval runs with --capture-score --json
    // then: INVALID_REQUEST_ID is returned
    const root = makeRoot();
    const badRid = '../evil-rid-zzz';
    const result = await runEval([
      badRid,
      '--evaluator',
      'karpathy',
      '--session',
      's-legal',
      '--project',
      root,
      '--capture-score',
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result.stdout)).toMatchObject({
      ok: false,
      code: 'INVALID_REQUEST_ID',
      data: { provided: badRid }
    });
  });

  it('when the capture directory cannot be created, should still succeed with persistedAt null', async () => {
    // given: a file occupying the session loop path so mkdirSync fails
    // when: loop eval runs with --capture-score --json
    // then: the verdict succeeds, score is reported and persistedAt is null
    const root = makeRoot();
    const sessionDir = join(root, '.peaks', '_runtime', 's-fail');
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(join(sessionDir, 'loop'), 'not a directory', 'utf8');
    const result = await runEval([
      'req-failwrite',
      '--evaluator',
      'karpathy',
      '--session',
      's-fail',
      '--project',
      root,
      '--capture-score',
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.score).toBe(1);
    expect(envelope.data.capture).toEqual({ score: 1, persistedAt: null });
  });
});
