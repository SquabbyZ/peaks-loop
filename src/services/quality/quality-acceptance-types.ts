/**
 * Types for product acceptance: one requirement/acceptance criterion mapped to
 * the C01–C14 strategies, with covered / gap / not-run evidence and a plain-
 * language product summary. A not-run is never shown as covered.
 */

import type { ControlLoop, Scorecard } from './quality-types.js';

export const ACCEPTANCE_SCHEMA = 'quality-acceptance/1' as const;

export type AcceptanceStatus = 'covered' | 'gap' | 'not-run';
export type ProposedVerdict = 'accept' | 'reject' | 'not-run';
export type RecordedDecision = 'accept' | 'reject';

export type ParsedCriterion = {
  readonly id: string;
  readonly text: string;
};

export type MappedCriterion = ParsedCriterion & {
  readonly tags: readonly string[];
  readonly strategies: readonly string[];
  readonly checkId: string;
};

export type CriterionResult = {
  readonly criterion: MappedCriterion;
  readonly status: AcceptanceStatus;
  readonly evidencePaths: readonly string[];
  readonly reason: string;
  readonly nextAction: string;
};

export type AcceptanceReport = {
  readonly schemaVersion: typeof ACCEPTANCE_SCHEMA;
  readonly generatedAt: string;
  readonly releaseId: string;
  readonly stage: string;
  readonly proposedVerdict: ProposedVerdict;
  readonly decision: RecordedDecision | null;
  readonly humanConfirmationRequired: true;
  readonly criteria: readonly CriterionResult[];
  readonly verified: readonly string[];
  readonly notVerified: readonly string[];
  readonly blockingGaps: readonly string[];
  readonly nextAction: string;
  readonly productSummary: string;
  readonly scorecard: Scorecard;
  readonly controlLoop: ControlLoop;
  readonly evidencePath: string | null;
};
