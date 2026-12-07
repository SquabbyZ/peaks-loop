/**
 * perf-audit-service-types — the public detection/envelope types shared by
 * the perf-audit service and its artifact renderer.
 */

/**
 * 5-state detection result. Mirrors `SecurityAuditDetectState` and
 * the ecc-bridge `detectEcc` shape (slice 7 Group D).
 *
 *   - `ready`              — handoff + template + project all present
 *   - `handoff-missing`    — `.peaks/_runtime/<sid>/prd/handoff.md` absent
 *   - `template-missing`   — `.peaks/project-scan/perf-template.md` absent
 *   - `dispatch-failed`    — parent LLM threw before returning the audit envelope
 *   - `envelope-malformed` — parent LLM returned a value that fails `isPerfAuditEnvelope`
 */
export type PerfAuditDetectState =
  'ready' | 'handoff-missing' | 'template-missing' | 'dispatch-failed' | 'envelope-malformed';

export interface PerfAuditDetectResult {
  readonly state: PerfAuditDetectState;
  readonly handoffPresent: boolean;
  readonly templatePresent: boolean;
  readonly warnings: readonly string[];
  readonly nextActions: readonly string[];
}

export type PerfAuditVerdict = 'pass' | 'warn' | 'block';

export interface PerfAuditViolation {
  readonly dimension: string;
  readonly severity: 'CRITICAL' | 'HIGH' | 'MED' | 'LOW';
  readonly file: string;
  readonly line: number;
  readonly hint: string;
}

export interface PerfAuditEnvelope {
  readonly verdict: PerfAuditVerdict;
  readonly violations: ReadonlyArray<PerfAuditViolation>;
  readonly summary: string;
}

/**
 * Handoff frontmatter — minimal projection of peaks-prd v2.11.0 handoff
 * frontmatter. We only need sha256 for verification; the rest of the
 * handoff body is consumed by the parent LLM, not by this service.
 *
 * Symmetric to `HandoffFrontmatter` in `security-audit-service.ts`.
 * We duplicate the type (rather than share) so the two services
 * can be independently type-evolved.
 */
export interface HandoffFrontmatter {
  readonly sha256: string;
  readonly schemaVersion: number;
}
