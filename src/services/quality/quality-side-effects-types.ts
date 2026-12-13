/**
 * Types for the DB / message side-effect check (MVU 6/11): named read-only
 * probes declared in the project config. An `http` probe reads a GET/HEAD
 * endpoint; a `command` probe runs a declared argument array through an
 * existing read-only client. The check performs no write itself: a command is
 * admitted only for a known read-only client (psql, mysql, redis-cli, kcat) and
 * that client's read-only grammar, and anything else is refused before any
 * spawn. That refusal is a guard over the declared array — the real read-only
 * guarantee is the query and the credential a project declares — so a probe
 * that cannot be measured is not-run, never a pass.
 */

export type SideEffectHttpMethod = 'GET' | 'HEAD';

export type SideEffectJsonPathExpect = {
  readonly path: string;
  readonly equals: string;
};

export type SideEffectHttpExpect = {
  /** The expected HTTP status, or null to skip the status comparison. */
  readonly status: number | null;
  /** The expected body value at `path`, or null to skip the JSON comparison. */
  readonly jsonPath: SideEffectJsonPathExpect | null;
};

export type SideEffectCommandExpect = {
  /** The expected process exit code, or null to skip it. */
  readonly exitCode: number | null;
  /** The expected value at `path` in the parsed stdout, or null to skip it. */
  readonly stdoutJsonPath: SideEffectJsonPathExpect | null;
  /** A substring the stdout must contain, or null to skip it. */
  readonly stdoutContains: string | null;
};

export type SideEffectHttpProbe = {
  readonly kind: 'http';
  readonly name: string;
  /** An environment-variable NAME, never the URL itself. */
  readonly urlEnv: string;
  readonly method: SideEffectHttpMethod;
  readonly timeoutMs: number;
  readonly expect: SideEffectHttpExpect;
};

export type SideEffectCommandProbe = {
  readonly kind: 'command';
  readonly name: string;
  /** A declared argument array; never a shell string. */
  readonly command: readonly string[];
  readonly timeoutMs: number;
  readonly expect: SideEffectCommandExpect;
};

export type SideEffectProbe = SideEffectHttpProbe | SideEffectCommandProbe;

export type QualitySideEffectsConfig = {
  readonly probes: readonly SideEffectProbe[];
};

export type SideEffectProbeStatus = 'pass' | 'fail' | 'not-run';

/** One probe as it appears in the measurement summary; no secret and no full body. */
export type SideEffectProbeMeasurement = {
  readonly name: string;
  readonly kind: SideEffectProbe['kind'];
  readonly status: SideEffectProbeStatus;
  readonly reasonCode: string | null;
  readonly message: string;
  readonly expected: string;
  readonly observed: string | null;
};

export type SideEffectsMeasurements = {
  readonly probes: readonly SideEffectProbeMeasurement[];
};

/** The HTTP seam, injected so a test can use a real loopback server. */
export type SideEffectFetcher = (input: {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: string | null;
  readonly timeoutMs: number;
}) => Promise<{ readonly status: number; readonly text: string; readonly tooLarge: boolean }>;
