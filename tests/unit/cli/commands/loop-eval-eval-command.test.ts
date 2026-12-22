// tests/unit/cli/commands/loop-eval-eval-command.test.ts
//
// `peaks loop eval <rid> --evaluator <name>` CLI: evaluator allow-list, option
// forwarding, verdict envelope mapping, degraded guidance, failure envelopes
// and human output. --capture-score persistence lives in
// loop-eval-eval-capture-command.test.ts.
//
// Dimensions covered: behavior, render, a11y (integration omitted: covered by
// loop-eval-eval-capture-command.test.ts).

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
  'tests/unit/cli/commands/loop-eval-eval-command.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: '--capture-score persistence lives in loop-eval-eval-capture-command.test.ts'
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

describe('(behavior) evaluator selection and option forwarding', () => {
  it('when the evaluator is unknown, should fail with UNKNOWN_EVALUATOR without dispatching', async () => {
    // given: a temp project and an unknown evaluator name
    // when: loop eval runs with --json
    // then: UNKNOWN_EVALUATOR lists the allowed set and dispatch is never called
    const root = makeRoot();
    const result = await runEval(['req-1', '--evaluator', 'bogus', '--project', root, '--json']);
    expect(result.exitCode).toBe(1);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'loop.eval',
      code: 'UNKNOWN_EVALUATOR',
      data: { rid: 'req-1' }
    });
    expect(envelope.message).toContain('evaluator "bogus" is not a native evaluator');
    expect(control.calls).toEqual([]);
  });

  it('when optional flags are supplied, should forward session, scope and threshold to the dispatcher', async () => {
    // given: a full set of loop eval flags
    // when: loop eval runs with --json
    // then: the dispatcher receives every option and the verdict data is printed
    const root = makeRoot();
    setEnvelope({ kind: 'code-review', summary: 'all good' });
    const result = await runEval([
      'req-2',
      '--evaluator',
      'code-review',
      '--session',
      's-1',
      '--project',
      root,
      '--scope',
      'src/',
      '--threshold',
      '0.8',
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    expect(control.calls).toEqual([
      {
        kind: 'code-review',
        options: {
          projectRoot: root,
          rid: 'req-2',
          sessionId: 's-1',
          scope: 'src/',
          threshold: '0.8'
        }
      }
    ]);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'loop.eval',
      data: {
        rid: 'req-2',
        evaluator: 'code-review',
        verdict: 'pass',
        passed: true,
        violations: [],
        summary: 'all good',
        wallSeconds: 0.5,
        degraded: false
      }
    });
    expect('score' in envelope.data).toBe(false);
    expect(envelope.nextActions).toEqual([
      'Verifier verdict-aggregate can consume this envelope via `peaks verdict aggregate --from-rid req-2`.'
    ]);
  });

  it('when optional flags are omitted, should dispatch with only projectRoot and rid', async () => {
    // given: only the required evaluator plus --project
    // when: loop eval runs with --json
    // then: no sessionId, scope or threshold keys reach the dispatcher
    const root = makeRoot();
    const result = await runEval(['req-3', '--evaluator', 'karpathy', '--project', root, '--json']);
    expect(result.exitCode).toBe(0);
    expect(control.calls[0]?.options).toEqual({ projectRoot: root, rid: 'req-3' });
    expect(parseEnvelope(result.stdout).data.capture).toBeUndefined();
  });

  it('when the evaluator verdict is warn or block, should map exit codes accordingly', async () => {
    // given: dispatcher returning warn and then block
    // when: loop eval runs a capture-less evaluation for each
    // then: warn exits 0 and block exits 1 with verdict passthrough
    const root = makeRoot();
    setEnvelope({ kind: 'karpathy', gateAction: 'warn', passed: false });
    const warnResult = await runEval([
      'req-4',
      '--evaluator',
      'karpathy',
      '--project',
      root,
      '--json'
    ]);
    expect(warnResult.exitCode).toBe(0);
    expect(parseEnvelope(warnResult.stdout).data).toMatchObject({
      verdict: 'warn',
      passed: false
    });
    setEnvelope({ kind: 'karpathy', gateAction: 'block', passed: false });
    const blockResult = await runEval([
      'req-4',
      '--evaluator',
      'karpathy',
      '--project',
      root,
      '--json'
    ]);
    expect(blockResult.exitCode).toBe(1);
    expect(parseEnvelope(blockResult.stdout).data).toMatchObject({
      verdict: 'block',
      passed: false
    });
  });

  it('when the envelope is degraded, should emit the degraded guidance actions', async () => {
    // given: a degraded dispatcher envelope
    // when: loop eval runs with --json
    // then: nextActions explain the degraded mode and how to re-verify
    const root = makeRoot();
    setEnvelope({ degraded: true, passed: false, gateAction: 'warn' });
    const result = await runEval(['req-5', '--evaluator', 'karpathy', '--project', root, '--json']);
    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.data.degraded).toBe(true);
    expect(envelope.nextActions).toEqual([
      'Evaluator ran in degraded mode (peaks CLI unavailable). Verify the verdict by running `peaks verdict aggregate --from-rid req-5`.',
      'Re-run on a fully-installed peaks-loop environment for a real verdict.'
    ]);
  });

  it('when --project is omitted and findProjectRoot succeeds, should dispatch against that root', async () => {
    // given: findProjectRoot is mocked to return a temp root
    // when: loop eval runs without --project
    // then: projectRoot is the discovered root
    const root = makeRoot();
    control.projectRootOverride = root;
    const result = await runEval(['req-6', '--evaluator', 'karpathy', '--json']);
    expect(result.exitCode).toBe(0);
    expect(control.calls[0]?.options['projectRoot']).toBe(root);
  });

  it('when --project is omitted and findProjectRoot returns null, should fall back to cwd', async () => {
    // given: findProjectRoot is mocked to return null
    // when: loop eval runs without --project
    // then: projectRoot becomes process.cwd()
    control.projectRootOverride = null;
    const result = await runEval(['req-7', '--evaluator', 'karpathy', '--json']);
    expect(result.exitCode).toBe(0);
    expect(control.calls[0]?.options['projectRoot']).toBe(process.cwd());
  });
});

describe('(render) human-readable evaluator output', () => {
  it('when loop eval succeeds without --json, should print the data block and next line', async () => {
    // given: a passing verdict
    // when: loop eval runs without --json
    // then: stdout carries the data JSON and the aggregate next: guidance
    const root = makeRoot();
    setEnvelope({ kind: 'karpathy' });
    const result = await runEval(['req-r1', '--evaluator', 'karpathy', '--project', root]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('"rid": "req-r1"');
    expect(result.stdout).toContain(
      'next: Verifier verdict-aggregate can consume this envelope via `peaks verdict aggregate --from-rid req-r1`.'
    );
    expect(result.stderr).toBe('');
  });
});

describe('(a11y) human-facing failure output and exit codes', () => {
  it('when the evaluator is unknown without --json, should print UNKNOWN_EVALUATOR and hints on stderr', async () => {
    // given: an unknown evaluator name
    // when: loop eval runs without --json
    // then: stderr carries the code, message and allowed-values hint
    const root = makeRoot();
    const result = await runEval(['req-a1', '--evaluator', 'nope', '--project', root]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('UNKNOWN_EVALUATOR:');
    expect(result.stderr).toContain('- Use one of:');
  });

  it('when the dispatcher throws without --json, should print LOOP_EVAL_FAILED on stderr', async () => {
    // given: dispatchEvaluator throws
    // when: loop eval runs without --json
    // then: stderr carries the failure code, message and hint while exiting 1
    const root = makeRoot();
    control.throwMessage = 'dispatch boom';
    const result = await runEval(['req-a2', '--evaluator', 'karpathy', '--project', root]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('LOOP_EVAL_FAILED: dispatch boom');
    expect(result.stderr).toContain('- Verify the rid and evaluator name.');
  });

  it('when the dispatcher throws with --json, should print LOOP_EVAL_FAILED envelope with data', async () => {
    // given: dispatchEvaluator throws
    // when: loop eval runs with --json
    // then: the failure envelope names the rid and evaluator and exits 1
    const root = makeRoot();
    control.throwMessage = 'dispatch boom';
    const result = await runEval([
      'req-a3',
      '--evaluator',
      'karpathy',
      '--project',
      root,
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result.stdout)).toMatchObject({
      ok: false,
      command: 'loop.eval',
      code: 'LOOP_EVAL_FAILED',
      message: 'dispatch boom',
      data: { rid: 'req-a3', evaluator: 'karpathy' }
    });
  });
});
