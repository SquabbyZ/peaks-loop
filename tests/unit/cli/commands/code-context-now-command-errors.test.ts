// tests/unit/cli/commands/code-context-now-command-errors.test.ts
//
// The failure arm of `peaks code context-now`: a non-JobShapeDecisionError
// from the decision reader must escape the flag resolver and be reported as a
// CONTEXT_NOW_FAILED envelope with exit code 1.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerCodeContextNowCommand } from '../../../../src/cli/commands/code-context-now-command.js';

declareDimensions('tests/unit/cli/commands/code-context-now-command-errors.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const decideState = vi.hoisted(() => ({ throwPlainError: false }));

type JobShapeModule = typeof import('../../../../src/services/code/job-shape-decision.js');

vi.mock('../../../../src/services/code/job-shape-decision.js', async (importOriginal) => {
  const actual = await importOriginal<JobShapeModule>();
  return {
    ...actual,
    readJobShapeDecision: (...args: Parameters<JobShapeModule['readJobShapeDecision']>) => {
      if (decideState.throwPlainError) throw new Error('decision read exploded');
      return actual.readJobShapeDecision(...args);
    }
  };
});

const ws = withTmpWorkspacePerTest('peaks-ctx-now-errors-');

afterEach(() => {
  decideState.throwPlainError = false;
  process.exitCode = undefined;
});

type FailureEnvelope = {
  ok: boolean;
  command: string;
  code: string;
  message: string;
  nextActions: string[];
};

describe('(behavior) decision reader unexpected failure', () => {
  it('when readJobShapeDecision throws a plain error, should fail the command', async () => {
    // given: the decision reader throwing a non-JobShapeDecisionError
    // when:  context-now resolves the Job-mode flag
    // then:  the error escapes the resolver and becomes CONTEXT_NOW_FAILED
    decideState.throwPlainError = true;
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerCodeContextNowCommand(program, io);
    await program.parseAsync(
      ['context-now', '--project', ws().path, '--session-id', 'sid-error', '--json'],
      { from: 'user' }
    );
    const envelope = JSON.parse(captured.text()) as FailureEnvelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.command).toBe('code.context-now');
    expect(envelope.code).toBe('CONTEXT_NOW_FAILED');
    expect(envelope.message).toBe('decision read exploded');
    expect(envelope.nextActions).toEqual(['Verify the project path and try again']);
    expect(process.exitCode).toBe(1);
  });
});

describe('(render) failure envelope', () => {
  it('when the failure is rendered as JSON, should write one envelope and set exit 1', async () => {
    // given: the decision reader throwing
    // when:  context-now runs with --json
    // then:  stdout holds one json failure document and stderr stays empty
    decideState.throwPlainError = true;
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerCodeContextNowCommand(program, io);
    await program.parseAsync(
      ['context-now', '--project', ws().path, '--session-id', 'sid-json', '--json'],
      { from: 'user' }
    );
    expect(captured.stdout).toHaveLength(1);
    expect(captured.stderr).toEqual([]);
    expect(process.exitCode).toBe(1);
  });
});

describe('(integration) resolver rethrow against the real module', () => {
  it('when the decision file is absent and the error is typed, should not use the plain-error path', async () => {
    // given: the mock installed but not throwing, and no decision file on disk
    // when:  context-now runs
    // then:  the typed JobShapeDecisionError is swallowed and the command succeeds
    decideState.throwPlainError = false;
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerCodeContextNowCommand(program, io);
    await program.parseAsync(
      ['context-now', '--project', ws().path, '--session-id', 'sid-typed', '--json'],
      { from: 'user' }
    );
    const envelope = JSON.parse(captured.text()) as { ok: boolean; data: { jobMode: boolean } };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.jobMode).toBe(false);
  });
});

describe('(a11y) failure guidance', () => {
  it('when the command fails, should tell the operator to verify the project path', async () => {
    // given: the decision reader throwing
    // when:  context-now runs
    // then:  the failure envelope carries the verification next action
    decideState.throwPlainError = true;
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerCodeContextNowCommand(program, io);
    await program.parseAsync(
      ['context-now', '--project', ws().path, '--session-id', 'sid-a11y', '--json'],
      { from: 'user' }
    );
    const envelope = JSON.parse(captured.text()) as FailureEnvelope;
    expect(envelope.nextActions.join(' ')).toContain('Verify the project path and try again');
  });
});
