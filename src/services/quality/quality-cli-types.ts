/**
 * Types for the CLI quality check: named invocations of the project's own
 * command-line entry point, judged by exit code, separate stdout and stderr
 * streams, a JSON value in stdout and absence of control sequences. The
 * command is a declared argument array (never a shell string), stdin is
 * ignored so a prompt cannot hang the check, and output kept in evidence is
 * redacted and bounded.
 */

export type CliJsonPathExpect = {
  readonly path: string;
  readonly equals: string;
};

export type QualityCliExpect = {
  /** The expected exit code, or null to skip the exit-code comparison. */
  readonly exitCode: number | null;
  /** Substrings that must appear on stdout. */
  readonly stdoutContains: readonly string[];
  /** Substrings that must NOT appear on stdout (for example an ANSI escape). */
  readonly stdoutNotContains: readonly string[];
  /** The expected value at `path` in the parsed stdout, or null to skip it. */
  readonly stdoutJsonPath: CliJsonPathExpect | null;
  /** Substrings that must appear on stderr. */
  readonly stderrContains: readonly string[];
  /** When true, stderr must be empty (whitespace only counts as empty). */
  readonly stderrEmpty: boolean;
};

export type QualityCliCase = {
  readonly name: string;
  readonly args: readonly string[];
  readonly expect: QualityCliExpect;
};

export type QualityCliConfig = {
  /** The command prefix; `node` resolves to the running Node executable. */
  readonly command: readonly string[];
  readonly timeoutMs: number;
  readonly cases: readonly QualityCliCase[];
};

export type CliCaseStatus = 'pass' | 'fail' | 'not-run';

/** One CLI case as it appears in the measurement summary; output is redacted and bounded. */
export type CliCaseMeasurement = {
  readonly name: string;
  readonly args: readonly string[];
  readonly status: CliCaseStatus;
  readonly reasonCode: string | null;
  readonly message: string;
  readonly expected: string;
  readonly observed: string | null;
  readonly exitCode: number | null;
  readonly durationMs: number | null;
};

export type CliMeasurements = {
  readonly cases: readonly CliCaseMeasurement[];
};
