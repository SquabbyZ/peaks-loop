// src/services/exec/exec-daemon-client.ts
//
// Thin fast-path client for the session exec daemon. Everything here is
// best-effort: a missing/stale/crashed/version-mismatched daemon returns
// `fallback`, and the caller runs today's in-process command. The request is
// retried by the caller only when it was NEVER acked; once the daemon answered
// `ack` the client reports `interrupted` instead of re-running, because the
// task may have already mutated files.

import { connect } from 'node:net';

import {
  daemonSocketPath,
  daemonStartTimeoutMs,
  EXEC_DAEMON_PROTOCOL_VERSION
} from './exec-daemon-paths.js';
import { parseDaemonResponse, type DaemonRunRequest } from './exec-daemon-protocol.js';
import { ensureExecDaemon, type DaemonEnsureArgs } from './exec-daemon-spawn.js';
import { getSessionDir } from '../session/getSessionDir.js';
import type { ExecRunnerPreference } from './exec-types.js';

export type ExecDaemonRunInput = {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly manifestPath: string;
  readonly manifestLabel: string;
  readonly projectLabel: string;
  readonly jobs?: number;
  readonly runner: ExecRunnerPreference;
  readonly json: boolean;
};

export type ExecDaemonClientOutcome =
  | {
      readonly kind: 'result';
      readonly stdout: string;
      readonly stderr: string;
      readonly exitCode: number;
    }
  | { readonly kind: 'interrupted' }
  | { readonly kind: 'fallback' };

type RunExchangeState = {
  acked: boolean;
  settled: boolean;
  buffer: string;
  timer: NodeJS.Timeout | undefined;
  finish: (outcome: ExecDaemonClientOutcome) => void;
};

function lostOutcome(state: RunExchangeState): ExecDaemonClientOutcome {
  return state.acked ? { kind: 'interrupted' } : { kind: 'fallback' };
}

function consumeRunState(state: RunExchangeState, chunk: string): void {
  state.buffer += chunk;
  let newline = state.buffer.indexOf('\n');
  while (newline >= 0) {
    const line = state.buffer.slice(0, newline);
    state.buffer = state.buffer.slice(newline + 1);
    const message = parseDaemonResponse(line);
    if (message === null) {
      state.finish(lostOutcome(state));
      return;
    }
    if (message.type === 'ack') {
      state.acked = true;
      if (state.timer !== undefined) clearTimeout(state.timer);
      state.timer = undefined;
    } else if (message.type === 'result') {
      state.finish({
        kind: 'result',
        stdout: message.stdout,
        stderr: message.stderr,
        exitCode: message.exitCode
      });
      return;
    } else {
      state.finish({ kind: 'fallback' });
      return;
    }
    newline = state.buffer.indexOf('\n');
  }
}

function sendRunRequest(
  socketPath: string,
  request: DaemonRunRequest,
  preAckTimeoutMs: number
): Promise<ExecDaemonClientOutcome> {
  return new Promise<ExecDaemonClientOutcome>((done) => {
    let socket: ReturnType<typeof connect>;
    try {
      socket = connect(socketPath);
    } catch {
      done({ kind: 'fallback' });
      return;
    }
    const state: RunExchangeState = {
      acked: false,
      settled: false,
      buffer: '',
      timer: undefined,
      finish: (outcome) => {
        if (state.settled) return;
        state.settled = true;
        if (state.timer !== undefined) clearTimeout(state.timer);
        socket.destroy();
        done(outcome);
      }
    };
    state.timer = setTimeout(() => state.finish(lostOutcome(state)), preAckTimeoutMs);
    state.timer.unref();
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(`${JSON.stringify(request)}\n`));
    socket.on('data', (chunk: string) => consumeRunState(state, chunk));
    socket.on('error', () => state.finish(lostOutcome(state)));
    socket.on('close', () => state.finish(lostOutcome(state)));
  });
}

/** Run one exec request through the session daemon, or fall back. */
export async function runViaExecDaemon(
  input: ExecDaemonRunInput
): Promise<ExecDaemonClientOutcome> {
  let sessionDir: string;
  try {
    sessionDir = getSessionDir(input.projectRoot, input.sessionId);
  } catch {
    return { kind: 'fallback' };
  }
  const socketPath = daemonSocketPath(input.projectRoot, input.sessionId);
  const args: DaemonEnsureArgs = {
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    socketPath,
    sessionDir
  };
  if (!(await ensureExecDaemon(args))) return { kind: 'fallback' };
  const request: DaemonRunRequest = {
    type: 'run',
    protocolVersion: EXEC_DAEMON_PROTOCOL_VERSION,
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    manifestPath: input.manifestPath,
    manifestLabel: input.manifestLabel,
    projectLabel: input.projectLabel,
    ...(input.jobs === undefined ? {} : { jobs: input.jobs }),
    runner: input.runner,
    json: input.json
  };
  return sendRunRequest(socketPath, request, daemonStartTimeoutMs());
}
