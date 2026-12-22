// tests/unit/cli/commands/final-review-prepare-command-coverage.test.ts
//
// Branch coverage for `runPrepareFinalReview`: input validation, audit-goal
// resolution, provider selection and the real-provider success/failure paths.
// The LLM runner, service and observability emitter are mocked at the seams.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import type {
  LlmTokenUsage,
  PrepareFinalReviewOptions as PrepareServiceOptions
} from '../../../../src/services/final-review/final-review-service.js';
import type { PrepareFinalReviewOptions } from '../../../../src/cli/commands/final-review-command-shared.js';
import type { FinalReviewOutput } from '../../../../src/services/final-review/final-review-types.js';

const mocks = vi.hoisted(() => ({
  resolveConfig: vi.fn(),
  createAnthropicRunner: vi.fn(),
  prepareFinalReview: vi.fn(),
  emitTokenUsageEvent: vi.fn()
}));

vi.mock('../../../../src/services/llm/anthropic-runner.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/llm/anthropic-runner.js')>();
  return {
    ...actual,
    resolveAnthropicConfig: (...args: unknown[]) => mocks.resolveConfig(...args),
    createAnthropicRunner: (config: Parameters<typeof actual.createAnthropicRunner>[0]) => {
      mocks.createAnthropicRunner(config);
      return actual.createAnthropicRunner(config, {
        fetchImpl: async () => {
          throw new Error('network disabled in this test');
        }
      });
    }
  };
});

vi.mock('../../../../src/services/final-review/final-review-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/final-review/final-review-service.js')
    >();
  return {
    ...actual,
    prepareFinalReview: (rid: string, opts: PrepareServiceOptions) =>
      mocks.prepareFinalReview(rid, opts)
  };
});

vi.mock(
  '../../../../src/services/observability/observability-service.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/observability/observability-service.js')
      >();
    return {
      ...actual,
      emitTokenUsageEvent: (event: unknown) => {
        mocks.emitTokenUsageEvent(event);
      }
    };
  }
);

import { runPrepareFinalReview } from '../../../../src/cli/commands/final-review-prepare-command.js';
import { LlmBindingError, LlmRequestError } from '../../../../src/services/llm/anthropic-runner.js';
import { IncompleteFinalReviewError } from '../../../../src/services/final-review/final-review-service.js';
import type { ProgramIO } from '../../../../src/cli/cli-helpers.js';

declareDimensions('tests/unit/cli/commands/final-review-prepare-command-coverage.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const RID = '2026-09-14-prepare-coverage';
const SID = 'session-prepare';
const BOUND_CONFIG = {
  baseUrl: 'https://llm.invalid',
  authToken: 'test-token',
  authScheme: 'bearer' as const,
  model: 'test-model'
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  mocks.resolveConfig.mockReset();
  mocks.createAnthropicRunner.mockReset();
  mocks.prepareFinalReview.mockReset();
  mocks.emitTokenUsageEvent.mockReset();
});

afterEach(() => {
  process.exitCode = savedExitCode;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-final-review-prepare-'));
  roots.push(root);
  return root;
}

function projectWithGoal(): string {
  const root = tempRoot();
  const goalDir = join(root, '.peaks', '_runtime', SID, 'audit-goal');
  mkdirSync(goalDir, { recursive: true });
  writeFileSync(join(goalDir, `${RID}.json`), '{"successCriteria":["x"]}', 'utf8');
  return root;
}

function asJson(text: string): Record<string, unknown> {
  return JSON.parse(text) as Record<string, unknown>;
}

function reviewOf(allPass: boolean): FinalReviewOutput {
  return {
    rid: RID,
    generatedAt: '2026-01-01T00:00:00.000Z',
    dimensions: [],
    overallSummary: 'summary',
    allPass,
    needsAttention: allPass ? [] : ['no-new-bugs']
  };
}

async function run(
  io: ProgramIO,
  options: PrepareFinalReviewOptions,
  rid: string = RID
): Promise<void> {
  await runPrepareFinalReview(rid, options, io);
}

describe('(a11y) project, session and rid validation refusals', () => {
  it('when the project path does not exist, should refuse with PROJECT_NOT_FOUND', async () => {
    // given: a project path below a temp root that was never created
    // when: the prepare command runs
    // then: the refusal names the path and exits 1
    const root = tempRoot();
    const missing = join(root, 'absent-project');
    const { io, captured } = makeCapturedIo();

    await run(io, { project: missing, sessionId: SID, json: true });

    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('PROJECT_NOT_FOUND');
    expect(String(envelope['message'])).toContain(missing);
    expect(process.exitCode).toBe(1);
  });

  it('when the project path is a file, should refuse with INVALID_PROJECT', async () => {
    // given: a temp path that is a regular file, not a directory
    // when: the prepare command runs
    // then: the refusal says the path is not a directory
    const root = tempRoot();
    const file = join(root, 'project-file');
    writeFileSync(file, 'x', 'utf8');
    const { io, captured } = makeCapturedIo();

    await run(io, { project: file, sessionId: SID, json: true });

    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('INVALID_PROJECT');
    expect(String(envelope['message'])).toContain('not a directory');
    expect(process.exitCode).toBe(1);
  });

  it('when the session id is empty, should refuse with MISSING_REQUIRED_FLAG', async () => {
    // given: a valid project and an empty session id
    // when: the prepare command runs
    // then: the missing flag is refused with an empty audit goal path
    const root = projectWithGoal();
    const { io, captured } = makeCapturedIo();

    await run(io, { project: root, sessionId: '', json: true });

    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('MISSING_REQUIRED_FLAG');
    expect(envelope['data']).toMatchObject({ auditGoalPath: '' });
    expect(process.exitCode).toBe(1);
  });

  it('when the session id carries traversal or separators, should refuse with INVALID_SESSION_ID', async () => {
    // given: a valid project and three unsafe session id spellings
    // when: each unsafe session id is passed
    // then: every spelling is refused as INVALID_SESSION_ID
    const root = projectWithGoal();

    for (const sessionId of ['..', 'a/b', 'a\\b']) {
      process.exitCode = 0;
      const { io, captured } = makeCapturedIo();
      await run(io, { project: root, sessionId, json: true });

      const envelope = asJson(captured.text());
      expect(envelope['code']).toBe('INVALID_SESSION_ID');
      expect(process.exitCode).toBe(1);
    }
  });

  it('when the rid is invalid, should refuse with RID_INVALID', async () => {
    // given: a valid project and a rid containing a space
    // when: the prepare command runs with that rid
    // then: the rid validation refuses before the audit-goal probe
    const root = projectWithGoal();
    const { io, captured } = makeCapturedIo();

    await run(io, { project: root, sessionId: SID, json: true }, 'bad rid!');

    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('RID_INVALID');
    expect(envelope['data']).toMatchObject({ auditGoalPath: '' });
    expect(process.exitCode).toBe(1);
  });

  it('when the audit-goal file is absent, should refuse with AUDIT_GOAL_NOT_FOUND', async () => {
    // given: an existing project directory with no audit-goal file
    // when: the prepare command runs
    // then: the refusal names the expected path and offers two actions
    const root = tempRoot();
    const { io, captured } = makeCapturedIo();

    await run(io, { project: root, sessionId: SID, json: true });

    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('AUDIT_GOAL_NOT_FOUND');
    expect(String(envelope['message'])).toContain('.peaks');
    expect(envelope['nextActions']).toHaveLength(2);
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) provider selection and real-review runs', () => {
  it('when the provider is unsupported, should refuse without falling back to stub', async () => {
    // given: a valid project and an unsupported provider name
    // when: the prepare command runs with that provider
    // then: the refusal names the supported providers and never binds a runner
    const root = projectWithGoal();
    const { io, captured } = makeCapturedIo();

    await run(io, { project: root, sessionId: SID, llmProvider: 'gpt', json: true });

    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('LLM_PROVIDER_NOT_IMPLEMENTED');
    expect(String(envelope['message'])).toContain('gpt');
    expect(String(envelope['message'])).toContain('anthropic');
    expect((envelope['nextActions'] as string[]).join('\n')).toContain('--llm-provider anthropic');
    expect(mocks.resolveConfig).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it('when no provider is given, should use the offline stub scaffold', async () => {
    // given: a valid project and no llmProvider option
    // when: the prepare command runs
    // then: the scaffold-only envelope is returned and the service is not called
    const root = projectWithGoal();
    const { io, captured } = makeCapturedIo();

    await run(io, { project: root, sessionId: SID, json: true });

    const envelope = asJson(captured.text());
    expect(envelope['ok']).toBe(true);
    expect((envelope['data'] as Record<string, unknown>)['status']).toBe('scaffold-only');
    expect((envelope['data'] as Record<string, unknown>)['providerBinding']).toBe('stub');
    expect(mocks.prepareFinalReview).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
  });

  it('when anthropic runs with a base ref and token callbacks, should emit both sources and report the review', async () => {
    // given: a bound config, a base ref and a service that reports both token source shapes
    // when: the real-provider route runs with base main
    // then: the envelope reports the real review and its attention warning
    const root = projectWithGoal();
    mocks.resolveConfig.mockReturnValue(BOUND_CONFIG);
    mocks.prepareFinalReview.mockImplementation(
      async (_rid: string, opts: PrepareServiceOptions) => {
        const tokenCalls: LlmTokenUsage[] = [
          { input: 10, output: 20 },
          { input: 3, output: 4, source: 'estimated' }
        ];
        for (const tokens of tokenCalls) opts.onLlmTokens?.(tokens);
        return reviewOf(false);
      }
    );
    const { io, captured } = makeCapturedIo();

    await run(io, {
      project: root,
      sessionId: SID,
      llmProvider: 'anthropic',
      base: 'main',
      json: true
    });

    // then: the runner was bound and the service received project, session and baseRef
    expect(mocks.createAnthropicRunner).toHaveBeenCalledWith(BOUND_CONFIG);
    const [serviceRid, serviceOpts] = mocks.prepareFinalReview.mock.calls[0] as [
      string,
      PrepareServiceOptions
    ];
    expect(serviceRid).toBe(RID);
    expect(serviceOpts.projectRoot).toBe(root);
    expect(serviceOpts.sessionId).toBe(SID);
    expect(serviceOpts.baseRef).toBe('main');
    expect(typeof serviceOpts.onLlmTokens).toBe('function');

    // then: both token callbacks emitted with provider fallback and explicit source
    expect(mocks.emitTokenUsageEvent).toHaveBeenCalledTimes(2);
    expect(mocks.emitTokenUsageEvent.mock.calls[0]?.[0]).toEqual({
      projectRoot: root,
      sessionId: SID,
      inputTokens: 10,
      outputTokens: 20,
      source: 'provider'
    });
    expect(mocks.emitTokenUsageEvent.mock.calls[1]?.[0]).toMatchObject({ source: 'estimated' });

    const envelope = asJson(captured.text());
    expect(envelope['ok']).toBe(true);
    const data = envelope['data'] as Record<string, unknown>;
    expect(data['status']).toBe('review-complete');
    expect(data['providerBinding']).toBe('anthropic-messages-api');
    expect(data['model']).toBe('test-model');
    expect(envelope['warnings']).toEqual(['Dimensions needing human attention: no-new-bugs.']);
    expect(process.exitCode).toBe(0);
  });

  it('when anthropic runs without a base ref, should omit baseRef and still succeed', async () => {
    // given: a bound config and a review with no token callbacks
    // when: the real-provider route runs without base
    // then: baseRef is absent from the service options and no token event fires
    const root = projectWithGoal();
    mocks.resolveConfig.mockReturnValue(BOUND_CONFIG);
    mocks.prepareFinalReview.mockResolvedValue(reviewOf(true));
    const { io, captured } = makeCapturedIo();

    await run(io, { project: root, sessionId: SID, llmProvider: 'anthropic', json: true });

    const [, serviceOpts] = mocks.prepareFinalReview.mock.calls[0] as [
      string,
      PrepareServiceOptions
    ];
    expect('baseRef' in serviceOpts).toBe(false);
    expect(mocks.emitTokenUsageEvent).not.toHaveBeenCalled();
    const envelope = asJson(captured.text());
    expect(envelope['ok']).toBe(true);
    expect(envelope['warnings']).toEqual([]);
    expect((envelope['data'] as Record<string, unknown>)['review']).toEqual(reviewOf(true));
  });

  it('when binding fails, should surface LLM_CREDENTIAL_MISSING with the missing env names', async () => {
    // given: config resolution throwing a binding error with two missing env names
    // when: the real-provider route runs
    // then: the failure carries missingEnv on data and never calls the service
    const root = projectWithGoal();
    mocks.resolveConfig.mockImplementation(() => {
      throw new LlmBindingError('LLM_CREDENTIAL_MISSING', 'No credential', [
        'ANTHROPIC_AUTH_TOKEN',
        'ANTHROPIC_API_KEY'
      ]);
    });
    const { io, captured } = makeCapturedIo();

    await run(io, { project: root, sessionId: SID, llmProvider: 'anthropic', json: true });

    const envelope = asJson(captured.text());
    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('LLM_CREDENTIAL_MISSING');
    expect((envelope['data'] as Record<string, unknown>)['missingEnv']).toEqual([
      'ANTHROPIC_AUTH_TOKEN',
      'ANTHROPIC_API_KEY'
    ]);
    expect(mocks.prepareFinalReview).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it('when the request fails, should map to LLM_REQUEST_FAILED without missingEnv', async () => {
    // given: a bound config and a service rejecting with a request error
    // when: the real-provider route runs
    // then: the request failure is named and no missingEnv field is invented
    const root = projectWithGoal();
    mocks.resolveConfig.mockReturnValue(BOUND_CONFIG);
    mocks.prepareFinalReview.mockRejectedValue(new LlmRequestError('transport down'));
    const { io, captured } = makeCapturedIo();

    await run(io, { project: root, sessionId: SID, llmProvider: 'anthropic', json: true });

    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('LLM_REQUEST_FAILED');
    expect(envelope['data']).not.toHaveProperty('missingEnv');
    expect((envelope['nextActions'] as string[]).join('\n')).toContain('ANTHROPIC_BASE_URL');
    expect(process.exitCode).toBe(1);
  });

  it('when the review is incomplete, should map to INCOMPLETE_FINAL_REVIEW', async () => {
    // given: a bound config and a service rejecting with an incomplete review
    // when: the real-provider route runs
    // then: the incomplete-review code and its remediation are reported
    const root = projectWithGoal();
    mocks.resolveConfig.mockReturnValue(BOUND_CONFIG);
    mocks.prepareFinalReview.mockRejectedValue(
      new IncompleteFinalReviewError('missing required dimension')
    );
    const { io, captured } = makeCapturedIo();

    await run(io, { project: root, sessionId: SID, llmProvider: 'anthropic', json: true });

    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('INCOMPLETE_FINAL_REVIEW');
    expect((envelope['nextActions'] as string[]).join('\n')).toContain('not valid JSON');
    expect(process.exitCode).toBe(1);
  });

  it('when the service throws an unknown error, should fall back to FINAL_REVIEW_FAILED', async () => {
    // given: a bound config and a service rejecting with a plain Error
    // when: the real-provider route runs
    // then: the generic failure code and default action are returned
    const root = projectWithGoal();
    mocks.resolveConfig.mockReturnValue(BOUND_CONFIG);
    mocks.prepareFinalReview.mockRejectedValue(new Error('boom'));
    const { io, captured } = makeCapturedIo();

    await run(io, { project: root, sessionId: SID, llmProvider: 'anthropic', json: true });

    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('FINAL_REVIEW_FAILED');
    expect(String(envelope['message'])).toContain('boom');
    expect((envelope['nextActions'] as string[]).join('\n')).toContain('--llm-provider stub');
    expect(process.exitCode).toBe(1);
  });
});
