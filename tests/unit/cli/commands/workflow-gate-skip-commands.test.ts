// tests/unit/cli/commands/workflow-gate-skip-commands.test.ts
//
// Branch coverage for `peaks workflow skip`: session resolution, flag
// forwarding, caller-kind detection, applied / idempotent / rejected outcome
// envelopes and the thrown-error fallback. Workflow services are mocked seams.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/workflow-gate-skip-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  verifyPipeline: vi.fn(),
  getSessionId: vi.fn(),
  applySkip: vi.fn(),
  detectCallerKind: vi.fn()
}));

vi.mock('../../../../src/services/session/session-manager.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/session/session-manager.js')>();
  return { ...actual, getSessionId: control.getSessionId };
});

vi.mock('../../../../src/services/workflow/pipeline-verify-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/workflow/pipeline-verify-service.js')
    >();
  return { ...actual, verifyPipeline: control.verifyPipeline };
});

vi.mock('../../../../src/services/workflow/workflow-skip-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/workflow/workflow-skip-service.js')
    >();
  return {
    ...actual,
    applySkip: control.applySkip,
    detectCallerKind: control.detectCallerKind
  };
});

import { registerWorkflowGateCommands } from '../../../../src/cli/commands/workflow-gate-commands.js';

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

type SkipResult = Awaited<
  ReturnType<typeof import('../../../../src/services/workflow/workflow-skip-service.js').applySkip>
>;

let savedExitCode: string | number | null | undefined;

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

async function runWorkflow(
  args: readonly string[]
): Promise<{ captured: CapturedIo; exitCode: string | number | null | undefined }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  const workflow = program.command('workflow');
  registerWorkflowGateCommands(workflow, io);
  process.exitCode = 0;
  await program.parseAsync(['workflow', ...args], { from: 'user' });
  return { captured, exitCode: process.exitCode };
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  control.verifyPipeline.mockReset();
  control.getSessionId.mockReset();
  control.applySkip.mockReset();
  control.detectCallerKind.mockReset();
  control.getSessionId.mockReturnValue('sid-1');
  control.detectCallerKind.mockReturnValue('human');
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

describe('(integration) workflow skip session resolution and arguments', () => {
  it('when no session binding exists, should report NO_ACTIVE_SESSION without applying a skip', async () => {
    // given: getSessionId returns null for the project
    // when: workflow skip runs in JSON mode
    // then: the failure envelope names the project and init remedy, exit code 1
    control.getSessionId.mockReturnValue(null);
    const { captured, exitCode } = await runWorkflow([
      'skip',
      '--rid',
      'r1',
      '--project',
      '/proj',
      '--gates',
      'QA',
      '--reason',
      'why',
      '--json'
    ]);

    expect(control.getSessionId).toHaveBeenCalledWith('/proj');
    expect(control.applySkip).not.toHaveBeenCalled();
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'workflow.skip',
      code: 'NO_ACTIVE_SESSION',
      data: { applied: false }
    });
    expect(envelope.message).toContain('project "/proj" has no peaks-code session binding');
    expect(envelope.nextActions).toEqual(['peaks workspace init --project /proj --json']);
    expect(exitCode).toBe(1);
  });

  it('when dry-run and reviewed flags are passed, should forward them with the caller kind', async () => {
    // given: a bound session, a caller env value and an applied skip result
    // when: workflow skip runs with --dry-run and --i-have-reviewed
    // then: applySkip receives both flags and the detected caller kind
    const previous = process.env['PEAKS_CALLER_ID'];
    process.env['PEAKS_CALLER_ID'] = 'claude-code';
    try {
      control.detectCallerKind.mockReturnValue('script');
      control.applySkip.mockResolvedValue({
        applied: true,
        idempotent: false,
        skippedGates: ['QA', 'RD'],
        rid: 'r1',
        persistedTo: '/proj/.peaks/skip.json',
        sliceType: 'docs'
      });
      const { captured, exitCode } = await runWorkflow([
        'skip',
        '--rid',
        'r1',
        '--project',
        '/proj',
        '--gates',
        'QA,RD',
        '--reason',
        'why',
        '--dry-run',
        '--i-have-reviewed',
        '--json'
      ]);

      expect(control.detectCallerKind).toHaveBeenCalledWith('claude-code');
      expect(control.applySkip).toHaveBeenCalledWith('/proj', 'sid-1', {
        rid: 'r1',
        gatesRaw: 'QA,RD',
        reason: 'why',
        dryRun: true,
        iHaveReviewed: true,
        callerKind: 'script'
      });
      const envelope = envelopeOf(captured);
      expect(envelope.ok).toBe(true);
      expect(envelope.data['applied']).toBe(true);
      expect(envelope.nextActions).toHaveLength(3);
      expect(envelope.nextActions[0]).toContain('gates [QA, RD]');
      expect(envelope.nextActions[2]).toContain('--session-id sid-1');
      expect(exitCode).toBe(0);
    } finally {
      if (previous === undefined) delete process.env['PEAKS_CALLER_ID'];
      else process.env['PEAKS_CALLER_ID'] = previous;
    }
  });

  it('when no optional skip flags are passed, should omit dryRun and iHaveReviewed', async () => {
    // given: an idempotent skip result
    // when: workflow skip runs without flag options
    // then: applySkip receives only the core fields plus callerKind
    control.applySkip.mockResolvedValue({
      applied: false,
      idempotent: true,
      skippedGates: ['QA'],
      rid: 'r1',
      persistedTo: null,
      sliceType: 'chore'
    });
    const { exitCode } = await runWorkflow([
      'skip',
      '--rid',
      'r1',
      '--project',
      '/proj',
      '--gates',
      'QA',
      '--reason',
      'why',
      '--json'
    ]);

    expect(control.applySkip).toHaveBeenCalledWith('/proj', 'sid-1', {
      rid: 'r1',
      gatesRaw: 'QA',
      reason: 'why',
      callerKind: 'human'
    });
    expect(exitCode).toBe(0);
  });

  it('when applySkip throws, should fail SKIP_FAILED and exit 1', async () => {
    // given: the skip service rejects with an error
    // when: workflow skip runs in JSON mode
    // then: SKIP_FAILED carries applied:false and exit code 1
    control.applySkip.mockRejectedValue(new Error('state unreadable'));
    const { captured, exitCode } = await runWorkflow([
      'skip',
      '--rid',
      'r1',
      '--project',
      '/proj',
      '--gates',
      'QA',
      '--reason',
      'why',
      '--json'
    ]);

    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'workflow.skip',
      code: 'SKIP_FAILED',
      message: 'state unreadable',
      data: { applied: false }
    });
    expect(exitCode).toBe(1);
  });
});

describe('(render) skip outcome envelopes', () => {
  it('when the skip is rejected with a reason, should print SKIP_REJECTED with the reason', async () => {
    // given: applySkip returns a rejection with a reason
    // when: workflow skip runs in JSON mode
    // then: the failure envelope names the reason and lists the skip rules
    control.applySkip.mockResolvedValue({
      applied: false,
      idempotent: false,
      skippedGates: ['QA'],
      rid: 'r1',
      persistedTo: null,
      reason: 'script caller must pass --i-have-reviewed'
    });
    const { captured, exitCode } = await runWorkflow([
      'skip',
      '--rid',
      'r1',
      '--project',
      '/proj',
      '--gates',
      'QA',
      '--reason',
      'why',
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'workflow.skip',
      code: 'SKIP_REJECTED',
      message: 'script caller must pass --i-have-reviewed'
    });
    expect(envelope.nextActions[0]).toContain('one-time per rid');
    expect(exitCode).toBe(1);
  });

  it('when the skip rejection has no reason, should fall back to unknown rejection', async () => {
    // given: applySkip returns a rejection object without a reason field
    // when: workflow skip runs in JSON mode
    // then: the message uses the unknown rejection fallback
    control.applySkip.mockResolvedValue({
      applied: false,
      idempotent: false,
      skippedGates: ['QA'],
      rid: 'r1',
      persistedTo: null
    } as unknown as SkipResult);
    const { captured, exitCode } = await runWorkflow([
      'skip',
      '--rid',
      'r1',
      '--project',
      '/proj',
      '--gates',
      'QA',
      '--reason',
      'why',
      '--json'
    ]);

    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      code: 'SKIP_REJECTED',
      message: 'unknown rejection'
    });
    expect(exitCode).toBe(1);
  });

  it('when the skip is idempotent in human mode, should print data and the idempotent next line', async () => {
    // given: an idempotent skip result
    // when: workflow skip runs without --json
    // then: stdout carries the data JSON followed by the idempotent hint
    control.applySkip.mockResolvedValue({
      applied: false,
      idempotent: true,
      skippedGates: ['QA'],
      rid: 'r1',
      persistedTo: null,
      sliceType: 'chore'
    });
    const { captured, exitCode } = await runWorkflow([
      'skip',
      '--rid',
      'r1',
      '--project',
      '/proj',
      '--gates',
      'QA',
      '--reason',
      'why'
    ]);

    expect(JSON.parse(captured.stdout[0] ?? '{}')).toMatchObject({
      applied: false,
      idempotent: true
    });
    expect(captured.stdout[1]).toBe('next: Skip already applied for rid "r1"; idempotent no-op.');
    expect(exitCode).toBe(0);
  });
});

describe('(a11y) human-readable skip failure', () => {
  it('when no session binding exists without --json, should show the init remedy on stderr', async () => {
    // given: getSessionId returns null
    // when: workflow skip runs without --json
    // then: stderr explains the missing binding and gives the init command
    control.getSessionId.mockReturnValue(null);
    const { captured, exitCode } = await runWorkflow([
      'skip',
      '--rid',
      'r1',
      '--project',
      '/proj',
      '--gates',
      'QA',
      '--reason',
      'why'
    ]);

    expect(captured.stdout.join('\n')).toBe('');
    expect(captured.stderr.join('\n')).toContain(
      'NO_ACTIVE_SESSION: project "/proj" has no peaks-code session binding'
    );
    expect(captured.stderr.join('\n')).toContain('- peaks workspace init --project /proj --json');
    expect(exitCode).toBe(1);
  });
});
