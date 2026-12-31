// src/services/exec/exec-daemon-protocol.ts
//
// The local JSON-lines protocol between the thin fast-path client and the
// session exec daemon. Messages are validated at the boundary: the daemon trusts
// nothing on the socket, and the client tolerates any malformed reply by
// falling back to the in-process path.

import { EXEC_MAX_JOBS, type ExecRunnerPreference } from './exec-types.js';
import { EXEC_DAEMON_PROTOCOL_VERSION } from './exec-daemon-paths.js';

export type DaemonMeta = {
  readonly pid: number;
  readonly socketPath: string;
  readonly startedAt: string;
  readonly protocolVersion: number;
  readonly projectRoot: string;
  readonly sessionId: string;
};

export type DaemonPingRequest = {
  readonly type: 'ping';
  readonly protocolVersion: number;
};

export type DaemonRunRequest = {
  readonly type: 'run';
  readonly protocolVersion: number;
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly manifestPath: string;
  readonly manifestLabel: string;
  readonly projectLabel: string;
  readonly jobs?: number;
  readonly runner: ExecRunnerPreference;
  readonly json: boolean;
};

export type DaemonRequest = DaemonPingRequest | DaemonRunRequest;

export type DaemonPong = {
  readonly type: 'pong';
  readonly protocolVersion: number;
  readonly pid: number;
  readonly projectRoot: string;
  readonly sessionId: string;
};

export type DaemonResponse =
  | DaemonPong
  | { readonly type: 'ack'; readonly protocolVersion: number }
  | {
      readonly type: 'result';
      readonly protocolVersion: number;
      readonly stdout: string;
      readonly stderr: string;
      readonly exitCode: number;
    }
  | {
      readonly type: 'reject';
      readonly protocolVersion: number;
      readonly code: string;
      readonly message: string;
    };

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRunnerPreference(value: unknown): value is ExecRunnerPreference {
  return value === 'auto' || value === 'go' || value === 'node';
}

function isValidJobs(value: unknown): value is number | undefined {
  if (value === undefined) return true;
  return (
    typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= EXEC_MAX_JOBS
  );
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function parseRunRequest(raw: UnknownRecord): DaemonRunRequest | null {
  const { projectRoot, sessionId, manifestPath, manifestLabel, projectLabel } = raw;
  if (
    !nonEmptyString(projectRoot) ||
    !nonEmptyString(sessionId) ||
    !nonEmptyString(manifestPath) ||
    !nonEmptyString(manifestLabel) ||
    !nonEmptyString(projectLabel)
  ) {
    return null;
  }
  if (!isValidJobs(raw['jobs']) || !isRunnerPreference(raw['runner'])) return null;
  if (typeof raw['json'] !== 'boolean') return null;
  const jobs = raw['jobs'];
  return {
    type: 'run',
    protocolVersion: EXEC_DAEMON_PROTOCOL_VERSION,
    projectRoot,
    sessionId,
    manifestPath,
    manifestLabel,
    projectLabel,
    ...(jobs === undefined ? {} : { jobs }),
    runner: raw['runner'],
    json: raw['json']
  };
}

type JsonLineOutcome = { readonly ok: true; readonly value: unknown } | { readonly ok: false };

function parseJsonLine(line: string): JsonLineOutcome {
  try {
    return { ok: true, value: JSON.parse(line) as unknown };
  } catch (error: unknown) {
    // A malformed/truncated frame is expected on a best-effort local socket;
    // callers turn `ok: false` into a reject reply or a client fallback.
    void error;
    return { ok: false };
  }
}

/** Parse one request line; `null` means narrate nothing and let the caller reject. */
export function parseDaemonRequest(line: string): DaemonRequest | null {
  const parsed = parseJsonLine(line);
  if (!parsed.ok) return null;
  const raw = parsed.value;
  if (!isRecord(raw)) return null;
  if (raw['protocolVersion'] !== EXEC_DAEMON_PROTOCOL_VERSION) return null;
  if (raw['type'] === 'ping')
    return { type: 'ping', protocolVersion: EXEC_DAEMON_PROTOCOL_VERSION };
  if (raw['type'] !== 'run') return null;
  return parseRunRequest(raw);
}

export function parseDaemonMeta(raw: unknown): DaemonMeta | null {
  if (!isRecord(raw)) return null;
  const { pid, socketPath, startedAt, protocolVersion, projectRoot, sessionId } = raw;
  if (
    typeof pid !== 'number' ||
    !Number.isInteger(pid) ||
    pid <= 0 ||
    !nonEmptyString(socketPath) ||
    !nonEmptyString(startedAt) ||
    typeof protocolVersion !== 'number' ||
    !nonEmptyString(projectRoot) ||
    !nonEmptyString(sessionId)
  ) {
    return null;
  }
  return { pid, socketPath, startedAt, protocolVersion, projectRoot, sessionId };
}

/** Parse one response line; any malformed reply returns `null`. */
export function parseDaemonResponse(line: string): DaemonResponse | null {
  const parsed = parseJsonLine(line);
  if (!parsed.ok) return null;
  const raw = parsed.value;
  if (!isRecord(raw)) return null;
  if (raw['protocolVersion'] !== EXEC_DAEMON_PROTOCOL_VERSION) return null;
  if (raw['type'] === 'pong') return parsePong(raw);
  if (raw['type'] === 'ack') return { type: 'ack', protocolVersion: EXEC_DAEMON_PROTOCOL_VERSION };
  if (raw['type'] === 'result') return parseResult(raw);
  if (
    raw['type'] === 'reject' &&
    nonEmptyString(raw['code']) &&
    typeof raw['message'] === 'string'
  ) {
    return {
      type: 'reject',
      protocolVersion: EXEC_DAEMON_PROTOCOL_VERSION,
      code: raw['code'],
      message: raw['message']
    };
  }
  return null;
}

function parsePong(raw: UnknownRecord): DaemonPong | null {
  const { pid, projectRoot, sessionId } = raw;
  if (typeof pid !== 'number' || !nonEmptyString(projectRoot) || !nonEmptyString(sessionId)) {
    return null;
  }
  return {
    type: 'pong',
    protocolVersion: EXEC_DAEMON_PROTOCOL_VERSION,
    pid,
    projectRoot,
    sessionId
  };
}

function parseResult(raw: UnknownRecord): DaemonResponse | null {
  const { stdout, stderr, exitCode } = raw;
  if (
    typeof stdout !== 'string' ||
    typeof stderr !== 'string' ||
    typeof exitCode !== 'number' ||
    !Number.isInteger(exitCode)
  ) {
    return null;
  }
  return {
    type: 'result',
    protocolVersion: EXEC_DAEMON_PROTOCOL_VERSION,
    stdout,
    stderr,
    exitCode
  };
}

export function pingRequestLine(): string {
  const request: DaemonPingRequest = {
    type: 'ping',
    protocolVersion: EXEC_DAEMON_PROTOCOL_VERSION
  };
  return `${JSON.stringify(request)}\n`;
}

export function ackResponse(): DaemonResponse {
  return { type: 'ack', protocolVersion: EXEC_DAEMON_PROTOCOL_VERSION };
}

export function rejectResponse(code: string, message: string): DaemonResponse {
  return { type: 'reject', protocolVersion: EXEC_DAEMON_PROTOCOL_VERSION, code, message };
}
