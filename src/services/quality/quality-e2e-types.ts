/**
 * Types for the intent-driven E2E check (MVU 6): named suites that run through
 * the pinned `e2e` runner, default to replaying recorded steps with no model
 * call, and keep a live-AI or healed step as supplemental evidence only. The
 * runner is injected so a test can prove which mode it asked for without
 * spawning a browser or a model.
 */

export type E2eSuiteMode = 'replay' | 'live';

export type QualityE2eSuite = {
  readonly name: string;
  readonly file: string;
  readonly mode: E2eSuiteMode;
  readonly timeoutMs: number;
};

export type QualityE2eConfig = {
  readonly suites: readonly QualityE2eSuite[];
  readonly allowLiveAi: boolean;
  readonly baseUrlEnv: string | null;
};

/** How the replay cache took part in one agent step, as the report keeps it. */
export type E2eCacheMode = 'self-finalized' | 'agent-concluded' | 'missed' | 'unknown';

/** One step that ran live or handed its replay to the model. */
export type E2eHealedStep = {
  readonly test: string;
  readonly step: string;
  readonly cacheMode: E2eCacheMode;
  readonly reason: string | null;
  readonly replayedActions: number;
  readonly totalActions: number;
  readonly model: string | null;
};

export type E2eSuiteMeasurement = {
  readonly name: string;
  readonly file: string;
  readonly mode: E2eSuiteMode;
  readonly selected: number;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  /** Passed results whose steps all replayed with zero model calls. */
  readonly deterministicPassed: number;
  readonly healedSteps: readonly E2eHealedStep[];
  readonly modelCalls: number;
  /** True when the suite ran live or healed a step; never a clean deterministic pass. */
  readonly supplemental: boolean;
  readonly runStatus: string;
};

export type E2eMeasurements = {
  readonly suites: readonly E2eSuiteMeasurement[];
  readonly allowLiveAi: boolean;
};

export type E2eSuiteRun = {
  readonly exitCode: number | null;
  /** The parsed report-1 document, or null when none was written or it was unparseable. */
  readonly report: unknown;
  /** True when the runner wrote a report at all, so null can mean "unparseable" rather than "absent". */
  readonly reportFound: boolean;
  /** A redacted failure snippet, never a full transcript and never a secret. */
  readonly error: string | null;
};

export type E2eSuiteRunner = (input: {
  readonly projectRoot: string;
  readonly binPath: string;
  readonly file: string;
  readonly mode: E2eSuiteMode;
  readonly timeoutMs: number;
}) => Promise<E2eSuiteRun>;

/** The resolved e2e bin, or the reason it is unavailable. */
export type E2eToolState =
  { readonly ok: true; readonly path: string } | { readonly ok: false; readonly reason: string };
