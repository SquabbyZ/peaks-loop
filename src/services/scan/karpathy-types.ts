/**
 * Public type surface for the Karpathy scan service. Re-exported by
 * `karpathy-service.ts` so the public import path is unchanged.
 */

export type KarpathyViolationKind =
  'think-before-coding' | 'simplicity-first' | 'surgical-changes' | 'goal-driven-execution';

export type KarpathyScanOptions = {
  projectRoot: string;
  /** Limit walk to the supplied review file path (default: rd/karpathy-review.md). */
  reviewFile?: string;
  /** Scope: working-tree (default) | all. working-tree emits a warning if the file is missing. */
  scope?: 'working-tree' | 'all';
};

export type KarpathyViolation = {
  kind: KarpathyViolationKind;
  line: number;
  snippet: string;
  hint: string;
};

export type KarpathyScanReport = {
  projectRoot: string;
  reviewFile: string;
  scannedAt: string;
  present: boolean;
  counts: Record<KarpathyViolationKind, number>;
  totalViolations: number;
  violations: KarpathyViolation[];
  /** Section coverage: which of the 4 guidelines has its dedicated heading in the file. */
  sectionCoverage: Record<KarpathyViolationKind, boolean>;
  /** Gate action: pass when totalViolations === 0; warn when > 0; block when file missing under 'all' scope. */
  gateAction: 'pass' | 'warn' | 'block';
  warnings: string[];
};
