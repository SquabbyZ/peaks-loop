/**
 * `peaks security-audit detect` handler. Imported by
 * `security-audit-commands.ts`, which owns the command registration.
 */

import { detectSecurityAudit } from '../../services/audit-independent/index.js';
import { getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import { fail, ok } from 'peaks-loop-shared/result';

export type DetectOptions = {
  rid?: string;
  sid?: string;
  project?: string;
  json?: boolean;
};

function printSecurityAuditDetectMissingSid(io: ProgramIO, json: boolean | undefined): void {
  printResult(
    io,
    fail(
      'security-audit.detect',
      'SID_REQUIRED',
      'session id (--sid) is required for security-audit.detect',
      { state: 'sid-missing' },
      [
        'Pass --sid <session-id> (e.g. 2026-06-27-session-...)',
        'Run `peaks session info --active --json` to find the active sid.'
      ]
    ),
    json
  );
  process.exitCode = 1;
}

function printSecurityAuditDetectFailed(
  io: ProgramIO,
  error: unknown,
  json: boolean | undefined
): void {
  printResult(
    io,
    fail(
      'security-audit.detect',
      'DETECT_SECURITY_AUDIT_FAILED',
      getErrorMessage(error),
      {
        state: 'detection-failed',
        handoffPresent: false,
        templatePresent: false,
        warnings: [],
        nextActions: []
      },
      ['Re-run with --project <path> pointing at a known-good project root.']
    ),
    json
  );
  process.exitCode = 1;
}

function performSecurityAuditDetect(
  io: ProgramIO,
  input: { projectRoot: string; sessionId: string; requestId?: string },
  json: boolean | undefined
): void {
  const detect = detectSecurityAudit(input);
  const envelope =
    detect.state === 'ready'
      ? ok('security-audit.detect', detect, [...detect.warnings], [...detect.nextActions])
      : {
          // `fail()` builds `warnings: []`, so the detector's own diagnosis is
          // spread over it. Without this the human-readable refusal drops the
          // sentence saying WHY the run is not ready, while `--json` keeps it
          // at `data.detect.warnings`.
          ...fail(
            'security-audit.detect',
            detect.state.toUpperCase().replace(/-/g, '_'),
            `security-audit is not ready: ${detect.state}`,
            detect,
            [...detect.nextActions]
          ),
          warnings: [...detect.warnings]
        };
  printResult(io, envelope, json);
  if (detect.state !== 'ready') {
    process.exitCode = 1;
  }
}

export function runSecurityAuditDetect(io: ProgramIO, options: DetectOptions): void {
  const projectRoot = options.project ?? process.cwd();
  const sid = options.sid;
  const rid = options.rid;
  if (sid === undefined || sid.length === 0) {
    printSecurityAuditDetectMissingSid(io, options.json);
    return;
  }
  try {
    performSecurityAuditDetect(
      io,
      {
        projectRoot,
        sessionId: sid,
        ...(rid !== undefined ? { requestId: rid } : {})
      },
      options.json
    );
  } catch (error: unknown) {
    printSecurityAuditDetectFailed(io, error, options.json);
  }
}
