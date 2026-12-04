/**
 * reviewer-distinctness.ts — the A4.4 gate that keeps the third-party
 * reviewer's model family away from the RD/karpathy family, and the
 * provenance annotation that records absent context sources.
 *
 * The check runs in the production path (reviewer-service's `runReviewer`),
 * not only in diagnostics: a same-family verdict is refused before it can be
 * written as a green-looking artifact.
 */
import { deriveModelFamily } from './model-family.js';
import type { ReviewerConfig } from './reviewer-config.js';
import type {
  ReviewerContextMeta,
  ReviewerDistinctness,
  ReviewerEnvelope,
  ReviewerRunInput
} from './reviewer-types.js';

/**
 * The `requireDistinctModelFamily` verdict, over three inputs per side: a
 * real family, an empty family, or a SKIP. Either side may be missing a
 * family, and "not comparable" must NOT be reported as "distinct" — that
 * would let a skip satisfy a distinctness gate. Returns true only when both
 * families are present and differ.
 */
export function distinctFromKarpathy(thirdPartyFamily: string, karpathyFamily: string): boolean {
  if (thirdPartyFamily === 'skipped' || thirdPartyFamily === '') return false;
  if (karpathyFamily === 'skipped' || karpathyFamily === '') return false;
  return thirdPartyFamily !== karpathyFamily;
}

export type DistinctnessVerdict = {
  status: ReviewerDistinctness;
  rdFamily: string;
};

/**
 * Resolve the RD-side family: the karpathy review's declared family first,
 * then `reviewer.rdProviderName` resolved against the configured providers.
 * An empty answer means "not comparable", not "distinct".
 */
function resolveRdFamily(config: ReviewerConfig, input: ReviewerRunInput): string {
  const fromContext = input.contextMeta?.karpathyFamily ?? '';
  if (fromContext.length > 0) return fromContext;
  if (config.rdProviderName === null) return '';
  const provider = config.providers.find((entry) => entry.name === config.rdProviderName);
  return provider === undefined ? '' : deriveModelFamily(provider.model).modelFamily;
}

export function evaluateDistinctness(
  config: ReviewerConfig,
  reviewerFamily: string,
  input: ReviewerRunInput
): DistinctnessVerdict {
  const rdFamily = resolveRdFamily(config, input);
  if (!config.requireDistinctModelFamily) return { status: 'not-checked', rdFamily };
  if (rdFamily === '' || rdFamily === 'skipped' || rdFamily === 'unknown-empty') {
    return { status: 'not-checked', rdFamily };
  }
  return {
    status: distinctFromKarpathy(reviewerFamily, rdFamily) ? 'distinct' : 'same-family-refused',
    rdFamily
  };
}

/**
 * Record absent context sources on the envelope's reason. A missing request
 * doc or diff is a warning about the evidence, not a failed run, so it rides
 * on the reason string (the envelope schema is closed) instead of throwing.
 */
export function appendContextAbsences(
  envelope: ReviewerEnvelope,
  contextMeta: ReviewerContextMeta | undefined
): ReviewerEnvelope {
  const absent = contextMeta?.absent ?? [];
  if (absent.length === 0) return envelope;
  return { ...envelope, reason: `${envelope.reason} | context absent: ${absent.join('; ')}` };
}
