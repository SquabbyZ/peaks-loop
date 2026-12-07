/**
 * `peaks security-audit run` handler: envelope input, validation, artifact
 * write, and the result envelopes. Imported by `security-audit-commands.ts`.
 */

import { readFileSync } from 'node:fs';

import {
  isSecurityAuditEnvelope,
  runSecurityAudit
} from '../../services/audit-independent/index.js';
import { getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import { fail, ok } from 'peaks-loop-shared/result';

export type RunOptions = {
  rid?: string;
  sid?: string;
  project?: string;
  envelope?: string;
  judged?: string[];
  json?: boolean;
};

/**
 * The judged paths as the service takes them. A call, not a `??` inside the
 * action, because the action's branch budget is already at its cap.
 */
function resolveJudgedPaths(judged: string[] | undefined): string[] {
  return judged ?? [];
}

function resolveEnvelope(envelopePath: string | undefined): unknown {
  if (envelopePath === undefined || envelopePath === '-') {
    // Read from stdin
    return readStdinSync();
  }
  try {
    const raw = readFileSync(envelopePath, 'utf8');
    return JSON.parse(raw);
  } catch (error: unknown) {
    throw new Error(`Failed to read envelope from ${envelopePath}: ${getErrorMessage(error)}`);
  }
}

function readStdinSync(): unknown {
  // Node 22: read stdin synchronously via fs.readFileSync(0, 'utf8').
  // We use the file descriptor 0 convention.
  try {
    const raw = readFileSync(0, 'utf8');
    if (raw.trim().length === 0) {
      throw new Error('stdin was empty; expected JSON envelope on stdin or --envelope <path>');
    }
    return JSON.parse(raw);
  } catch (error: unknown) {
    if (error instanceof Error && error.message.startsWith('stdin was empty')) {
      throw error;
    }
    throw new Error(`Failed to read envelope from stdin: ${getErrorMessage(error)}`);
  }
}

function printSecurityAuditRunSidRequired(io: ProgramIO, json: boolean | undefined): void {
  printResult(
    io,
    fail(
      'security-audit.run',
      'SID_REQUIRED',
      'session id (--sid) is required for security-audit.run',
      {},
      ['Pass --sid <session-id> (e.g. 2026-06-27-session-...)']
    ),
    json
  );
  process.exitCode = 1;
}

function printSecurityAuditRunRidRequired(io: ProgramIO, json: boolean | undefined): void {
  printResult(
    io,
    fail(
      'security-audit.run',
      'RID_REQUIRED',
      'request id (--rid) is required for security-audit.run',
      {},
      ['Pass --rid <request-id> (e.g. 2026-06-27-v2-12-...)']
    ),
    json
  );
  process.exitCode = 1;
}

function printSecurityAuditEnvelopeMalformed(
  io: ProgramIO,
  envelopeValue: unknown,
  json: boolean | undefined
): void {
  printResult(
    io,
    fail(
      'security-audit.run',
      'ENVELOPE_MALFORMED',
      'envelope failed isSecurityAuditEnvelope validation (expected { verdict, violations, summary })',
      { receivedType: typeof envelopeValue },
      [
        'Verify the peaks-security-audit skill prompt matches the strict-shape contract.',
        'Re-emit the envelope; see skills/bee/peaks-security-audit/references/audit-protocol.md.'
      ]
    ),
    json
  );
  process.exitCode = 1;
}

type SecurityAuditRunResult = ReturnType<typeof runSecurityAudit>;

function printSecurityAuditRunNotReady(
  io: ProgramIO,
  result: SecurityAuditRunResult,
  json: boolean | undefined
): void {
  printResult(
    io,
    {
      // Same spread as the detect arm: the run's refusal is the only place
      // the detector's warning would reach a person, and `fail()` empties it.
      ...fail(
        'security-audit.run',
        result.detect.state.toUpperCase().replace(/-/g, '_'),
        `security-audit is not ready: ${result.detect.state}`,
        result,
        [...result.detect.nextActions]
      ),
      warnings: [...result.detect.warnings]
    },
    json
  );
  process.exitCode = 1;
}

function printSecurityAuditRunSuccess(
  io: ProgramIO,
  result: SecurityAuditRunResult,
  artifactPath: string,
  json: boolean | undefined
): void {
  printResult(
    io,
    ok(
      'security-audit.run',
      {
        detect: result.detect,
        artifactPath,
        violationsCount: result.violationsCount,
        verdict: result.verdict
      },
      [...result.detect.warnings],
      [...result.detect.nextActions]
    ),
    json
  );
}

function executeSecurityAuditRun(
  io: ProgramIO,
  input: {
    projectRoot: string;
    sessionId: string;
    rid: string;
    envelope: string | undefined;
    judged: string[] | undefined;
  },
  json: boolean | undefined
): void {
  const envelopeValue = resolveEnvelope(input.envelope);
  if (!isSecurityAuditEnvelope(envelopeValue)) {
    printSecurityAuditEnvelopeMalformed(io, envelopeValue, json);
    return;
  }
  const result = runSecurityAudit({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    rid: input.rid,
    generatedAt: new Date().toISOString(),
    judgedPaths: resolveJudgedPaths(input.judged),
    envelope: envelopeValue
  });
  if (result.detect.state !== 'ready' || result.artifactPath === null) {
    printSecurityAuditRunNotReady(io, result, json);
    return;
  }
  printSecurityAuditRunSuccess(io, result, result.artifactPath, json);
}

export function runSecurityAuditRun(io: ProgramIO, options: RunOptions): void {
  const projectRoot = options.project ?? process.cwd();
  const sid = options.sid;
  const rid = options.rid;
  if (sid === undefined || sid.length === 0) {
    printSecurityAuditRunSidRequired(io, options.json);
    return;
  }
  if (rid === undefined || rid.length === 0) {
    printSecurityAuditRunRidRequired(io, options.json);
    return;
  }
  try {
    executeSecurityAuditRun(
      io,
      {
        projectRoot,
        sessionId: sid,
        rid,
        envelope: options.envelope,
        judged: options.judged
      },
      options.json
    );
  } catch (error: unknown) {
    printResult(
      io,
      fail('security-audit.run', 'RUN_SECURITY_AUDIT_FAILED', getErrorMessage(error), {}, [
        'Verify the envelope JSON is well-formed and matches the strict-shape contract.'
      ]),
      options.json
    );
    process.exitCode = 1;
  }
}
