/**
 * Shared types for the quality-lane release gate.
 *
 * The judgement path is deterministic: every function that decides pass / fail /
 * not-run reads files and compares values. No model is consulted here, and no
 * LLM-produced text can change a verdict.
 */

import type { QualityTestCaseConfig, TestCaseSummary } from './quality-testcase-types.js';
import type { DesignSummary, QualityDesignConfig } from './quality-design-types.js';
import type { QualityE2eConfig } from './quality-e2e-types.js';
import type { QualityAiEvalConfig } from './quality-ai-eval-types.js';
import type { QualityLoadConfig } from './quality-load-types.js';
import type { QualitySideEffectsConfig } from './quality-side-effects-types.js';
import type { QualityCliConfig } from './quality-cli-types.js';
import type {
  MeasurementSummary,
  QualityApiLatencyConfig,
  QualityContractConfig,
  QualityWebPerfConfig
} from './quality-measurement-types.js';
import type { StyleSummary } from './quality-style-types.js';

export const QUALITY_SCHEMA_VERSION = 1 as const;
export const QUALITY_CHECK_VERSION = 1 as const;
export const QUALITY_TOOL_VERSION = 'peaks-quality/1.0.0';
export const QUALITY_ROUTE_CHECK_ID = 'routes' as const;
export const QUALITY_GATE_DEFAULT_STAGE = 'pre-release' as const;

export type QualityStatus = 'pass' | 'fail' | 'not-run' | 'error';
export type QualityStage = 'build' | 'pre-release';
export type RouteDecisionKind = 'production' | 'in-test' | 'blocked' | 'unknown';
export type GateStatus = 'pass' | 'fail' | 'blocked';
export type GateCheckStatus = 'pass' | 'fail' | 'waived' | 'blocked';
export type RequirementStatus = 'accepted' | 'unaccepted';
export type BugStatus = 'open' | 'verified' | 'closed';
export type TicketRecord = {
  readonly id: string;
  readonly status: RequirementStatus | BugStatus;
  readonly routes: readonly string[];
  readonly apis: readonly string[];
  readonly updatedAt: string | null;
};
export type RequirementTicket = {
  readonly id: string;
  readonly status: RequirementStatus;
  readonly routes: readonly string[];
  readonly apis: readonly string[];
  readonly updatedAt: string | null;
};

export type BugTicket = {
  readonly id: string;
  readonly status: BugStatus;
  readonly routes: readonly string[];
  readonly apis: readonly string[];
  readonly updatedAt: string | null;
};

export type ReleaseDiff = {
  readonly newRoutes: readonly string[];
  readonly changedRoutes: readonly string[];
  readonly newApis: readonly string[];
  readonly changedApis: readonly string[];
};

export type RouteDecision = {
  readonly route: string;
  readonly decision: RouteDecisionKind;
  readonly basis: string;
  readonly ticketIds: readonly string[];
  readonly sourceFile: string | null;
  readonly line: number | null;
};

export type SourceProvenance = {
  readonly source: string;
  readonly kind: string;
  readonly path: string;
  readonly hash: string;
};

export type ReleaseScope = {
  readonly schemaVersion: typeof QUALITY_SCHEMA_VERSION;
  readonly releaseId: string;
  readonly baseCommit: string;
  readonly headCommit: string;
  readonly requirementTickets: readonly RequirementTicket[];
  readonly bugTickets: readonly BugTicket[];
  readonly diff: ReleaseDiff;
  readonly routeDecisions: readonly RouteDecision[];
  readonly sourceProvenance: readonly SourceProvenance[];
  readonly confirmedBy: string | null;
  readonly confirmedAt: string | null;
  readonly frozenBy: string | null;
  readonly frozenAt: string | null;
  readonly scopeHash: string | null;
};

export type ManifestRoute = {
  readonly route: string;
  readonly sourceFile: string;
  readonly line: number;
};

export type ManifestApi = {
  readonly method: string;
  readonly path: string;
  readonly sourceFile: string;
  readonly line: number;
};

export type BuildManifest = {
  readonly buildId: string;
  readonly commit: string;
  readonly routes: readonly ManifestRoute[];
  readonly apis: readonly ManifestApi[];
};

export type PlainLanguage = {
  readonly what: string;
  readonly why: string;
  readonly how: string;
};

export type ScoreDimension = {
  readonly dimension: string;
  readonly score: number;
  readonly weight: number;
  readonly evidence: string;
};

export type Scorecard = {
  readonly total: number;
  readonly dimensions: readonly ScoreDimension[];
};

export type ControlLoop = {
  readonly feedbackSource: string;
  readonly stability: string;
  readonly observability: string;
  readonly controllability: string;
};

export type QualityFinding = {
  readonly checkId: string;
  readonly ruleId: string;
  readonly severity: 'error' | 'warning';
  readonly route: string | null;
  readonly sourceFile: string | null;
  readonly line: number | null;
  readonly column: number | null;
  readonly ticketId: string | null;
  readonly ticketStatus: string | null;
  readonly hitValue: string | null;
  readonly suggestion: string | null;
  readonly message: string;
  readonly plainLanguage: PlainLanguage;
};

// prettier-ignore
export type QualityCheckKind = 'routes' | 'style' | 'testcases' | 'api-latency' | 'web-perf' | 'contract' | 'design' | 'load' | 'e2e' | 'ai-eval' | 'side-effects' | 'cli';

export type QualityCheckReport = {
  readonly checkId: string;
  readonly version: number;
  readonly kind: QualityCheckKind;
  readonly stage: QualityStage;
  readonly status: QualityStatus;
  readonly releaseId: string;
  readonly scopeHash: string | null;
  readonly allowlistHash: string | null;
  readonly findings: readonly QualityFinding[] | null;
  readonly warnings: readonly string[];
  readonly previewUrl: string | null;
  readonly previewRoutes: readonly string[] | null;
  readonly httpStatus: number | null;
  readonly domPath: string | null;
  readonly style: StyleSummary | null;
  readonly testCases: TestCaseSummary | null;
  readonly measurements: MeasurementSummary | null;
  readonly design: DesignSummary | null;
  readonly evidencePath: string | null;
  readonly evidenceHash: string | null;
  readonly resultHash: string | null;
  readonly reasonCode: string | null;
  readonly scorecard: Scorecard | null;
  readonly controlLoop: ControlLoop;
  readonly toolVersion: string;
  readonly startedAt: string;
  readonly finishedAt: string;
};

export type QualityLedgerRecord = {
  readonly releaseId: string;
  readonly checkId: string;
  readonly version: number;
  readonly requirementId: string;
  readonly commit: string;
  readonly buildId: string;
  readonly stage: QualityStage;
  readonly status: QualityStatus;
  readonly evidencePath: string | null;
  readonly evidenceHash: string | null;
  readonly toolVersion: string;
  readonly scopeHash: string | null;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly owner: string;
};

export type QualityLedgerEntry = {
  readonly seq: number;
  readonly prevHash: string;
  readonly record: QualityLedgerRecord;
  readonly hash: string;
};

export type QualityWaiver = {
  readonly checkId: string;
  readonly owner: string;
  readonly reason: string;
  readonly approvedBy: string;
  readonly approvedAt: string;
  readonly expiresAt: string;
};

export type QualityStyleConfig = {
  readonly componentDirs: readonly string[];
  readonly styleDirs: readonly string[];
  readonly pageStyleDirs: readonly string[];
  readonly includePageStyles: boolean;
  readonly tokenFiles: readonly string[];
  readonly allowlistPath: string;
};

export type QualityConfig = {
  readonly version: number;
  readonly scopePath: string;
  readonly buildManifestPath: string;
  readonly baseManifestPath: string | null;
  readonly requirementsPath: string | null;
  readonly bugsPath: string | null;
  readonly previewUrl: string | null;
  readonly previewManifestPath: string;
  readonly requiredChecks: readonly string[];
  readonly freshnessHours: number;
  readonly maxTicketAgeHours: number;
  readonly waivers: readonly QualityWaiver[];
  readonly style: QualityStyleConfig;
  readonly testCases: QualityTestCaseConfig;
  readonly apiLatency: QualityApiLatencyConfig;
  readonly webPerf: QualityWebPerfConfig;
  readonly contract: QualityContractConfig;
  readonly design: QualityDesignConfig;
  readonly load: QualityLoadConfig;
  readonly e2e: QualityE2eConfig;
  readonly aiEval: QualityAiEvalConfig;
  readonly sideEffects: QualitySideEffectsConfig;
  readonly cli: QualityCliConfig;
};
export type GateCheckResult = {
  readonly checkId: string;
  readonly status: GateCheckStatus;
  readonly recordHash: string | null;
  readonly evidencePath: string | null;
  readonly waivedBy: string | null;
  readonly message: string;
};

export type GateReport = {
  readonly releaseId: string;
  readonly stage: string;
  readonly status: GateStatus;
  readonly scopeHash: string | null;
  readonly checks: readonly GateCheckResult[];
  readonly findings: readonly QualityFinding[];
  readonly gatePath: string | null;
  readonly scorecard: Scorecard;
  readonly controlLoop: ControlLoop;
  readonly toolVersion: string;
  readonly startedAt: string;
  readonly finishedAt: string;
};

/**
 * A refusal the verdict path can name. Exit status is 2 (not-run) for every
 * code unless the caller decides otherwise: a missing input is never a pass.
 */
export class QualityInputError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'QualityInputError';
    this.code = code;
  }
}
