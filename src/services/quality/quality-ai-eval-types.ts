/**
 * Types for the AI capability evaluation check (MVU 16): named targets that are
 * sampled several times, scored against an explicit predicate rubric, and
 * reported as a distribution with reasons instead of a single red/green. The
 * rubric is deterministic; no model judges here.
 */

export type AiEvalPredicateKind = 'contains' | 'regex' | 'jsonPath' | 'maxLatencyMs';

/** One rubric predicate. `value` is the substring/regex source/ms bound; `path`/`expected` belong to jsonPath. */
export type AiEvalPredicate = {
  readonly id: string;
  readonly kind: AiEvalPredicateKind;
  readonly value: string | number | null;
  readonly path: string | null;
  readonly expected: string | null;
};

/**
 * A request header. A secret-bearing header reads its value from an environment
 * variable (`env`); a non-secret header may carry a literal `value`. Exactly
 * one of the two is set.
 */
export type AiEvalHeader = {
  readonly name: string;
  readonly env: string | null;
  readonly value: string | null;
};

export type AiEvalRequest = {
  readonly urlEnv: string;
  readonly method: string;
  readonly body: string | null;
  readonly headers: readonly AiEvalHeader[];
};

export type AiEvalTarget = {
  readonly name: string;
  readonly request: AiEvalRequest;
  readonly samples: number;
  readonly timeoutMs: number;
  readonly rubric: readonly AiEvalPredicate[];
  readonly minPassRate: number;
};

export type QualityAiEvalConfig = {
  readonly allowLive: boolean;
  /** A project-relative directory for records, or null to use the session quality dir. */
  readonly recordDir: string | null;
  readonly targets: readonly AiEvalTarget[];
};

export type AiEvalPredicateScore = {
  readonly predicateId: string;
  readonly kind: AiEvalPredicateKind;
  readonly passed: boolean;
  readonly reason: string;
};

/**
 * One sampled HTTP response: the raw (unredacted) body within the read cap and
 * its predicate scores. Redaction happens on the evidence/record path, never
 * before scoring.
 */
export type AiEvalSample = {
  readonly index: number;
  readonly status: number;
  readonly latencyMs: number;
  readonly body: string;
  readonly scores: readonly AiEvalPredicateScore[];
  readonly passed: boolean;
};

/** A sample as it appears in the measurement summary: no body, so evidence stays small. */
export type AiEvalSampleOutcome = {
  readonly index: number;
  readonly status: number;
  readonly latencyMs: number;
  readonly scores: readonly AiEvalPredicateScore[];
  readonly passed: boolean;
};

export type AiEvalTargetMeasurement = {
  readonly name: string;
  readonly urlEnv: string;
  readonly method: string;
  readonly samples: number;
  readonly passedSamples: number;
  readonly passRate: number;
  readonly meanScore: number;
  readonly variance: number;
  readonly stdDev: number;
  readonly minPassRate: number;
  readonly thresholdMet: boolean;
  readonly outcomes: readonly AiEvalSampleOutcome[];
};

export type AiEvalMeasurements = {
  readonly allowLive: boolean;
  readonly replay: boolean;
  readonly recordPath: string | null;
  readonly targets: readonly AiEvalTargetMeasurement[];
};

/** One record target keeps the redacted bodies and the config identity replay checks. */
export type AiEvalRecordTarget = {
  readonly name: string;
  readonly urlEnv: string;
  readonly method: string;
  readonly redactedUrl: string;
  readonly minPassRate: number;
  readonly rubricHash: string;
  readonly samples: readonly AiEvalRawSample[];
};

export type AiEvalRecord = {
  readonly version: number;
  readonly releaseId: string;
  readonly recordedAt: string;
  readonly targets: readonly AiEvalRecordTarget[];
};

/** The HTTP seam, injected so a test can prove replay makes no call. */
export type AiEvalFetcher = (input: {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: string | null;
  readonly timeoutMs: number;
}) => Promise<{ readonly status: number; readonly text: string; readonly tooLarge: boolean }>;

export type AiEvalRawSample = {
  readonly index: number;
  readonly status: number;
  readonly latencyMs: number;
  readonly body: string;
};
