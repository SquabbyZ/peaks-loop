import type { OpenSpecScanOptions } from './openspec-scan-service.js';
import type {
  CapabilityCoverageMismatch,
  CapabilityMappingRow
} from './coverage-evidence-types.js';

/** Public option/result shapes and the error type for the archive verb. */

export type OpenSpecArchiveOptions = OpenSpecScanOptions & {
  apply?: boolean;
  /**
   * Skip the Pre-cond 2 (Coverage Evidence) gate even when the change declares
   * requirements. Use only when the operator has confirmed the gap is acceptable
   * for this archive operation. Default: false (gate enforced).
   */
  force?: boolean;
  /**
   * Override coverage-summary.json discovery (Fix-6B AC1.1).
   * When omitted, discovery order is:
   *   1. <projectRoot>/coverage/coverage-summary.json
   *   2. <projectRoot>/openspec/coverage-summary.json
   */
  coverageSummaryPath?: string;
  archiveDirName?: string;
};

export type CoverageRequirementRow = {
  /** Spec delta name (e.g. `quality-gates`). */
  capability: string;
  /** Requirement heading under which the row was declared. */
  requirement: string;
  /** One of `covered`, `partial`, `uncovered`. */
  status: 'covered' | 'partial' | 'uncovered';
  /** Optional test anchor — file path or test name. */
  testAnchor?: string;
  /** Source line for diagnostics. */
  line: number;
};

export type CoverageEvidence = {
  /** Rows parsed out of the `## Coverage Evidence` block in proposal.md. */
  rows: ReadonlyArray<CoverageRequirementRow>;
  /** True when a `## Coverage Evidence` block existed in the proposal. */
  present: boolean;
  /** Rows parsed out of the `## Capability Mapping` block in proposal.md. */
  capabilityRows: ReadonlyArray<CapabilityMappingRow>;
  /** Resolved coverage-summary.json absolute path (Fix-6B). */
  summaryPath?: string;
  /** Freshness status of the summary relative to change files. */
  summaryStatus: 'missing' | 'stale' | 'fresh' | 'unavailable';
  /** Per-capability validation outcome. */
  capabilityValidation: 'ok' | 'mismatch' | 'no-mapping' | 'not-enforced';
  /** Files under the change that are newer than the summary (only when stale). */
  staleFiles: ReadonlyArray<string>;
  /** Per-capability failing detail (only when mismatch). */
  mismatches: ReadonlyArray<CapabilityCoverageMismatch>;
};

export type OpenSpecArchiveResult = {
  changeId: string;
  from: string;
  to: string;
  applied: boolean;
  coverage?: CoverageEvidence;
  /** Set when `applied === true` and the gate was bypassed via `--force`. */
  coverageGateBypassed?: boolean;
  /** Set when `applied === true` and the Fix-6B mismatch gate was bypassed via `--force`. */
  coverageMismatchBypassed?: boolean;
};

export class OpenSpecArchiveError extends Error {
  constructor(
    public readonly code:
      | 'OPENSPEC_COVERAGE_GATE_FAILED'
      | 'OPENSPEC_COVERAGE_GATE_PARTIAL'
      | 'OPENSPEC_COVERAGE_EVIDENCE_MALFORMED'
      | 'OPENSPEC_COVERAGE_EVIDENCE_MISSING'
      | 'OPENSPEC_COVERAGE_EVIDENCE_STALE'
      | 'OPENSPEC_COVERAGE_EVIDENCE_MISMATCH',
    message: string,
    public readonly detail: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = 'OpenSpecArchiveError';
  }
}
