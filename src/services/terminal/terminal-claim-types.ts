// Shapes and limits of the terminal mutual-exclusion claim store, kept apart
// from the store so both files stay under the source line cap.
export const TERMINAL_CLAIMS_DIR = 'terminal-claims';
// eslint-disable-next-line no-magic-numbers -- 30-minute default claim lifetime, in seconds
export const DEFAULT_CLAIM_TTL_SECONDS = 1800;
// eslint-disable-next-line no-magic-numbers -- 7-day maximum claim lifetime, in seconds
export const MAX_CLAIM_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface TerminalHolder {
  readonly terminalId: string;
  readonly callerId: string | null;
  readonly sessionId: string | null;
  readonly pid: number;
}

export interface TerminalClaim {
  readonly schemaVersion: 1;
  readonly key: string;
  readonly holder: TerminalHolder;
  readonly claimedAt: string;
  readonly renewedAt: string;
  readonly expiresAt: string;
  readonly takenOverFrom?: TerminalHolder;
}

export interface TerminalClaimView extends TerminalClaim {
  readonly expired: boolean;
  readonly remainingMs: number;
}

export type ClaimOutcome = 'claimed' | 'renewed' | 'took-over';

export type ClaimErrorCode =
  'CONFLICT' | 'CORRUPT' | 'INVALID_KEY' | 'INVALID_TTL' | 'NOT_FOUND' | 'NOT_HELD';

export type ClaimResult =
  | { readonly ok: true; readonly claim: TerminalClaim; readonly outcome: ClaimOutcome }
  | {
      readonly ok: false;
      readonly code: ClaimErrorCode;
      readonly message: string;
      readonly path: string;
      readonly existing?: TerminalClaim;
    };

export type ReleaseResult =
  | { readonly ok: true; readonly key: string; readonly released: true }
  | {
      readonly ok: false;
      readonly code: ClaimErrorCode;
      readonly message: string;
      readonly path: string;
      readonly existing?: TerminalClaim;
    };

export interface ClaimListView {
  readonly claims: readonly TerminalClaimView[];
  readonly warnings: readonly string[];
}
