/**
 * Public types for the workflow skip service. Extracted from
 * `workflow-skip-service.ts` so that module stays under the 300 raw-line cap.
 */

import type { RequestType } from '../artifacts/artifact-prerequisites.js';

export type CallerKind = 'human' | 'llm' | 'script';

export type SkipArgs = {
  /** Request id this skip applies to. */
  rid: string;
  /** Comma-separated gate names from the CLI; parsed to string[]. */
  gatesRaw: string;
  /** Required, free-text justification. */
  reason: string;
  /** Optional. When set, the apply is previewed but no state is written. */
  dryRun?: boolean;
  /** Required for script callers (see Rule 3). */
  iHaveReviewed?: boolean;
  /** Caller kind, derived from $PEAKS_CALLER_ID by the CLI. When omitted,
   *  defaults to 'human' (the CLI's normal terminal path). */
  callerKind?: CallerKind;
};

export type CanSkipVerdict =
  | { allowed: true; reason: null; sliceType: RequestType; callerKind: CallerKind }
  | { allowed: false; reason: string; sliceType?: RequestType };

export type ApplySkipResult =
  | {
      applied: true;
      idempotent: false;
      skippedGates: string[];
      rid: string;
      persistedTo: string;
      sliceType: RequestType;
    }
  | {
      applied: false;
      idempotent: true;
      skippedGates: string[];
      rid: string;
      persistedTo: string | null;
      sliceType: RequestType;
    }
  | {
      applied: false;
      idempotent: false;
      skippedGates: string[];
      rid: string;
      persistedTo: string | null;
      sliceType?: RequestType;
      reason: string;
    };

export type SkipPreflight =
  | { readonly ok: true; readonly gates: string[]; readonly callerKind: CallerKind }
  | { readonly ok: false; readonly verdict: CanSkipVerdict };

export type SliceTypeResult =
  | { readonly ok: true; readonly sliceType: RequestType }
  | { readonly ok: false; readonly verdict: CanSkipVerdict };
