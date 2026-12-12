/**
 * The aggregate release report: roll every check up with its total, dimensions
 * and evidence path, and render the same rule-computed report for four roles.
 *
 * The gate verdict is the authority for the exit code. Missing, not-run,
 * blocked and unreadable checks stay visible; they can never look green.
 */

import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { hashValue } from './quality-canonical.js';
import { safeFileStem, writeEvidence } from './quality-evidence.js';
import { runGate } from './quality-gate.js';
import { readLedger } from './quality-ledger.js';
import { AGGREGATE_CONTROL_LOOP, aggregateSummary } from './quality-report-plain-language.js';
import { renderRoleSummaries } from './quality-report-roles.js';
import { reportMarkdown } from './quality-report-markdown.js';
import {
  QUALITY_TOOL_VERSION,
  type QualityCheckReport,
  type QualityConfig,
  type QualityFinding,
  type QualityLedgerEntry
} from './quality-types.js';
import type {
  AggregateCheck,
  AggregateCheckStatus,
  AggregateReport
} from './quality-report-types.js';

/* eslint-disable-next-line no-magic-numbers -- a short run id keeps evidence unique */
const RUN_ID_LENGTH = 8;

export type AggregateReportOptions = {
  readonly projectRoot: string;
  readonly config: QualityConfig;
  readonly releaseId: string;
  readonly now?: Date;
};

export type AggregateOutcome = {
  readonly report: AggregateReport;
  readonly exitCode: 0 | 1 | 2;
  readonly code: string;
};

type LoadedEvidence = {
  readonly report: QualityCheckReport | null;
  readonly problem: string | null;
};

function loadEvidence(projectRoot: string, path: string | null): LoadedEvidence {
  if (path === null || !existsSync(join(projectRoot, path))) {
    return { report: null, problem: 'the evidence file is missing' };
  }
  try {
    const parsed = JSON.parse(readFileSync(join(projectRoot, path), 'utf8')) as QualityCheckReport;
    return { report: parsed, problem: null };
  } catch (error) {
    return {
      report: null,
      problem: `the evidence file is unreadable: ${(error as Error).message}`
    };
  }
}

function latestPerCheck(
  entries: readonly QualityLedgerEntry[],
  releaseId: string
): Map<string, QualityLedgerEntry> {
  const latest = new Map<string, QualityLedgerEntry>();
  for (const entry of entries) {
    if (entry.record.releaseId !== releaseId) continue;
    latest.set(entry.record.checkId, entry);
  }
  return latest;
}

function recordStatus(entry: QualityLedgerEntry | null): AggregateCheckStatus {
  if (entry === null) return 'missing';
  if (entry.record.status === 'pass') return 'pass';
  if (entry.record.status === 'fail') return 'fail';
  return 'not-run';
}

function checkFromRecord(
  checkId: string,
  required: boolean,
  entry: QualityLedgerEntry | null,
  loaded: LoadedEvidence
): AggregateCheck {
  const status = recordStatus(entry);
  const report = loaded.report;
  return {
    checkId,
    required,
    status: status === 'missing' || loaded.problem === null ? status : 'not-run',
    total: report?.scorecard?.total ?? null,
    dimensions: report?.scorecard?.dimensions ?? [],
    evidencePath: entry?.record.evidencePath ?? null,
    message:
      loaded.problem ??
      (entry === null
        ? 'no ledger record for this release'
        : `${entry.record.status} at ${entry.record.finishedAt}`)
  };
}

function gateStatusToAggregate(status: string): AggregateCheckStatus {
  if (status === 'pass') return 'pass';
  if (status === 'waived') return 'waived';
  if (status === 'fail') return 'fail';
  return 'blocked';
}

function requiredChecks(input: {
  readonly gateChecks: ReturnType<typeof runGate>['report']['checks'];
  readonly config: QualityConfig;
  readonly records: ReadonlyMap<string, QualityLedgerEntry>;
  readonly projectRoot: string;
}): AggregateCheck[] {
  return input.gateChecks.map((check) => {
    const entry = input.records.get(check.checkId) ?? null;
    const path = check.evidencePath ?? entry?.record.evidencePath ?? null;
    const loaded = loadEvidence(input.projectRoot, path);
    const report = loaded.report;
    const mapped = gateStatusToAggregate(check.status);
    return {
      checkId: check.checkId,
      required: true,
      status:
        mapped === 'blocked' && entry === null
          ? 'missing'
          : loaded.problem !== null
            ? 'blocked'
            : mapped,
      total: report?.scorecard?.total ?? null,
      dimensions: report?.scorecard?.dimensions ?? [],
      evidencePath: path,
      message: loaded.problem ?? check.message
    };
  });
}

function extraChecks(input: {
  readonly requiredIds: ReadonlySet<string>;
  readonly records: ReadonlyMap<string, QualityLedgerEntry>;
  readonly projectRoot: string;
}): AggregateCheck[] {
  const checks: AggregateCheck[] = [];
  for (const checkId of [...input.records.keys()].sort()) {
    if (input.requiredIds.has(checkId)) continue;
    const entry = input.records.get(checkId) ?? null;
    const loaded = loadEvidence(input.projectRoot, entry?.record.evidencePath ?? null);
    checks.push(checkFromRecord(checkId, false, entry, loaded));
  }
  return checks;
}

function findingsOf(checks: readonly AggregateCheck[], projectRoot: string): QualityFinding[] {
  const findings: QualityFinding[] = [];
  for (const check of checks) {
    const loaded = loadEvidence(projectRoot, check.evidencePath);
    findings.push(...(loaded.report?.findings ?? []));
  }
  return findings;
}

function codeFor(status: AggregateReport['status']): string {
  if (status === 'pass') return 'QUALITY_REPORT_PASS';
  if (status === 'fail') return 'QUALITY_REPORT_FAIL';
  return 'QUALITY_REPORT_BLOCKED';
}

/** Build, write and return the aggregate report for one release. */
function collect(
  options: AggregateReportOptions,
  outcome: ReturnType<typeof runGate>
): { readonly checks: AggregateCheck[]; readonly findings: QualityFinding[] } {
  const entries = readLedger(options.projectRoot) ?? [];
  const records = latestPerCheck(entries, options.releaseId);
  const requiredIds = new Set(options.config.requiredChecks);
  const checks = [
    ...requiredChecks({
      gateChecks: outcome.report.checks,
      config: options.config,
      records,
      projectRoot: options.projectRoot
    }),
    ...extraChecks({ requiredIds, records, projectRoot: options.projectRoot })
  ];
  return { checks, findings: findingsOf(checks, options.projectRoot) };
}

function buildReport(input: {
  readonly options: AggregateReportOptions;
  readonly outcome: ReturnType<typeof runGate>;
  readonly startedAt: string;
  readonly checks: readonly AggregateCheck[];
  readonly findings: readonly QualityFinding[];
}): AggregateReport {
  const { options, outcome, startedAt, checks, findings } = input;
  const total = outcome.report.scorecard.total;
  const status = outcome.report.status;
  const summary = aggregateSummary(status, checks, total);
  return {
    releaseId: options.releaseId,
    stage: 'pre-release',
    status,
    exitCode: outcome.exitCode,
    checks,
    scorecard: outcome.report.scorecard,
    findings,
    controlLoop: AGGREGATE_CONTROL_LOOP,
    roles: renderRoleSummaries({ status, total, checks, findings }),
    summary,
    evidencePaths: checks
      .map((check) => check.evidencePath)
      .filter((path): path is string => path !== null),
    evidencePath: null,
    evidenceHash: null,
    resultHash: hashValue({
      status,
      exitCode: outcome.exitCode,
      scorecard: outcome.report.scorecard,
      checks: checks.map((check) => ({ ...check, evidencePath: null })),
      summary
    }),
    toolVersion: QUALITY_TOOL_VERSION,
    startedAt,
    finishedAt: (options.now ?? new Date()).toISOString()
  };
}

function writeReport(options: AggregateReportOptions, report: AggregateReport): AggregateReport {
  const runId = randomUUID().replace(/-/g, '').slice(0, RUN_ID_LENGTH);
  const stem = `report-${safeFileStem(options.releaseId)}-${runId}`;
  const evidence = writeEvidence(options.projectRoot, stem, report, reportMarkdown(report));
  return { ...report, evidencePath: evidence.jsonPath, evidenceHash: evidence.jsonHash };
}

/** Build, write and return the aggregate report for one release. */
export function runAggregateReport(options: AggregateReportOptions): AggregateOutcome {
  const startedAt = (options.now ?? new Date()).toISOString();
  const outcome = runGate({
    projectRoot: options.projectRoot,
    config: options.config,
    releaseId: options.releaseId,
    stage: 'pre-release',
    ...(options.now === undefined ? {} : { now: options.now })
  });
  const { checks, findings } = collect(options, outcome);
  const report = writeReport(
    options,
    buildReport({ options, outcome, startedAt, checks, findings })
  );
  return {
    report,
    exitCode: outcome.exitCode,
    code: codeFor(outcome.report.status)
  };
}
