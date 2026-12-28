/**
 * Types for the single-handoff document store.
 *
 * A handoff is one markdown file per request under
 * `.peaks/_runtime/<sessionId>/handoff/<rid>.md`. Each section carries its own
 * owner, status and sha256 so a later role can verify what it reads without
 * trusting the writer.
 */

/** Canonical section ids a handoff may carry. */
export const HANDOFF_SECTION_IDS = ['goal', 'plan', 'changes', 'review', 'qa', 'final'] as const;

/** One of the canonical handoff section ids. */
export type HandoffSectionId = (typeof HANDOFF_SECTION_IDS)[number];

/** Lifecycle status of one section. */
export type HandoffSectionStatus = 'draft' | 'verified' | 'failed';

/** One section of the append-only handoff. */
export interface HandoffSection {
  readonly id: string;
  readonly owner: string;
  readonly status: HandoffSectionStatus;
  /** Hex sha256 of the exact `body` string. */
  readonly sha256: string;
  readonly updatedAt: string;
  readonly body: string;
}

/** The parsed handoff document. */
export interface HandoffDocument {
  readonly version: 1;
  readonly rid: string;
  readonly sessionId: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly sections: readonly HandoffSection[];
}

/** Stable error codes returned by `verifyHandoff`. */
export type HandoffVerifyErrorCode =
  | 'HANDOFF_SECTION_MISSING'
  | 'HANDOFF_SECTION_EMPTY'
  | 'HANDOFF_SHA_MISMATCH'
  | 'HANDOFF_STATUS_NOT_VERIFIED'
  | 'HANDOFF_RID_MISMATCH';

/** One structured verification failure. */
export interface HandoffVerifyError {
  readonly code: HandoffVerifyErrorCode;
  readonly section?: string;
  readonly message: string;
  readonly expected?: string;
  readonly actual?: string;
}
