// tests/unit/cli/commands/code-gate-step-08-command.test.ts
//
// `peaks code gate-step-08` command branches: no-session pass-through, prompt
// and hook-command inputs, every allow/block verdict arm, context-hint wiring,
// both JSON and hook deny surfaces and the failure envelope.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/code-gate-step-08-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  activeSid: '2026-12-23-session-gate' as string | null,
  hookCommand: undefined as string | undefined,
  hintLine: null as string | null,
  outer: 'outer-session-1' as string | undefined,
  throwEval: false,
  evalResult: {
    allow: true,
    verdict: {
      kind: 'allow-no-decision-recorded',
      promptSource: 'flag',
      reason: 'no decision'
    },
    nextSliceLine: null
  } as Record<string, unknown>,
  evalInput: null as null | Record<string, unknown>,
  hintInput: null as null | Record<string, unknown>
}));

vi.mock('../../../../src/cli/commands/code-runtime-session.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/cli/commands/code-runtime-session.js')>();
  return { ...actual, readActiveSid: () => control.activeSid };
});

vi.mock('../../../../src/cli/commands/code-gate-step-08-remedy.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/cli/commands/code-gate-step-08-remedy.js')
    >();
  return { ...actual, readHookCommand: async () => control.hookCommand };
});

vi.mock('../../../../src/services/code/step-08-gate.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/code/step-08-gate.js')>();
  return {
    ...actual,
    evaluateStep08: (input: Record<string, unknown>) => {
      control.evalInput = input;
      if (control.throwEval) throw new Error('gate boom');
      return control.evalResult as unknown as ReturnType<typeof actual.evaluateStep08>;
    }
  };
});

vi.mock('../../../../src/services/context/context-audit-hint.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/context/context-audit-hint.js')>();
  return {
    ...actual,
    buildContextAuditHint: (input: Record<string, unknown>) => {
      control.hintInput = input;
      return control.hintLine;
    }
  };
});

vi.mock('../../../../src/services/session/binding-status-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/session/binding-status-service.js')
    >();
  return { ...actual, resolveOuterSessionId: () => control.outer };
});

import { registerCodeGateStep08Command } from '../../../../src/cli/commands/code-gate-step-08-command.js';

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

type RunResult = { stdout: string; stderr: string; exitCode: number };

const JOB_DECISION = {
  isJob: true,
  rationale: 'job rationale',
  suggestedJobId: 'job-1',
  suggestedStrategy: 'single',
  confidence: 'high',
  decidedAt: '2026-12-23T00:00:00.000Z'
};

let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.activeSid = '2026-12-23-session-gate';
  control.hookCommand = undefined;
  control.hintLine = null;
  control.outer = 'outer-session-1';
  control.throwEval = false;
  control.evalResult = {
    allow: true,
    verdict: {
      kind: 'allow-no-decision-recorded',
      promptSource: 'flag',
      reason: 'no decision'
    },
    nextSliceLine: null
  };
  control.evalInput = null;
  control.hintInput = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

function setVerdict(verdict: Record<string, unknown>, nextSliceLine: string | null = null): void {
  const blocking =
    verdict['kind'] === 'block-missing-decision' ||
    verdict['kind'] === 'block-no-decision-with-ledger';
  control.evalResult = { allow: !blocking, verdict, nextSliceLine };
}

async function runGate(args: readonly string[], withJson = true): Promise<RunResult> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command('code');
  program.exitOverride();
  registerCodeGateStep08Command(program, io);
  const argv = ['gate-step-08', '--project', 'C:/tmp/project', ...args];
  if (withJson) argv.push('--json');
  await program.parseAsync(argv, { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  process.exitCode = 0;
  return { stdout: captured.stdout.join(''), stderr: captured.stderr.join(''), exitCode };
}

function envelopeOf(run: RunResult): Envelope {
  return JSON.parse(run.stdout) as Envelope;
}

describe('(behavior) Step 0.8 verdict dispatch', () => {
  it('when no session id resolves, should allow in no-session mode without evaluating', async () => {
    // given: no active presence and no explicit --session-id
    // when: the gate runs
    // then: it allows in no-session mode and never calls the gate evaluator
    control.activeSid = null;

    const run = await runGate(['--prompt', 'hello']);
    const envelope = envelopeOf(run);

    expect(run.exitCode).toBe(0);
    expect(envelope.data).toMatchObject({
      allow: true,
      mode: 'no-session',
      decision: null,
      nextSlice: null
    });
    expect(envelope.nextActions).toContain(
      'No active session id; gate passes through (single-rid mode).'
    );
    expect(control.evalInput).toBeNull();
  });

  it('when --prompt is provided, should evaluate with the flag prompt and no command', async () => {
    // given: a bound session and an explicit prompt
    // when: the gate runs
    // then: the evaluator receives the prompt flag and no hook command
    const run = await runGate(['--prompt', 'fix the bug']);

    expect(run.exitCode).toBe(0);
    expect(control.evalInput).toEqual({
      projectRoot: 'C:/tmp/project',
      sessionId: '2026-12-23-session-gate',
      prompt: 'fix the bug'
    });
  });

  it('when the prompt is omitted, should read the hook command from stdin and pass it', async () => {
    // given: no prompt flag and a hook payload carrying a remedy command
    // when: the gate runs
    // then: the evaluator receives the hook command without a prompt key
    control.hookCommand = 'peaks code detect-job --isJob false';

    const run = await runGate([]);

    expect(run.exitCode).toBe(0);
    expect(control.evalInput).toEqual({
      projectRoot: 'C:/tmp/project',
      sessionId: '2026-12-23-session-gate',
      command: 'peaks code detect-job --isJob false'
    });
  });

  it('when the hook payload has no command, should omit the command key', async () => {
    // given: no prompt flag and an empty hook payload
    // when: the gate runs
    // then: the evaluator input carries neither prompt nor command
    const run = await runGate([]);

    expect(run.exitCode).toBe(0);
    expect(control.evalInput).toEqual({
      projectRoot: 'C:/tmp/project',
      sessionId: '2026-12-23-session-gate'
    });
  });

  it('when the job verdict carries a next slice line, should include it first in actions', async () => {
    // given: an allow-job verdict with a pending next slice
    // when: the gate runs
    // then: the envelope carries the job decision and the next-slice action first
    setVerdict(
      { kind: 'allow-job', decision: JOB_DECISION, progress: null },
      'Next: slice #2 of 3 (slice-2)'
    );

    const run = await runGate(['--prompt', 'continue']);
    const envelope = envelopeOf(run);

    expect(envelope.ok).toBe(true);
    expect(envelope.data).toEqual({
      allow: true,
      mode: 'job',
      decision: JOB_DECISION,
      progress: null,
      nextSlice: 'Next: slice #2 of 3 (slice-2)'
    });
    expect(envelope.nextActions).toEqual(['Next: slice #2 of 3 (slice-2)']);
  });

  it('when the job verdict has no next slice line, should leave actions empty', async () => {
    // given: an allow-job verdict with no progress
    // when: the gate runs
    // then: the envelope has a null nextSlice and no next actions
    setVerdict({ kind: 'allow-job', decision: JOB_DECISION, progress: null }, null);

    const run = await runGate(['--prompt', 'continue']);
    const envelope = envelopeOf(run);

    expect(envelope.data['nextSlice']).toBeNull();
    expect(envelope.nextActions).toEqual([]);
  });

  it('when the single-rid verdict is allowed, should carry the context hint action', async () => {
    // given: an allow-single verdict and a non-null context audit hint
    // when: the gate runs with an explicit session id
    // then: the envelope says single mode and appends the hint action
    setVerdict({ kind: 'allow-single' });
    control.hintLine = 'Context 80% used — top consumer: Bash';

    const run = await runGate(['--prompt', 'single', '--session-id', 'explicit-sid']);
    const envelope = envelopeOf(run);

    expect(envelope.data).toMatchObject({
      allow: true,
      mode: 'single',
      decision: null,
      nextSlice: null
    });
    expect(envelope.nextActions).toEqual([
      'job-shape.json says isJob=false; single-rid mode (gate allows).',
      'Context 80% used — top consumer: Bash'
    ]);
    expect(control.evalInput?.['sessionId']).toBe('explicit-sid');
  });

  it('when the remedy command is allowed, should route to the remedy document', async () => {
    // given: an allow-remedy-command verdict
    // when: the gate runs
    // then: the remedy arm emits its allow document with the reason and hint
    setVerdict({ kind: 'allow-remedy-command', reason: 'remedy allowed' });
    control.hintLine = 'hint line';

    const run = await runGate(['--prompt', 'detect-job']);
    const envelope = envelopeOf(run);

    expect(envelope.ok).toBe(true);
    expect(envelope.data).toEqual({
      allow: true,
      mode: 'remedy-command',
      decision: null,
      nextSlice: null
    });
    expect(envelope.nextActions).toEqual(['remedy allowed', 'hint line']);
  });

  it('when evaluation throws, should report GATE_STEP_08_FAILED and exit 1', async () => {
    // given: the gate evaluator throws an error
    // when: the gate runs with --json
    // then: the failure envelope names the error and exits 1
    control.throwEval = true;

    const run = await runGate(['--prompt', 'boom']);
    const envelope = envelopeOf(run);

    expect(run.exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'code.gate-step-08',
      code: 'GATE_STEP_08_FAILED',
      message: 'gate boom',
      data: null
    });
    expect(envelope.nextActions).toEqual(['Verify the project path and try again']);
  });
});

describe('(render) block and allow document shapes', () => {
  it('when the missing-decision arm blocks with --json, should emit the failure envelope', async () => {
    // given: a block-missing-decision verdict
    // when: the gate runs with --json
    // then: stdout is the failure envelope with exitCode 2 and the prompt source
    setVerdict({ kind: 'block-missing-decision', promptSource: 'flag' });

    const run = await runGate(['--prompt', 'until all done']);
    const envelope = envelopeOf(run);

    expect(run.exitCode).toBe(2);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('STEP_08_BLOCKED');
    expect(envelope.message).toContain('BLOCKED: prompt looks Job-shaped');
    expect(envelope.data).toMatchObject({ exitCode: 2, promptSource: 'flag' });
    expect(String(envelope.data['backupRegex'])).toContain('until all done');
  });

  it('when the ledger arm blocks without --json, should emit the host deny document', async () => {
    // given: a block-no-decision-with-ledger verdict
    // when: the gate runs in hook mode
    // then: stdout carries the PreToolUse deny JSON and the ledger ids
    setVerdict({
      kind: 'block-no-decision-with-ledger',
      ledgerJobIds: ['job-a', 'job-b'],
      reason: 'ledger without decision'
    });

    const run = await runGate(['--prompt', 'fix'], false);
    const document = JSON.parse(run.stdout) as {
      hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string };
    };

    expect(run.exitCode).toBe(2);
    expect(document.hookSpecificOutput.permissionDecision).toBe('deny');
    expect(document.hookSpecificOutput.permissionDecisionReason).toBe(
      'BLOCKED: ledger without decision'
    );
  });

  it('when a verdict allows, should keep the result as one document with nested decision', async () => {
    // given: an allow-single verdict
    // when: the gate runs
    // then: stdout parses as one envelope with no root decision or hook output
    setVerdict({ kind: 'allow-single' });

    const run = await runGate(['--prompt', 'single']);
    const parsed = JSON.parse(run.stdout) as Record<string, unknown>;

    expect(parsed['ok']).toBe(true);
    expect(parsed['command']).toBe('code.gate-step-08');
    expect(parsed).not.toHaveProperty('decision');
    expect(parsed).not.toHaveProperty('hookSpecificOutput');
  });
});

describe('(integration) context hint and outer session wiring', () => {
  it('when context is computed, should pass project, session and outer session ids', async () => {
    // given: a bound session with an outer session id
    // when: the gate runs with an explicit session override
    // then: buildContextAuditHint receives the resolved project and session inputs
    const run = await runGate(['--prompt', 'hello', '--session-id', 'sid-hint']);

    expect(run.exitCode).toBe(0);
    expect(control.hintInput).toEqual({
      projectRoot: 'C:/tmp/project',
      sessionId: 'sid-hint',
      outerSessionId: 'outer-session-1'
    });
  });
});

describe('(a11y) stderr guidance and exit signals', () => {
  it('when a block is rendered in hook mode, should explain exit 2 and next actions on stderr', async () => {
    // given: a block-missing-decision verdict without --json
    // when: the gate runs
    // then: stderr leads with BLOCKED, names exit 2 and lists the detect-job action
    setVerdict({ kind: 'block-missing-decision', promptSource: 'flag' });

    const run = await runGate(['--prompt', 'all of them'], false);

    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain('peaks: BLOCKED: prompt looks Job-shaped');
    expect(run.stderr).toContain('This gate blocks with exit 2');
    expect(run.stderr).toContain('- Run `peaks code detect-job');
  });

  it('when a block is rendered with --json, should still name exit 2 on stderr', async () => {
    // given: a block-missing-decision verdict with --json
    // when: the gate runs
    // then: stderr names the message and the exit-2 note
    setVerdict({ kind: 'block-missing-decision', promptSource: 'flag' });

    const run = await runGate(['--prompt', 'all of them']);

    expect(run.stderr).toContain('BLOCKED: prompt looks Job-shaped');
    expect(run.stderr).toContain('This gate blocks with exit 2');
    expect(run.stderr).toContain('a harness that reports it as non-blocking');
  });
});
