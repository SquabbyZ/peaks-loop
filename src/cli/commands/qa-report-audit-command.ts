// src/cli/commands/qa-report-audit-command.ts
//
// `peaks qa report-audit` — deterministic QA report accounting. Re-reads the
// test-case statuses, recomputes counts and reconciles them with the report's
// `## QA accounting` block. Exit 0 for go / go-with-risk, exit 1 for
// no-go / pending (or an invalid invocation).

import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Command } from 'commander';
import { fail, ok } from 'peaks-loop-shared/result';

import {
  auditQaReport,
  qaReportAuditPath,
  QaReportPathError,
  type QaReportAuditResult
} from '../../services/qa/qa-report-accounting.js';
import { getSessionId } from '../../services/session/session-manager.js';
import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';

interface ReportAuditOptions {
  project: string;
  sessionId?: string;
  rid?: string;
  write?: boolean;
  json?: boolean;
}

interface ResolvedInvocation {
  projectRoot: string;
  sid: string;
  rid: string;
}

function resolveInvocation(options: ReportAuditOptions): ResolvedInvocation {
  const projectRoot = resolve(options.project);
  const rid = options.rid?.trim() ?? '';
  if (rid.length === 0) {
    throw new Error('Missing --rid (the request id, e.g. 2026-12-19-my-change)');
  }
  const sid = options.sessionId?.trim() || getSessionId(projectRoot) || '';
  if (sid.length === 0) {
    throw new Error('Missing --session-id and no active session bound');
  }
  return { projectRoot, sid, rid };
}

function writeAuditJson(invocation: ResolvedInvocation, result: QaReportAuditResult): string {
  const auditPath = qaReportAuditPath(invocation.projectRoot, invocation.sid, invocation.rid);
  const dir = dirname(auditPath);
  mkdirSync(dir, { recursive: true });
  const safePath = qaReportAuditPath(invocation.projectRoot, invocation.sid, invocation.rid);
  const tmpPath = join(dir, `.report-audit-${invocation.rid}.${process.pid}.${Date.now()}.tmp`);
  try {
    writeFileSync(tmpPath, `${JSON.stringify(result, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx'
    });
    renameSync(tmpPath, safePath);
  } catch (error) {
    rmSync(tmpPath, { force: true });
    throw error;
  }
  return safePath;
}

function failReportAudit(options: ReportAuditOptions, io: ProgramIO, error: unknown): void {
  process.exitCode = 1;
  const code = error instanceof QaReportPathError ? error.code : 'QA_REPORT_AUDIT_FAILED';
  printResult(
    io,
    fail(
      'qa.report-audit',
      code,
      error instanceof Error ? error.message : 'Unknown error',
      { project: options.project, rid: options.rid ?? '', sessionId: options.sessionId ?? '' },
      ['Pass --project, --session-id and --rid naming an existing test-cases / test-reports pair']
    ),
    options.json
  );
}

export function registerQaReportAuditCommand(qa: Command, io: ProgramIO): void {
  addJsonOption(
    qa
      .command('report-audit')
      .description(
        'Recompute test-case status counts and reconcile them with the QA report accounting block'
      )
      .option('--project <path>', 'project root (default: cwd)', '.')
      .option('--session-id <sid>', 'target session id; defaults to the active session', '')
      .option('--rid <rid>', 'request id (test-cases / test-reports file stem)', '')
      .option('--write', 'also write .peaks/_runtime/<sid>/qa/report-audit-<rid>.json')
  ).action((options: ReportAuditOptions) => {
    try {
      const invocation = resolveInvocation(options);
      const result = auditQaReport({
        projectRoot: invocation.projectRoot,
        sessionId: invocation.sid,
        rid: invocation.rid
      });
      const auditPath = options.write === true ? writeAuditJson(invocation, result) : null;
      if (result.conclusion === 'no-go' || result.conclusion === 'pending') {
        process.exitCode = 1;
      }
      printResult(
        io,
        ok('qa.report-audit', result, [], nextActions(result, auditPath)),
        options.json
      );
    } catch (error) {
      failReportAudit(options, io, error);
    }
  });
}

function nextActions(result: QaReportAuditResult, auditPath: string | null): string[] {
  const actions: string[] = [];
  if (result.conclusion === 'go') {
    actions.push('Every case passed with evidence and the declared counts match');
  } else if (result.conclusion === 'go-with-risk') {
    actions.push('Counts match; record the skipped cases or residual risks in the report');
  } else if (result.conclusion === 'no-go') {
    actions.push('Fix failing/blocked cases or correct the declared accounting numbers');
  } else {
    actions.push('Add the QA accounting block, fill missing statuses/evidence, and rerun');
  }
  if (auditPath !== null) actions.push(`Audit JSON written to ${auditPath}`);
  return actions;
}
