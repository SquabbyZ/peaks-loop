/**
 * `peaks code control evidence` — the read-only query surface over the control
 * evidence. It hangs under the existing `peaks code control` group and adds no
 * top-level verb.
 *
 * `--json` prints the standard result envelope; without it, one line per rid
 * carries the four numbers a human checks first. The command only reads, so it
 * never mutates a dispatch record or a gate event.
 */

import { CommanderError, type Command } from 'commander';
import { ok } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import { resolveCanonicalProjectRoot } from '../../services/config/config-safety.js';
import {
  readControlEvidence,
  type ControlEvidenceReport
} from '../../services/control/evidence-reader.js';
import { setpointLabel } from '../../services/control/slice-setpoint.js';
import { readActiveSid } from './code-runtime-session.js';

type EvidenceOptions = {
  project: string;
  rid?: string;
  sessionId?: string;
  json?: boolean;
};

/** The session to read: the override, or the active presence lease's session. */
function resolveSessionId(projectRoot: string, override: string | undefined): string {
  const sessionId = override ?? readActiveSid(projectRoot);
  if (sessionId === null) {
    throw new CommanderError(
      1,
      'CONTROL_EVIDENCE_SESSION_MISSING',
      'no active session; pass --session-id <sid>'
    );
  }
  return sessionId;
}

/** One human line per evidence row; `escape` says `none` when no row was measured. */
function formatEvidenceLines(report: ControlEvidenceReport): string[] {
  const escapesByRid = new Map(report.escapes.map((escape) => [escape.rid, escape]));
  return report.rows.map((row) => {
    const escape = escapesByRid.get(row.rid);
    const escapeText = escape === undefined ? 'none' : String(escape.observationsBeforeFailure);
    return `rid=${row.rid} dispatch=${row.dispatchCount} pass=${row.gatePass} fail=${row.gateFail} escape=${escapeText} setpoint=${setpointLabel(row.setpoint)}`;
  });
}

function runEvidence(opts: EvidenceOptions, io: ProgramIO): void {
  const projectRoot = resolveCanonicalProjectRoot(opts.project);
  const sessionId = resolveSessionId(projectRoot, opts.sessionId);
  const report = readControlEvidence({
    projectRoot,
    sessionId,
    ...(opts.rid === undefined ? {} : { rid: opts.rid })
  });
  if (opts.json === true) {
    printResult(io, ok('code.control.evidence', report), true);
    return;
  }
  const lines = formatEvidenceLines(report);
  if (lines.length > 0) io.stdout(`${lines.join('\n')}\n`);
}

/** Registers `peaks code control evidence`. */
export function registerCodeControlEvidenceCommand(control: Command, io: ProgramIO): void {
  addJsonOption(
    control
      .command('evidence')
      .description('Print the read-only evidence rows and escape lengths for a session')
      .requiredOption('--project <path>', 'project root')
      .option('--rid <rid>', 'only report this slice rid')
      .option('--session-id <sid>', 'override session id (default: read from active presence)')
  ).action((opts: EvidenceOptions) => runEvidence(opts, io));
}
