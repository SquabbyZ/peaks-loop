// src/services/exec/exec-types.ts
//
// Shared contracts for `peaks exec`: a normalized plan produced by the Node
// CLI and the report emitted by either the Go runner or the Node fallback.

export const EXEC_SCHEMA_VERSION = 1 as const;
export const EXEC_DEFAULT_TIMEOUT_MS = 600_000;
export const EXEC_MAX_JOBS = 32;
export const EXEC_MAX_TASKS = 256;
export const EXEC_LOG_FILE_EXT = '.log';
export const EXEC_UNBOUND_SESSION_ID = 'unbound';

export type ExecRunnerPreference = 'auto' | 'go' | 'node';
export type ExecRunnerUsed = 'go' | 'node';
export type ExecTaskStatus = 'pass' | 'fail' | 'timeout' | 'error' | 'cancelled';
export type ExecReportStatus = 'pass' | 'fail';

export type ExecTaskPlan = {
  readonly id: string;
  readonly cwd: string;
  readonly argv: readonly string[];
  readonly timeoutMs: number;
  readonly serialGroup?: string;
  readonly env?: Readonly<Record<string, string>>;
  /** Exact Windows command line used only for `.cmd`/`.bat` shim wrappers. */
  readonly windowsCmdLine?: string;
};

export type ExecPlan = {
  readonly schemaVersion: typeof EXEC_SCHEMA_VERSION;
  readonly runId: string;
  readonly jobs: number;
  readonly outDir: string;
  readonly tasks: readonly ExecTaskPlan[];
};

export type ExecTaskResult = {
  readonly id: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly status: ExecTaskStatus;
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly durationMs: number;
  readonly stdoutBytes: number;
  readonly stderrBytes: number;
  readonly stdoutPath: string;
  readonly stderrPath: string;
  readonly error?: string;
};

export type ExecSummary = {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly timedOut: number;
  readonly errored: number;
  readonly cancelled: number;
};

export type ExecReport = {
  readonly schemaVersion: typeof EXEC_SCHEMA_VERSION;
  readonly runId: string;
  readonly runner: ExecRunnerUsed;
  readonly jobs: number;
  readonly status: ExecReportStatus;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly durationMs: number;
  readonly outDir: string;
  readonly planPath: string;
  readonly summary: ExecSummary;
  readonly tasks: readonly ExecTaskResult[];
};

export type ExecManifest = {
  readonly schemaVersion: typeof EXEC_SCHEMA_VERSION;
  readonly jobs?: number;
  readonly tasks: readonly ExecTaskPlan[];
};

export class ExecInputError extends Error {
  readonly code: string;
  readonly nextActions?: readonly string[];

  constructor(code: string, message: string, nextActions?: readonly string[]) {
    super(message);
    this.name = 'ExecInputError';
    this.code = code;
    if (nextActions !== undefined && nextActions.length > 0) this.nextActions = nextActions;
  }
}

export class ExecRunnerError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ExecRunnerError';
    this.code = code;
  }
}
