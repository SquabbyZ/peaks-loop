/**
 * Test-case check types.
 *
 * Kept apart from the shared quality types so the central module stays under
 * the source line cap; the report and config refer to these by name.
 */

export type QualityTestCaseConfig = {
  readonly threshold: number;
  readonly requireMutEvidence: boolean;
  readonly mutReportPath: string;
  readonly thresholdConfirmedBy: string | null;
  readonly thresholdConfirmedAt: string | null;
};

export type TestCaseDeduction = {
  readonly caseId: string;
  readonly dimension: string;
  readonly reason: string;
};

export type TestCaseMutEvidence = {
  readonly mutationScore: number;
  readonly weakAssertionRate: number;
  readonly path: string;
};

export type TestCaseSummary = {
  readonly cases: number;
  readonly threshold: number;
  readonly verdict: 'pass' | 'needs-supplement' | 'reject';
  readonly dimensionMinimum: number;
  readonly inputPath: string;
  readonly deductions: readonly TestCaseDeduction[];
  readonly mutEvidence: TestCaseMutEvidence | null;
};
