// tests/unit/cli/commands/final-review-command-envelopes-coverage.test.ts
//
// Branch coverage for every envelope `prepare-final-review` can print and the
// error-code/next-action mapping.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  emitPrepareFailure,
  emitReviewEnvelope,
  emitStubEnvelope,
  finalReviewErrorCode,
  finalReviewNextActions
} from '../../../../src/cli/commands/final-review-command-envelopes.js';
import { LlmBindingError, LlmRequestError } from '../../../../src/services/llm/anthropic-runner.js';
import { IncompleteFinalReviewError } from '../../../../src/services/final-review/final-review-service.js';
import type { FinalReviewOutput } from '../../../../src/services/final-review/final-review-types.js';

declareDimensions('tests/unit/cli/commands/final-review-command-envelopes-coverage.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

function asJson(text: string): Record<string, unknown> {
  return JSON.parse(text) as Record<string, unknown>;
}

const GOAL_PATH = {
  sessionId: 'session-1',
  auditGoalPath: '/project/.peaks/_runtime/session-1/audit-goal/rid-1.json'
};

function reviewOf(overrides: Partial<FinalReviewOutput>): FinalReviewOutput {
  return {
    rid: 'rid-1',
    generatedAt: '2026-01-01T00:00:00.000Z',
    dimensions: [],
    overallSummary: 'summary',
    allPass: true,
    needsAttention: [],
    ...overrides
  };
}

describe('(render) prepare failure envelope', () => {
  it('when emitPrepareFailure runs in json mode with missing environment vars, should include them in data', () => {
    // given: a refusal and the missing env names from a binding failure
    // when: the failure is emitted with json true
    // then: the envelope is a failed placeholder carrying missingEnv and exits 1
    const { io, captured } = makeCapturedIo();

    emitPrepareFailure(
      io,
      true,
      {
        rid: 'rid-1',
        code: 'AUDIT_GOAL_NOT_FOUND',
        message: 'goal not found',
        sessionId: 'session-1',
        auditGoalPath: GOAL_PATH.auditGoalPath,
        nextActions: ['run audit goal']
      },
      ['ANTHROPIC_AUTH_TOKEN']
    );

    const envelope = asJson(captured.text());
    expect(envelope['ok']).toBe(false);
    expect(envelope['command']).toBe('final-review.prepare');
    expect(envelope['code']).toBe('AUDIT_GOAL_NOT_FOUND');
    expect(envelope['data']).toEqual({
      status: 'not-applicable',
      rid: 'rid-1',
      sessionId: 'session-1',
      auditGoalPath: GOAL_PATH.auditGoalPath,
      serviceWired: false,
      providerBinding: 'unknown',
      missingEnv: ['ANTHROPIC_AUTH_TOKEN']
    });
    expect(envelope['nextActions']).toEqual(['run audit goal']);
    expect(process.exitCode).toBe(1);
  });

  it('when emitPrepareFailure runs without json or missingEnv, should print to stderr and omit missingEnv', () => {
    // given: a refusal with no json flag and no missingEnv argument
    // when: the failure is emitted in human mode
    // then: stdout is empty, stderr names the code and action, and exit is 1
    const { io, captured } = makeCapturedIo();

    emitPrepareFailure(io, undefined, {
      rid: 'rid-1',
      code: 'PROJECT_NOT_FOUND',
      message: 'project does not exist',
      sessionId: 'session-1',
      auditGoalPath: '',
      nextActions: ['verify the path']
    });

    expect(captured.stdout).toHaveLength(0);
    expect(captured.stderrText()).toContain('PROJECT_NOT_FOUND: project does not exist');
    expect(captured.stderrText()).toContain('- verify the path');
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) stub and review envelopes', () => {
  it('when the stub route runs in json mode, should report scaffold-only wiring', () => {
    // given: a resolved goal path and json mode
    // when: the stub envelope is emitted
    // then: the envelope never claims a review and lists the provider hint
    const { io, captured } = makeCapturedIo();

    emitStubEnvelope(io, 'rid-1', GOAL_PATH, true);

    const envelope = asJson(captured.text());
    expect(envelope['ok']).toBe(true);
    expect(envelope['command']).toBe('final-review.prepare');
    expect(envelope['warnings']).toEqual([]);
    expect(envelope['nextActions']).toHaveLength(3);
    expect((envelope['nextActions'] as string[]).join('\n')).toContain('--llm-provider anthropic');
    expect(envelope['data']).toEqual({
      status: 'scaffold-only',
      rid: 'rid-1',
      sessionId: GOAL_PATH.sessionId,
      auditGoalPath: GOAL_PATH.auditGoalPath,
      serviceWired: true,
      providerBinding: 'stub'
    });
  });

  it('when the stub route runs without json, should print the bare data payload', () => {
    // given: a resolved goal path and an undefined json flag
    // when: the stub envelope is emitted
    // then: stdout is the data object without envelope keys
    const { io, captured } = makeCapturedIo();

    emitStubEnvelope(io, 'rid-2', GOAL_PATH, undefined);

    const data = asJson(captured.stdout[0] ?? '{}');
    expect(data['status']).toBe('scaffold-only');
    expect(data).not.toHaveProperty('ok');
    expect(captured.stdout.join('\n')).toContain('next: Re-run with');
  });

  it('when a review passes all dimensions, should emit no attention warning', () => {
    // given: an all-pass review and json mode
    // when: the review envelope is emitted
    // then: the data names the anthropic binding and warnings stay empty
    const review = reviewOf({ allPass: true });
    const { io, captured } = makeCapturedIo();

    emitReviewEnvelope(io, { rid: 'rid-1', goal: GOAL_PATH, model: 'model-x', review, json: true });

    const envelope = asJson(captured.text());
    expect(envelope['ok']).toBe(true);
    expect(envelope['warnings']).toEqual([]);
    expect(envelope['data']).toMatchObject({
      status: 'review-complete',
      rid: 'rid-1',
      providerBinding: 'anthropic-messages-api',
      model: 'model-x',
      review
    });
    expect((envelope['nextActions'] as string[]).join('\n')).toContain('allPass: true.');
  });

  it('when a review fails dimensions, should warn with the needing-attention list', () => {
    // given: a review with one dimension needing attention
    // when: the review envelope is emitted
    // then: the warning names the dimension
    const review = reviewOf({
      allPass: false,
      needsAttention: ['no-new-bugs']
    });
    const { io, captured } = makeCapturedIo();

    emitReviewEnvelope(io, { rid: 'rid-1', goal: GOAL_PATH, model: 'model-x', review, json: true });

    const envelope = asJson(captured.text());
    expect(envelope['warnings']).toEqual(['Dimensions needing human attention: no-new-bugs.']);
  });

  it('when a failed review flags no dimensions, should use the none-flagged fallback', () => {
    // given: allPass false with an empty needsAttention list
    // when: the review envelope is emitted without json
    // then: the warning says none were flagged and stdout is the data payload
    const review = reviewOf({ allPass: false, needsAttention: [] });
    const { io, captured } = makeCapturedIo();

    emitReviewEnvelope(io, {
      rid: 'rid-1',
      goal: GOAL_PATH,
      model: 'model-x',
      review,
      json: undefined
    });

    expect(asJson(captured.stdout[0] ?? '{}')['status']).toBe('review-complete');
    expect(captured.stderrText()).toContain('Dimensions needing human attention: none flagged.');
  });
});

describe('(behavior) error code and next-action mapping', () => {
  it('when the error is one of the typed errors, should pass its code through', () => {
    // given: one instance of each typed error class
    // when: each is mapped to a CLI code
    // then: each typed error keeps its own code
    const binding = finalReviewErrorCode(
      new LlmBindingError('LLM_MODEL_MISSING', 'missing model', ['ANTHROPIC_MODEL'])
    );
    const request = finalReviewErrorCode(new LlmRequestError('transport failed'));
    const incomplete = finalReviewErrorCode(new IncompleteFinalReviewError('bad reply'));

    expect(binding).toBe('LLM_MODEL_MISSING');
    expect(request).toBe('LLM_REQUEST_FAILED');
    expect(incomplete).toBe('INCOMPLETE_FINAL_REVIEW');
  });

  it('when the error is unknown, should fall back to FINAL_REVIEW_FAILED', () => {
    // given: an ordinary Error and a non-Error value
    // when: both are mapped to a code
    // then: both use the generic failure code
    const fromError = finalReviewErrorCode(new Error('unexpected'));
    const fromString = finalReviewErrorCode('unexpected');

    expect(fromError).toBe('FINAL_REVIEW_FAILED');
    expect(fromString).toBe('FINAL_REVIEW_FAILED');
  });

  it('when next actions are looked up by code, should return the provider-specific guidance', () => {
    // given: the four named error codes
    // when: each maps to next actions
    // then: each list names the exact remediation for that failure
    const credential = finalReviewNextActions('LLM_CREDENTIAL_MISSING');
    const model = finalReviewNextActions('LLM_MODEL_MISSING');
    const request = finalReviewNextActions('LLM_REQUEST_FAILED');
    const incomplete = finalReviewNextActions('INCOMPLETE_FINAL_REVIEW');

    expect(credential).toHaveLength(2);
    expect(credential.join('\n')).toContain('ANTHROPIC_AUTH_TOKEN');
    expect(credential.join('\n')).toContain('--llm-provider stub');
    expect(model.join('\n')).toContain('ANTHROPIC_MODEL');
    expect(request.join('\n')).toContain('ANTHROPIC_BASE_URL');
    expect(incomplete.join('\n')).toContain('not valid JSON');
  });

  it('when the code is unknown, should recommend the offline stub route', () => {
    // given: an unrecognised error code
    // when: next actions are looked up
    // then: the default action is the one stub recommendation
    const actions = finalReviewNextActions('SOMETHING_ELSE');

    expect(actions).toEqual([
      'Re-run with `--llm-provider stub` to validate the CLI route without a real LLM.'
    ]);
  });
});
