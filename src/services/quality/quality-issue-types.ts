/**
 * Types for the issue-export slice: a finding becomes a six-question defect
 * draft, an authorized Feishu write, or a role handoff. The draft never changes
 * the deterministic finding verdict, and every hypothesis stays marked.
 */

export const ISSUE_DRAFT_SCHEMA = 'quality-issue-draft/1' as const;

export type IssueRole = 'developer' | 'tester' | 'product' | 'designer' | 'ops';
export type IssueClass = 'code' | 'design' | 'product' | 'tester' | 'ops';
export type IssueSeverity = 'critical' | 'high' | 'medium' | 'low';
export type ChainStage = 'frontend' | 'api' | 'service' | 'db' | 'cache';

/** The full chain, front to back. Every draft places itself on it. */
export const ISSUE_CHAIN: readonly ChainStage[] = ['frontend', 'api', 'service', 'db', 'cache'];

export type DefectHypothesis = {
  readonly statement: string;
  /** Always `hypothesis`: an LLM guess never becomes a deterministic fact. */
  readonly kind: 'hypothesis';
  readonly verification: string;
};

export type DefectAnalysis = {
  readonly whatHappened: string;
  readonly facts: readonly string[];
  readonly inferences: readonly string[];
  readonly hypotheses: readonly DefectHypothesis[];
  readonly verifyNext: readonly string[];
  readonly chain: readonly ChainStage[];
  readonly locatedAt: readonly ChainStage[];
  readonly fixScope: string;
  readonly prevention: string;
  readonly closureConditions: readonly string[];
  /** Read-only, parameterized, and never executed by this project. */
  readonly sqlSuggestions: readonly string[];
};

export type IssueLocation = {
  readonly route: string | null;
  readonly api: string | null;
  readonly file: string | null;
  readonly line: number | null;
};

export type IssueDraft = {
  readonly schemaVersion: typeof ISSUE_DRAFT_SCHEMA;
  readonly fingerprint: string;
  readonly title: string;
  readonly severity: IssueSeverity;
  readonly role: IssueRole;
  readonly issueClass: IssueClass;
  readonly defectAnalysis: DefectAnalysis;
  readonly reproSteps: readonly string[];
  readonly expected: string;
  readonly actual: string;
  readonly evidencePaths: readonly string[];
  readonly impact: string;
  readonly location: IssueLocation;
  readonly environment: { readonly buildId: string | null; readonly environment: string };
  readonly screenshots: readonly string[];
  readonly createdAt: string;
};

export type IssueFinding = {
  readonly checkId: string;
  readonly ruleId: string;
  readonly severity: 'error' | 'warning';
  readonly route?: string | null;
  readonly api?: string | null;
  readonly sourceFile?: string | null;
  readonly line?: number | null;
  readonly message: string;
  readonly hitValue?: string | null;
  readonly suggestion?: string | null;
  /** A caller-supplied candidate; kept only when read-only and parameterized. */
  readonly sqlSuggestion?: string | null;
};

export type IssueDraftInput = {
  readonly finding: IssueFinding;
  readonly role: IssueRole;
  readonly releaseId: string;
  readonly buildId: string | null;
  readonly environment: string;
  readonly evidencePaths: readonly string[];
  readonly screenshots?: readonly string[];
  readonly now: string;
};

export type FeishuConfig = {
  readonly boardId: string;
  readonly tableId: string;
  /** The ENV VAR NAME only; the token value is never stored. */
  readonly tokenEnv: string;
  readonly fieldMapping: Readonly<Record<string, string>>;
  readonly scopes: readonly IssueClass[];
};

export type FeishuAuthorization = {
  readonly boardId: string;
  readonly scopes: readonly IssueClass[];
  readonly expiresAt: string;
  readonly approvedBy: string;
  readonly approvedAt: string;
};

export type FeishuWriteRequest = {
  readonly url: string;
  readonly token: string;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly idempotencyKey: string;
};

export type FeishuTransport = (request: FeishuWriteRequest) => Promise<{ recordId: string }>;

export type PublishStatus = 'published' | 'duplicate' | 'draft-only' | 'retry-queued';

export type PublishResult = {
  readonly status: PublishStatus;
  readonly reasonCode: string;
  readonly message: string;
  readonly recordId: string | null;
  readonly outboxPath: string | null;
};

export type IssueRoute = {
  readonly role: IssueRole;
  readonly kind: 'developer' | 'non-developer';
  readonly handoff: 'pick-lane' | 'register';
  readonly choices: readonly string[];
  readonly autoFix: false;
  readonly nextAction: string;
};
