// src/services/exec/exec-daemon-runner.ts
//
// Request dispatch and execution for the exec daemon. A run is rejected before
// anything is touched when its projectRoot/sessionId do not match the daemon;
// an accepted run is acked, admitted through the shared semaphore (so total
// running tasks across concurrent runs stay within the global cap), and
// executed through the SAME action + renderer the in-process CLI uses.

import type { Socket } from 'node:net';

import type { ProgramIO } from '../../cli/cli-helpers.js';
import { projectRootsMatch } from '../../shared/path-utils.js';
import { renderExecFailure } from './exec-result-render.js';
import { runExecCliAction } from './exec-cli-action.js';
import { scheduleIdle, sendLine, type DaemonContext } from './exec-daemon-lifecycle.js';
import {
  parseDaemonRequest,
  rejectResponse,
  type DaemonRunRequest
} from './exec-daemon-protocol.js';
import { EXEC_DAEMON_PROTOCOL_VERSION } from './exec-daemon-paths.js';
import { resolveExecJobs } from './exec-service.js';

type RunOutput = { readonly stdout: string; readonly stderr: string; readonly exitCode: number };

function rejectionFor(
  ctx: DaemonContext,
  request: DaemonRunRequest
): { code: string; message: string } | null {
  if (!projectRootsMatch(request.projectRoot, ctx.projectRoot)) {
    return {
      code: 'EXEC_DAEMON_PROJECT_MISMATCH',
      message: 'request projectRoot does not match this daemon'
    };
  }
  if (request.sessionId !== ctx.sessionId) {
    return {
      code: 'EXEC_DAEMON_SESSION_MISMATCH',
      message: 'request sessionId does not match this daemon'
    };
  }
  return null;
}

function admissionSlots(ctx: DaemonContext, request: DaemonRunRequest): number {
  try {
    return resolveExecJobs({
      projectRoot: ctx.projectRoot,
      manifestPath: request.manifestPath,
      ...(request.jobs === undefined ? {} : { jobs: request.jobs })
    });
  } catch {
    return 0;
  }
}

function captureIo(): { io: ProgramIO; stdout: () => string; stderr: () => string } {
  const out: { text: string } = { text: '' };
  const err: { text: string } = { text: '' };
  return {
    io: {
      stdout: (text) => {
        out.text += `${text}\n`;
      },
      stderr: (text) => {
        err.text += `${text}\n`;
      }
    },
    stdout: () => out.text,
    stderr: () => err.text
  };
}

async function executeRequest(ctx: DaemonContext, request: DaemonRunRequest): Promise<RunOutput> {
  const captured = captureIo();
  const options = {
    manifest: request.manifestLabel,
    project: request.projectLabel,
    ...(request.jobs === undefined ? {} : { jobs: String(request.jobs) }),
    runner: request.runner,
    json: request.json
  };
  try {
    const exitCode = await runExecCliAction(captured.io, options, {
      cwd: ctx.projectRoot,
      sessionId: ctx.sessionId,
      signal: ctx.shutdownController.signal,
      resolved: {
        projectRoot: ctx.projectRoot,
        manifestPath: request.manifestPath,
        projectLabel: request.projectLabel,
        manifestLabel: request.manifestLabel
      }
    });
    return { stdout: captured.stdout(), stderr: captured.stderr(), exitCode };
  } catch (error) {
    const exitCode = renderExecFailure(
      captured.io,
      error,
      { manifest: request.manifestLabel, projectRoot: request.projectLabel },
      request.json
    );
    return { stdout: captured.stdout(), stderr: captured.stderr(), exitCode };
  }
}

async function serveRun(
  ctx: DaemonContext,
  socket: Socket,
  request: DaemonRunRequest
): Promise<void> {
  const rejection = rejectionFor(ctx, request);
  if (rejection !== null) {
    sendLine(socket, rejectResponse(rejection.code, rejection.message));
    return;
  }
  ctx.activeRuns += 1;
  scheduleIdle(ctx);
  sendLine(socket, { type: 'ack', protocolVersion: EXEC_DAEMON_PROTOCOL_VERSION });
  let release: (() => void) | undefined;
  try {
    const slots = admissionSlots(ctx, request);
    if (slots > 0) release = await ctx.semaphore.acquire(slots);
    // Pin the effective job count to the admitted slots so a manifest edited
    // between admission and execution cannot exceed the global cap.
    const effective: DaemonRunRequest = slots > 0 ? { ...request, jobs: slots } : request;
    const result = await executeRequest(ctx, effective);
    sendLine(socket, { type: 'result', protocolVersion: EXEC_DAEMON_PROTOCOL_VERSION, ...result });
  } finally {
    release?.();
    ctx.activeRuns -= 1;
    scheduleIdle(ctx);
  }
}

export function dispatchLine(ctx: DaemonContext, socket: Socket, line: string): void {
  const request = parseDaemonRequest(line);
  if (request === null) {
    sendLine(
      socket,
      rejectResponse('EXEC_DAEMON_INVALID_REQUEST', 'malformed or unsupported request')
    );
    return;
  }
  if (request.type === 'ping') {
    sendLine(socket, {
      type: 'pong',
      protocolVersion: EXEC_DAEMON_PROTOCOL_VERSION,
      pid: process.pid,
      projectRoot: ctx.projectRoot,
      sessionId: ctx.sessionId
    });
    return;
  }
  void serveRun(ctx, socket, request);
}
