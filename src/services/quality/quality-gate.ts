/**
 * The release gate.
 *
 * The gate only passes when every required check has a fresh, pass, same-commit,
 * same-build ledger record. A missing record, a not-run record, a stale record, a
 * different commit/build, a tampered ledger or an invalid waiver all block. A
 * valid waiver turns a failure into a listed `waived`, never a silent pass.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { qualityDir, safeFileStem, toProjectRelative } from './quality-evidence.js';
import {
  GATE_BLOCKED,
  blockedChecksFor,
  blockedOutcome,
  blockedOutcomeWith,
  missingLedgerOutcome,
  waiverBlockOutcome
} from './quality-gate-blocked.js';
import { checkFailureFinding, evaluateCheck } from './quality-gate-check.js';
import {
  blockedReport,
  writeGate,
  type GateOptions,
  type GateOutcome
} from './quality-gate-report.js';
import { latestRecord, readLedger, verifyLedgerEvidence } from './quality-ledger.js';
import { GATE_CONTROL_LOOP } from './quality-plain-language.js';
import { gateScorecard } from './quality-scorecard.js';
import { loadBuildManifest } from './quality-manifest.js';
import { loadFrozenScope } from './quality-scope-io.js';
import {
  QualityInputError,
  QUALITY_TOOL_VERSION,
  type GateCheckResult,
  type GateReport,
  type GateStatus,
  type QualityFinding,
  type QualityLedgerEntry,
  type ReleaseScope
} from './quality-types.js';

const GATE_PASS = 'QUALITY_GATE_PASS';
const GATE_FAIL = 'QUALITY_GATE_FAIL';
const GATE_ARTIFACT_MISSING = 'QUALITY_GATE_ARTIFACT_MISSING';

export type { GateOutcome };

function gateArtifactPath(projectRoot: string, releaseId: string): string {
  return join(qualityDir(projectRoot), `gate-${safeFileStem(releaseId)}.json`);
}

function expectedBuildIdFor(options: GateOptions, scope: { readonly headCommit: string }): string {
  const manifest = loadBuildManifest(options.projectRoot, options.config.buildManifestPath, 'head');
  if (manifest.commit !== scope.headCommit) {
    throw new QualityInputError(
      'QUALITY_BUILD_STALE',
      `build manifest commit ${manifest.commit} does not match the frozen scope head ${scope.headCommit}`
    );
  }
  return manifest.buildId;
}

type RequiredCheckInput = {
  readonly entries: readonly QualityLedgerEntry[];
  readonly options: GateOptions;
  readonly scope: ReleaseScope;
  readonly expectedBuildId: string;
  readonly now: Date;
  readonly findings: QualityFinding[];
};

function evaluateRequired(input: RequiredCheckInput): GateCheckResult[] {
  return input.options.config.requiredChecks.map((checkId) => {
    const entry = latestRecord(input.entries, input.options.releaseId, checkId, 'pre-release');
    return evaluateCheck({
      checkId,
      entry,
      releaseId: input.options.releaseId,
      expectedCommit: input.scope.headCommit,
      expectedBuildId: input.expectedBuildId,
      freshnessHours: input.options.config.freshnessHours,
      waivers: input.options.config.waivers,
      now: input.now,
      findings: input.findings
    });
  });
}

function evaluatePreRelease(options: GateOptions, startedAt: string): GateOutcome {
  const now = options.now ?? new Date();
  const findings: QualityFinding[] = [];
  const checks: GateCheckResult[] = [];
  let scopeHash: string | null = null;
  try {
    const scope = loadFrozenScope(options.projectRoot, options.config);
    scopeHash = scope.scopeHash;
    const waiverOutcome = waiverBlockOutcome({ options, scopeHash, findings, startedAt, now });
    if (waiverOutcome !== null) return waiverOutcome;
    const entries = readLedger(options.projectRoot);
    if (entries === null) {
      return missingLedgerOutcome({ options, scopeHash, findings, startedAt });
    }
    verifyLedgerEvidence(options.projectRoot, entries);
    const expectedBuildId = expectedBuildIdFor(options, scope);
    checks.push(...evaluateRequired({ entries, options, scope, expectedBuildId, now, findings }));
  } catch (error) {
    if (!(error instanceof QualityInputError)) throw error;
    const message = `${error.code}: ${error.message}`;
    findings.push(checkFailureFinding(message));
    return blockedOutcomeWith({
      options,
      checks: blockedChecksFor(options, checks, message),
      findings,
      scopeHash,
      startedAt,
      code: GATE_BLOCKED
    });
  }
  return finalizePreRelease({ options, startedAt, scopeHash, checks, findings });
}

function finalizePreRelease(input: {
  readonly options: GateOptions;
  readonly startedAt: string;
  readonly scopeHash: string | null;
  readonly checks: readonly GateCheckResult[];
  readonly findings: readonly QualityFinding[];
}): GateOutcome {
  const { options, startedAt, scopeHash, checks, findings } = input;
  const status: GateStatus = checks.some((check) => check.status === 'blocked')
    ? 'blocked'
    : checks.some((check) => check.status === 'fail')
      ? 'fail'
      : 'pass';
  const report: GateReport = {
    releaseId: options.releaseId,
    stage: options.stage,
    status,
    scopeHash,
    checks,
    findings,
    gatePath: null,
    scorecard: gateScorecard(checks),
    controlLoop: GATE_CONTROL_LOOP,
    toolVersion: QUALITY_TOOL_VERSION,
    startedAt,
    finishedAt: (options.now ?? new Date()).toISOString()
  };
  const gatePath = writeGate(options.projectRoot, report);
  return {
    report: { ...report, gatePath },
    exitCode: status === 'pass' ? 0 : status === 'fail' ? 1 : 2,
    code: status === 'pass' ? GATE_PASS : status === 'fail' ? GATE_FAIL : GATE_BLOCKED
  };
}

type ParsedArtifact =
  | { readonly ok: true; readonly report: GateReport }
  | { readonly ok: false; readonly outcome: GateOutcome };

function readPromotionArtifact(options: GateOptions, startedAt: string): ParsedArtifact {
  const artifact = gateArtifactPath(options.projectRoot, options.releaseId);
  const findings: QualityFinding[] = [];
  if (!existsSync(artifact)) {
    findings.push(checkFailureFinding('没有有效的发布门产物；晋级命令拒绝执行。'));
    return {
      ok: false,
      outcome: {
        report: blockedReport({ options, checks: [], findings, scopeHash: null, startedAt }),
        exitCode: 2,
        code: GATE_ARTIFACT_MISSING
      }
    };
  }
  let parsed: GateReport;
  try {
    parsed = JSON.parse(readFileSync(artifact, 'utf8')) as GateReport;
  } catch (error) {
    findings.push(
      checkFailureFinding(`gate artifact is not valid JSON: ${(error as Error).message}`)
    );
    return {
      ok: false,
      outcome: {
        report: blockedReport({ options, checks: [], findings, scopeHash: null, startedAt }),
        exitCode: 2,
        code: GATE_BLOCKED
      }
    };
  }
  if (!Array.isArray(parsed.checks) || !Array.isArray(parsed.findings)) {
    findings.push(
      checkFailureFinding('gate artifact has no checks/findings arrays; it cannot be verified.')
    );
    return {
      ok: false,
      outcome: {
        report: blockedReport({ options, checks: [], findings, scopeHash: null, startedAt }),
        exitCode: 2,
        code: GATE_BLOCKED
      }
    };
  }
  return { ok: true, report: parsed };
}

function verifyPromotion(
  options: GateOptions,
  parsed: GateReport,
  startedAt: string
): GateOutcome | null {
  const findings: QualityFinding[] = [];
  if (parsed.status !== 'pass') {
    findings.push(checkFailureFinding('发布门产物不是 pass；晋级命令拒绝执行。'));
    return blockedOutcome(options, startedAt, findings, parsed.checks);
  }
  let currentScopeHash: string | null;
  try {
    currentScopeHash = loadFrozenScope(options.projectRoot, options.config).scopeHash;
  } catch (error) {
    if (!(error instanceof QualityInputError)) throw error;
    findings.push(checkFailureFinding(`冻结的发布范围不可用：${error.code}`));
    return blockedOutcome(options, startedAt, findings, parsed.checks);
  }
  if (parsed.scopeHash !== currentScopeHash) {
    findings.push(checkFailureFinding('发布门产物属于另一个发布范围；晋级命令拒绝执行。'));
    return blockedOutcome(options, startedAt, findings, parsed.checks);
  }
  const entries = readLedger(options.projectRoot);
  if (entries === null) {
    findings.push(checkFailureFinding('ledger is missing; the gate artifact cannot be verified.'));
    return blockedOutcome(options, startedAt, findings, parsed.checks);
  }
  try {
    verifyLedgerEvidence(options.projectRoot, entries);
  } catch (error) {
    if (!(error instanceof QualityInputError)) throw error;
    findings.push(checkFailureFinding(`${error.code}: ${error.message}`));
    return blockedOutcome(options, startedAt, findings, parsed.checks);
  }
  const hashes = new Set(entries.map((entry) => entry.hash));
  const checks = parsed.checks;
  const unverified = checks.filter(
    (check) => check.recordHash === null || !hashes.has(check.recordHash)
  );
  if (unverified.length > 0) {
    findings.push(
      checkFailureFinding('gate artifact names a ledger record that no longer exists.')
    );
    return blockedOutcome(options, startedAt, findings, parsed.checks);
  }
  return null;
}

function evaluatePromotion(options: GateOptions, startedAt: string): GateOutcome {
  const artifact = readPromotionArtifact(options, startedAt);
  if (!artifact.ok) return artifact.outcome;
  const refusal = verifyPromotion(options, artifact.report, startedAt);
  if (refusal !== null) return refusal;
  const report: GateReport = {
    ...artifact.report,
    stage: 'promote',
    gatePath: toProjectRelative(
      options.projectRoot,
      gateArtifactPath(options.projectRoot, options.releaseId)
    ),
    scorecard: artifact.report.scorecard ?? gateScorecard(artifact.report.checks),
    controlLoop: artifact.report.controlLoop ?? GATE_CONTROL_LOOP,
    startedAt,
    finishedAt: (options.now ?? new Date()).toISOString()
  };
  return { report, exitCode: 0, code: GATE_PASS };
}

export function runGate(options: GateOptions): GateOutcome {
  const startedAt = (options.now ?? new Date()).toISOString();
  return options.stage === 'promote'
    ? evaluatePromotion(options, startedAt)
    : evaluatePreRelease(options, startedAt);
}

export { GATE_ARTIFACT_MISSING, GATE_FAIL, GATE_PASS };
export { GATE_BLOCKED, GATE_LEDGER_MISSING } from './quality-gate-blocked.js';
