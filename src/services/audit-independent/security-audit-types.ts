// Shared types for the independent security-audit service.

export type SecurityAuditDetectState =
  | 'ready'
  | 'handoff-missing'
  | 'template-missing'
  | 'dispatch-failed'
  | 'envelope-malformed'
  | 'declaration-missing';

export interface SecurityAuditDetectResult {
  readonly state: SecurityAuditDetectState;
  readonly handoffPresent: boolean;
  readonly templatePresent: boolean;
  readonly warnings: readonly string[];
  readonly nextActions: readonly string[];
}

export type SecurityAuditVerdict = 'pass' | 'warn' | 'block';

export interface SecurityAuditViolation {
  readonly dimension: string;
  readonly severity: 'CRITICAL' | 'HIGH' | 'MED' | 'LOW';
  readonly file: string;
  readonly line: number;
  readonly hint: string;
}

export interface SecurityAuditEnvelope {
  readonly verdict: SecurityAuditVerdict;
  readonly violations: ReadonlyArray<SecurityAuditViolation>;
  readonly summary: string;
}
