/**
 * Blocked-gate outcomes: the report, the evidence write and the exit code.
 *
 * Every configured waiver is validated here, including a waiver for a check that
 * is not required; a missing ledger blocks as not-run.
 */

import { checkFailureFinding } from './quality-gate-check.js';
import {
  blockedReport,
  writeGate,
  type GateOptions,
  type GateOutcome
} from './quality-gate-report.js';
import { waiverProblem } from './quality-waiver.js';
import type { GateCheckResult, QualityFinding } from './quality-types.js';

export const GATE_BLOCKED = 'QUALITY_GATE_BLOCKED';
export const GATE_LEDGER_MISSING = 'QUALITY_GATE_LEDGER_MISSING';

/** Every configured waiver is validated, even when its check is not required. */
export function configuredWaiverProblems(
  config: GateOptions['config'],
  now: Date
): GateCheckResult[] {
  const problems: GateCheckResult[] = [];
  for (const waiver of config.waivers) {
    const problem = waiverProblem(waiver, now);
    if (problem === null) continue;
    problems.push({
      checkId: waiver.checkId,
      status: 'blocked',
      recordHash: null,
      evidencePath: null,
      waivedBy: null,
      message: problem
    });
  }
  return problems;
}

function missingLedgerChecks(options: GateOptions): GateCheckResult[] {
  return options.config.requiredChecks.map((checkId) => ({
    checkId,
    status: 'blocked',
    recordHash: null,
    evidencePath: null,
    waivedBy: null,
    message: '账本缺失，检查没有账本记录（没跑），按失败处理。'
  }));
}

export function blockedOutcomeWith(input: {
  readonly options: GateOptions;
  readonly checks: readonly GateCheckResult[];
  readonly findings: readonly QualityFinding[];
  readonly scopeHash: string | null;
  readonly startedAt: string;
  readonly code: string;
}): GateOutcome {
  const report = blockedReport({
    options: input.options,
    checks: input.checks,
    findings: input.findings,
    scopeHash: input.scopeHash,
    startedAt: input.startedAt
  });
  const gatePath = writeGate(input.options.projectRoot, report);
  return { report: { ...report, gatePath }, exitCode: 2, code: input.code };
}

export function blockedOutcome(
  options: GateOptions,
  startedAt: string,
  findings: readonly QualityFinding[],
  checks: readonly GateCheckResult[] = []
): GateOutcome {
  return blockedOutcomeWith({
    options,
    checks,
    findings,
    scopeHash: null,
    startedAt,
    code: GATE_BLOCKED
  });
}

export function waiverBlockOutcome(input: {
  readonly options: GateOptions;
  readonly scopeHash: string | null;
  readonly findings: QualityFinding[];
  readonly startedAt: string;
  readonly now: Date;
}): GateOutcome | null {
  const problems = configuredWaiverProblems(input.options.config, input.now);
  if (problems.length === 0) return null;
  input.findings.push(...problems.map((problem) => checkFailureFinding(problem.message)));
  return blockedOutcomeWith({
    options: input.options,
    checks: problems,
    findings: input.findings,
    scopeHash: input.scopeHash,
    startedAt: input.startedAt,
    code: GATE_BLOCKED
  });
}

export function missingLedgerOutcome(input: {
  readonly options: GateOptions;
  readonly scopeHash: string | null;
  readonly findings: QualityFinding[];
  readonly startedAt: string;
}): GateOutcome {
  input.findings.push(checkFailureFinding('账本缺失，所有检查都视为没跑。'));
  return blockedOutcomeWith({
    options: input.options,
    checks: missingLedgerChecks(input.options),
    findings: input.findings,
    scopeHash: input.scopeHash,
    startedAt: input.startedAt,
    code: GATE_LEDGER_MISSING
  });
}

export function blockedChecksFor(
  options: GateOptions,
  checks: GateCheckResult[],
  message: string
): GateCheckResult[] {
  if (checks.length > 0) return checks;
  return options.config.requiredChecks.map((checkId): GateCheckResult => ({
    checkId,
    status: 'blocked',
    recordHash: null,
    evidencePath: null,
    waivedBy: null,
    message
  }));
}
