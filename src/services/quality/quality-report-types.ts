/**
 * Shared report-contract and aggregate-report types for the feedback layer.
 * The check reports keep their own fields; these types only describe the
 * roll-up and the role-aware view.
 */

import type {
  ControlLoop,
  GateStatus,
  QualityFinding,
  ScoreDimension,
  Scorecard
} from './quality-types.js';

export type ReportRole = 'developer' | 'tester' | 'product' | 'designer';

export type ContractProblem = {
  readonly field: string;
  readonly message: string;
};

export type AggregateCheckStatus = 'pass' | 'fail' | 'waived' | 'not-run' | 'blocked' | 'missing';

export type AggregateCheck = {
  readonly checkId: string;
  readonly required: boolean;
  readonly status: AggregateCheckStatus;
  readonly total: number | null;
  readonly dimensions: readonly ScoreDimension[];
  readonly evidencePath: string | null;
  readonly message: string;
};

export type RoleSummaries = Record<ReportRole, string>;

export type AggregateReport = {
  readonly releaseId: string;
  readonly stage: string;
  readonly status: GateStatus;
  readonly exitCode: 0 | 1 | 2;
  readonly checks: readonly AggregateCheck[];
  readonly scorecard: Scorecard;
  readonly findings: readonly QualityFinding[];
  readonly controlLoop: ControlLoop;
  readonly roles: RoleSummaries;
  readonly summary: string;
  readonly evidencePaths: readonly string[];
  readonly evidencePath: string | null;
  readonly evidenceHash: string | null;
  readonly resultHash: string;
  readonly toolVersion: string;
  readonly startedAt: string;
  readonly finishedAt: string;
};
