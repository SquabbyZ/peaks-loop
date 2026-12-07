// Output helpers for the `peaks perf-audit` command surface.

import { readFileSync } from 'node:fs';
import {
  detectPerfAudit,
  isPerfAuditEnvelope,
  runPerfAudit
} from '../../services/audit-independent/index.js';
import { getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import { fail, ok } from 'peaks-loop-shared/result';

type PerfAuditRunResult = ReturnType<typeof runPerfAudit>;

function resolveEnvelope(envelopePath: string | undefined): unknown {
  if (envelopePath === undefined || envelopePath === '-') {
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

export function printPerfAuditDetectMissingSid(io: ProgramIO, json: boolean | undefined): void {
  printResult(
    io,
    fail(
      'perf-audit.detect',
      'SID_REQUIRED',
      'session id (--sid) is required for perf-audit.detect',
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

export function printPerfAuditDetectFailed(
  io: ProgramIO,
  error: unknown,
  json: boolean | undefined
): void {
  printResult(
    io,
    fail(
      'perf-audit.detect',
      'DETECT_PERF_AUDIT_FAILED',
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

export function performPerfAuditDetect(
  io: ProgramIO,
  input: { projectRoot: string; sessionId: string; requestId?: string },
  json: boolean | undefined
): void {
  const detect = detectPerfAudit(input);
  const envelope =
    detect.state === 'ready'
      ? ok('perf-audit.detect', detect, [...detect.warnings], [...detect.nextActions])
      : {
          ...fail(
            'perf-audit.detect',
            detect.state.toUpperCase().replace(/-/g, '_'),
            `perf-audit is not ready: ${detect.state}`,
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

export function printPerfAuditRunSidRequired(io: ProgramIO, json: boolean | undefined): void {
  printResult(
    io,
    fail(
      'perf-audit.run',
      'SID_REQUIRED',
      'session id (--sid) is required for perf-audit.run',
      {},
      ['Pass --sid <session-id> (e.g. 2026-06-27-session-...)']
    ),
    json
  );
  process.exitCode = 1;
}

export function printPerfAuditRunRidRequired(io: ProgramIO, json: boolean | undefined): void {
  printResult(
    io,
    fail(
      'perf-audit.run',
      'RID_REQUIRED',
      'request id (--rid) is required for perf-audit.run',
      {},
      ['Pass --rid <request-id> (e.g. 2026-06-27-v2-12-...)']
    ),
    json
  );
  process.exitCode = 1;
}

function printPerfAuditEnvelopeMalformed(
  io: ProgramIO,
  envelopeValue: unknown,
  json: boolean | undefined
): void {
  printResult(
    io,
    fail(
      'perf-audit.run',
      'ENVELOPE_MALFORMED',
      'envelope failed isPerfAuditEnvelope validation (expected { verdict, violations, summary })',
      { receivedType: typeof envelopeValue },
      [
        'Verify the peaks-perf-audit skill prompt matches the strict-shape contract.',
        'Re-emit the envelope; see skills/bee/peaks-perf-audit/references/audit-protocol.md.'
      ]
    ),
    json
  );
  process.exitCode = 1;
}

function printPerfAuditRunNotReady(
  io: ProgramIO,
  result: PerfAuditRunResult,
  json: boolean | undefined
): void {
  printResult(
    io,
    {
      ...fail(
        'perf-audit.run',
        result.detect.state.toUpperCase().replace(/-/g, '_'),
        `perf-audit is not ready: ${result.detect.state}`,
        result,
        [...result.detect.nextActions]
      ),
      warnings: [...result.detect.warnings]
    },
    json
  );
  process.exitCode = 1;
}

function printPerfAuditRunSuccess(
  io: ProgramIO,
  result: PerfAuditRunResult,
  artifactPath: string,
  json: boolean | undefined
): void {
  printResult(
    io,
    ok(
      'perf-audit.run',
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

export function executePerfAuditRun(
  io: ProgramIO,
  input: { projectRoot: string; sessionId: string; rid: string; envelope: string | undefined },
  json: boolean | undefined
): void {
  const envelopeValue = resolveEnvelope(input.envelope);
  if (!isPerfAuditEnvelope(envelopeValue)) {
    printPerfAuditEnvelopeMalformed(io, envelopeValue, json);
    return;
  }
  const result = runPerfAudit({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    rid: input.rid,
    generatedAt: new Date().toISOString(),
    envelope: envelopeValue
  });
  if (result.detect.state !== 'ready' || result.artifactPath === null) {
    printPerfAuditRunNotReady(io, result, json);
    return;
  }
  printPerfAuditRunSuccess(io, result, result.artifactPath, json);
}
