/**
 * peaks perf-audit * CLI surface — independent performance audit skill
 * driver. Per slice v2.12.0 (Group A, Tier 3). Symmetric to
 * `security-audit-commands.ts`.
 *
 * Subcommands:
 *   - `peaks perf-audit detect` — JSON envelope describing the
 *     5-state perf-audit runtime (ready / handoff-missing /
 *     template-missing / dispatch-failed / envelope-malformed).
 *   - `peaks perf-audit run` — runs the full pipeline:
 *     detect → read handoff + template → write audit artifact to
 *     `.peaks/_runtime/<sid>/audit/perf-<rid>.md`. Reads the
 *     envelope JSON from --envelope file or stdin.
 *
 * The actual LLM-in-loop judgement is NOT in this CLI — the parent
 * LLM (peaks-perf-audit skill prompt) is the judgement core.
 * This CLI is the I/O + validation shell, mirroring the ecc-bridge
 * pattern (slice 7 Group D).
 */
import type { Command } from 'commander';
import { fail } from 'peaks-loop-shared/result';
import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import {
  executePerfAuditRun,
  performPerfAuditDetect,
  printPerfAuditDetectFailed,
  printPerfAuditDetectMissingSid,
  printPerfAuditRunRidRequired,
  printPerfAuditRunSidRequired
} from './perf-audit-command-output.js';

type DetectOptions = {
  rid?: string;
  sid?: string;
  project?: string;
  json?: boolean;
};

type RunOptions = {
  rid?: string;
  sid?: string;
  project?: string;
  envelope?: string;
  json?: boolean;
};

function runPerfAuditDetect(io: ProgramIO, options: DetectOptions): void {
  const projectRoot = options.project ?? process.cwd();
  const sid = options.sid;
  const rid = options.rid;
  if (sid === undefined || sid.length === 0) {
    printPerfAuditDetectMissingSid(io, options.json);
    return;
  }
  try {
    performPerfAuditDetect(
      io,
      {
        projectRoot,
        sessionId: sid,
        ...(rid !== undefined ? { requestId: rid } : {})
      },
      options.json
    );
  } catch (error: unknown) {
    printPerfAuditDetectFailed(io, error, options.json);
  }
}

function runPerfAuditRun(io: ProgramIO, options: RunOptions): void {
  const projectRoot = options.project ?? process.cwd();
  const sid = options.sid;
  const rid = options.rid;
  if (sid === undefined || sid.length === 0) {
    printPerfAuditRunSidRequired(io, options.json);
    return;
  }
  if (rid === undefined || rid.length === 0) {
    printPerfAuditRunRidRequired(io, options.json);
    return;
  }
  try {
    executePerfAuditRun(
      io,
      { projectRoot, sessionId: sid, rid, envelope: options.envelope },
      options.json
    );
  } catch (error: unknown) {
    printResult(
      io,
      fail('perf-audit.run', 'RUN_PERF_AUDIT_FAILED', getErrorMessage(error), {}, [
        'Verify the envelope JSON is well-formed and matches the strict-shape contract.'
      ]),
      options.json
    );
    process.exitCode = 1;
  }
}

export function registerPerfAuditCommands(program: Command, io: ProgramIO): void {
  const perfAudit = program
    .command('perf-audit', { hidden: true })
    .description(
      'Independent performance audit skill driver. Reads the immutable peaks-prd handoff (sha256-locked) + the project-level perf-template.md, then writes a structured perf-<rid>.md artifact. Decoupled from peaks-rd 5-way fan-out per slice v2.12.0 (Group A, Tier 3). See skills/bee/peaks-perf-audit/SKILL.md for the full workflow.'
    );

  addJsonOption(
    perfAudit
      .command('detect')
      .description(
        'Read-only probe: returns the 5-state perf-audit runtime as a JSON envelope (ready / handoff-missing / template-missing / dispatch-failed / envelope-malformed). The peaks-perf-audit skill calls this first to decide whether to invoke `run`. Mirrors `peaks security-audit detect` semantics.'
      )
      .option('--rid <rid>', 'request id (e.g. 2026-06-27-v2-12-...)')
      .option('--sid <sid>', 'session id (e.g. 2026-06-27-session-...)')
      .option('--project <path>', 'project root (default: cwd)')
  ).action((options: DetectOptions) => runPerfAuditDetect(io, options));

  addJsonOption(
    perfAudit
      .command('run')
      .description(
        'Run the full perf-audit pipeline: detect → read handoff + template → write audit artifact to `.peaks/_runtime/<sid>/audit/perf-<rid>.md`. Reads the envelope JSON from --envelope <path> or stdin. The peaks-perf-audit skill emits the envelope; this CLI validates the shape via isPerfAuditEnvelope and writes the artifact. Exits 0 on success, 1 on any failure mode (detection, validation, or write).'
      )
      .option('--rid <rid>', 'request id (e.g. 2026-06-27-v2-12-...)')
      .option('--sid <sid>', 'session id (e.g. 2026-06-27-session-...)')
      .option('--project <path>', 'project root (default: cwd)')
      .option(
        '--envelope <path>',
        'path to envelope JSON file; "-" reads from stdin (default: stdin)'
      )
  ).action((options: RunOptions) => runPerfAuditRun(io, options));
}
