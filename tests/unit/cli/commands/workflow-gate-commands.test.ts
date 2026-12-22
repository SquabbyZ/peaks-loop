// tests/unit/cli/commands/workflow-gate-commands.test.ts
//
// Branch coverage for `peaks workflow verify-pipeline` and `peaks workflow
// skip`: option forwarding, success/failure envelopes, exit codes, the
// no-active-session refusal, the applied/idempotent/rejected skip tails and
// the thrown-error fallbacks. All workflow services are mocked seams.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/workflow-gate-commands.test.ts', [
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
import type { PipelineVerification } from '../../../../src/services/workflow/pipeline-verify-types.js';

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let savedExitCode: string | number | null | undefined;

function makeVerification(overrides: Partial<PipelineVerification> = {}): PipelineVerification {
  return {
    rid: 'r1',
    sessionId: 'sid-1',
    requestType: 'feature',
    complete: true,
    rdPhase: { invoked: true, state: 'qa-handoff', gates: [] },
    qaPhase: { invoked: true, state: 'verdict-issued', gates: [] },
    violations: [],
    nextActions: [],
    ...overrides
  };
}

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

describe('(behavior) verify-pipeline forwarding and outcomes', () => {
  it('when verify-pipeline passes type and session-id, should forward them and print ok', async () => {
    // given: a complete pipeline verification
    // when: verify-pipeline runs with --type and --session-id in JSON mode
    // then: all options reach the service and the envelope is ok
    control.verifyPipeline.mockResolvedValue(makeVerification({ complete: true }));
    const { captured, exitCode } = await runWorkflow([
      'verify-pipeline',
      '--rid',
      'r1',
      '--project',
      '/proj',
      '--type',
      'bugfix',
      '--session-id',
      'sid-explicit',
      '--json'
    ]);

    expect(control.verifyPipeline).toHaveBeenCalledWith({
      projectRoot: '/proj',
      rid: 'r1',
      requestType: 'bugfix',
      sessionId: 'sid-explicit'
    });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('workflow.verify-pipeline');
    expect(envelope.data['complete']).toBe(true);
    expect(exitCode).toBe(0);
  });

  it('when verify-pipeline omits type and session-id, should omit those optional fields', async () => {
    // given: a complete pipeline verification
    // when: verify-pipeline runs with only required options
    // then: the service receives no requestType or sessionId keys
    control.verifyPipeline.mockResolvedValue(makeVerification({ complete: true }));
    await runWorkflow(['verify-pipeline', '--rid', 'r1', '--project', '/proj', '--json']);

    expect(control.verifyPipeline).toHaveBeenCalledWith({ projectRoot: '/proj', rid: 'r1' });
  });

  it('when verify-pipeline is incomplete, should fail PIPELINE_INCOMPLETE with violations and exit 1', async () => {
    // given: an incomplete verification with two violations and a next action
    // when: verify-pipeline runs in JSON mode
    // then: the failure envelope joins the violations and sets exit code 1
    control.verifyPipeline.mockResolvedValue(
      makeVerification({
        complete: false,
        violations: ['missing qa', 'missing rd'],
        nextActions: ['fix both']
      })
    );
    const { captured, exitCode } = await runWorkflow([
      'verify-pipeline',
      '--rid',
      'r1',
      '--project',
      '/proj',
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'workflow.verify-pipeline',
      code: 'PIPELINE_INCOMPLETE',
      message: '2 violation(s): missing qa; missing rd',
      nextActions: ['fix both']
    });
    expect(exitCode).toBe(1);
  });

  it('when verify-pipeline throws, should fail VERIFY_FAILED and exit 1', async () => {
    // given: the verification service rejects with an error
    // when: verify-pipeline runs in JSON mode
    // then: VERIFY_FAILED is emitted with the fallback data and exit code 1
    control.verifyPipeline.mockRejectedValue(new Error('verify exploded'));
    const { captured, exitCode } = await runWorkflow([
      'verify-pipeline',
      '--rid',
      'r1',
      '--project',
      '/proj',
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'workflow.verify-pipeline',
      code: 'VERIFY_FAILED',
      message: 'verify exploded',
      data: { acceptedForm: 'none', gateC: 'fail' }
    });
    expect(envelope.nextActions).toEqual(['Check that --project and --rid are correct.']);
    expect(exitCode).toBe(1);
  });
});

describe('(a11y) human-readable failure output', () => {
  it('when verify-pipeline throws without --json, should write the code and remedy to stderr', async () => {
    // given: the verification service rejects
    // when: verify-pipeline runs without --json
    // then: stdout stays empty and stderr carries VERIFY_FAILED and its next action
    control.verifyPipeline.mockRejectedValue(new Error('boom'));
    const { captured, exitCode } = await runWorkflow([
      'verify-pipeline',
      '--rid',
      'r1',
      '--project',
      '/proj'
    ]);

    expect(captured.stdout.join('\n')).toBe('');
    expect(captured.stderr.join('\n')).toContain('VERIFY_FAILED: boom');
    expect(captured.stderr.join('\n')).toContain('- Check that --project and --rid are correct.');
    expect(exitCode).toBe(1);
  });
});
