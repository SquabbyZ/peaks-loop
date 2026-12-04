/**
 * reviewer-run-outcomes.ts — the value shapes `runReviewer` returns when no
 * real verdict reaches the caller: an unusable config, a provider failure, a
 * non-conforming reply, or the A4.4 same-family refusal.
 *
 * Kept out of reviewer-service.ts so the orchestrator stays under the 300-line
 * cap. A skip is never a pass: every builder here returns passed=false with a
 * gateAction of warn unless a later validated verdict replaces it.
 */
import {
  loadReviewerConfig,
  type ReviewerConfig,
  type ReviewerConfigStatus,
  type ReviewerProviderConfig
} from './reviewer-config.js';
import type { SelectionState } from './selection-strategies.js';
import {
  buildInvalidReplyEnvelope,
  buildProviderErrorEnvelope,
  buildSameFamilyEnvelope,
  buildSkippedEnvelope
} from './reviewer-envelopes.js';
import { appendContextAbsences, type DistinctnessVerdict } from './reviewer-distinctness.js';
import type {
  ReviewerContextMeta,
  ReviewerDistinctness,
  ReviewerEnvelope,
  ReviewerRunInput,
  ReviewerRunOutput
} from './reviewer-types.js';

type OkOutput = Extract<ReviewerRunOutput, { ok: true }>;
type FailOutput = Extract<ReviewerRunOutput, { ok: false }>;

function skipReason(status: Extract<ReviewerConfigStatus, { ok: false }>): string {
  return status.reason === 'insufficient-providers'
    ? `skipped: insufficient-providers (${status.providerCount} valid, >=${status.requiredProviders} required; fallbackOnError=skip)`
    : 'skipped: no-reviewer-config (fallbackOnError=skip)';
}

/** The loaded config, or the refusal envelope an unusable config produces. */
export function unwrapConfig(input: ReviewerRunInput): ReviewerConfig | FailOutput {
  const status = loadReviewerConfig(
    input.configPath !== undefined ? { path: input.configPath } : {}
  );
  if (!status.ok) {
    return {
      ok: false,
      reason: status.reason,
      envelope: appendContextAbsences(buildSkippedEnvelope(skipReason(status)), input.contextMeta),
      ...(input.contextMeta !== undefined ? { contextMeta: input.contextMeta } : {})
    };
  }
  return status.config;
}

/** The fields every ok:true verdict carries alongside its envelope. */
export function runExtras(
  input: ReviewerRunInput,
  distinctness: ReviewerDistinctness
): { distinctness: ReviewerDistinctness; contextMeta?: ReviewerContextMeta } {
  return {
    distinctness,
    ...(input.contextMeta !== undefined ? { contextMeta: input.contextMeta } : {})
  };
}

export type SameFamilyInput = {
  config: ReviewerConfig;
  input: ReviewerRunInput;
  provider: ReviewerProviderConfig;
  envelope: ReviewerEnvelope;
  verdict: DistinctnessVerdict;
  nextState: SelectionState;
};

/**
 * A4.4 in the production path: a verdict from the RD/karpathy family is not a
 * second opinion. With fallbackOnError=error it throws; otherwise it is a
 * refusal envelope (passed false + warn) that --write refuses to persist.
 */
export function sameFamilyOutput(args: SameFamilyInput): OkOutput {
  const { config, input, provider, envelope, verdict, nextState } = args;
  if (config.fallbackOnError === 'error') {
    throw new Error(
      `peaks-reviewer: modelFamily "${envelope.modelFamily}" equals the RD/karpathy family "${verdict.rdFamily}"; requireDistinctModelFamily=true`
    );
  }
  return {
    ok: true,
    skipped: true,
    envelope: appendContextAbsences(
      buildSameFamilyEnvelope(provider, envelope.modelFamily, verdict.rdFamily),
      input.contextMeta
    ),
    nextState,
    ...runExtras(input, verdict.status)
  };
}

export type ProviderFailure = {
  config: ReviewerConfig;
  input: ReviewerRunInput;
  provider: ReviewerProviderConfig;
  error: string;
  nextState: SelectionState;
};

export function providerFailureOutput(failure: ProviderFailure): OkOutput {
  const { config, input, provider, error, nextState } = failure;
  if (config.fallbackOnError === 'error') throw new Error(`peaks-reviewer: ${error}`);
  return {
    ok: true,
    skipped: true,
    envelope: appendContextAbsences(buildProviderErrorEnvelope(provider, error), input.contextMeta),
    nextState,
    ...runExtras(input, 'not-checked')
  };
}

export function invalidReplyOutput(
  input: ReviewerRunInput,
  provider: ReviewerProviderConfig,
  nextState: SelectionState
): OkOutput {
  return {
    ok: true,
    skipped: true,
    envelope: appendContextAbsences(buildInvalidReplyEnvelope(provider), input.contextMeta),
    nextState,
    ...runExtras(input, 'not-checked')
  };
}
