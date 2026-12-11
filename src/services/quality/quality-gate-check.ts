/**
 * One required check's gate verdict.
 *
 * A missing, stale, wrong-commit, wrong-build, not-run or failed record all
 * block; a valid waiver turns a failure into a listed `waived`. An invalid waiver
 * blocks every check, even one that passed. The function returns the check
 * result and appends a readable finding for every non-pass outcome.
 */

/* eslint-disable no-magic-numbers -- milliseconds per hour is a protocol constant */
const MS_PER_HOUR = 60 * 60 * 1000;
/* eslint-enable no-magic-numbers */

import { gateFinding } from './quality-plain-language.js';
import { waiverFor, waiverProblem } from './quality-waiver.js';
import type {
  GateCheckResult,
  QualityFinding,
  QualityLedgerEntry,
  QualityWaiver
} from './quality-types.js';

export function checkFailureFinding(message: string): QualityFinding {
  return gateFinding(message);
}

export type CheckEvaluationInput = {
  readonly checkId: string;
  readonly entry: QualityLedgerEntry | null;
  readonly releaseId: string;
  readonly expectedCommit: string;
  readonly expectedBuildId: string | null;
  readonly freshnessHours: number;
  readonly waivers: readonly QualityWaiver[];
  readonly now: Date;
  readonly findings: QualityFinding[];
};

function blocked(
  checkId: string,
  message: string,
  input: CheckEvaluationInput,
  entry: QualityLedgerEntry | null
): GateCheckResult {
  input.findings.push(checkFailureFinding(message));
  return {
    checkId,
    status: 'blocked',
    recordHash: entry?.hash ?? null,
    evidencePath: entry?.record.evidencePath ?? null,
    waivedBy: null,
    message
  };
}

function invalidWaiver(input: CheckEvaluationInput): GateCheckResult | null {
  const waiver = waiverFor(input.waivers, input.checkId);
  if (waiver === null) return null;
  const problem = waiverProblem(waiver, input.now);
  if (problem === null) return null;
  return blocked(input.checkId, problem, input, input.entry);
}

function evaluateRecord(input: CheckEvaluationInput): GateCheckResult {
  const entry = input.entry;
  if (entry === null) {
    return blocked(input.checkId, '检查没有账本记录（没跑），按失败处理。', input, null);
  }
  const record = entry.record;
  if (record.status === 'not-run' || record.status === 'error') {
    return blocked(
      record.checkId,
      `check did not run (${record.status}); not-run is treated as failure`,
      input,
      entry
    );
  }
  if (record.releaseId !== input.releaseId) {
    return blocked(record.checkId, `record belongs to release ${record.releaseId}`, input, entry);
  }
  if (record.commit !== input.expectedCommit) {
    return blocked(
      record.checkId,
      `record belongs to commit ${record.commit}, not ${input.expectedCommit}`,
      input,
      entry
    );
  }
  if (input.expectedBuildId !== null && record.buildId !== input.expectedBuildId) {
    return blocked(
      record.checkId,
      `record belongs to build ${record.buildId}, not ${input.expectedBuildId}`,
      input,
      entry
    );
  }
  const ageMs = input.now.getTime() - Date.parse(record.finishedAt);
  if (!Number.isFinite(ageMs) || ageMs > input.freshnessHours * MS_PER_HOUR) {
    return blocked(
      record.checkId,
      `record is older than ${input.freshnessHours}h; run the check again`,
      input,
      entry
    );
  }
  return statusResult(input, entry);
}

function statusResult(input: CheckEvaluationInput, entry: QualityLedgerEntry): GateCheckResult {
  const record = entry.record;
  if (record.status !== 'fail') {
    const waiver = waiverFor(input.waivers, record.checkId);
    const note = waiver === null ? '' : `; waiver on file until ${waiver.expiresAt} (not needed)`;
    return {
      checkId: record.checkId,
      status: 'pass',
      recordHash: entry.hash,
      evidencePath: record.evidencePath,
      waivedBy: null,
      message: `pass${note}`
    };
  }
  const waiver = waiverFor(input.waivers, record.checkId);
  if (waiver === null) {
    input.findings.push(checkFailureFinding('check failed and no waiver is recorded'));
    return {
      checkId: record.checkId,
      status: 'fail',
      recordHash: entry.hash,
      evidencePath: record.evidencePath,
      waivedBy: null,
      message: 'check failed and no waiver is recorded'
    };
  }
  return {
    checkId: record.checkId,
    status: 'waived',
    recordHash: entry.hash,
    evidencePath: record.evidencePath,
    waivedBy: waiver.approvedBy,
    message: `waived until ${waiver.expiresAt}: ${waiver.reason}`
  };
}

export function evaluateCheck(input: CheckEvaluationInput): GateCheckResult {
  return invalidWaiver(input) ?? evaluateRecord(input);
}
