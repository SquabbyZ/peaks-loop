/**
 *
 * `verifyPipeline` resolves RD / QA evidence files for a given rid and
 * returns a structured `PipelineVerification` envelope. Type
 * declarations live in `pipeline-verify-types.ts`; the phase resolution
 * helpers live in `pipeline-verify-service-resolution.ts`; the private
 * gate helpers (`rdGatesForType`, `qaGatesForType`, `extractState`,
 * `findRequestFile`, the RD/QA handoff state sets, and the RD/QA
 * evidence path probes) live in `pipeline-verify-gate-support.ts`. The
 * re-export shim at the bottom preserves the original public surface so
 * existing import paths compile unchanged.
 *
 */

import { typeRequiresQaPhase } from './pipeline-verify-qa-phase.js';
import { NO_SESSION_SCOPE, resolveRequestType } from './request-type-resolution.js';
import {
  collectSkippedGateNames,
  evaluateFeedbackGates,
  finalizeSkippedGates
} from './pipeline-verify-phases.js';

import { getSessionIdCanonical } from '../session/session-manager.js';
import type { PipelineGate, PipelineVerification } from './pipeline-verify-types.js';
import {
  QA_COMPLETE_STATES,
  RD_QA_HANDOFF_STATES,
  qaGatesForType,
  rdGatesForType
} from './pipeline-verify-gate-support.js';
import {
  checkQaVerdict,
  resolveQaSide,
  resolveRdSide,
  type QaSide,
  type RdSide,
  type VerifyOptions
} from './pipeline-verify-service-resolution.js';

/**
 * RD invoked without QA. Run AFTER `finalizeSkippedGates`; the check is
 * suppressed when every QA gate is skipped.
 */
interface RdWithoutQaInput {
  readonly qaGates: PipelineGate[];
  readonly violations: string[];
  readonly nextActions: string[];
}

function checkRdWithoutQa(
  rdInvoked: boolean,
  qaInvoked: boolean,
  qaPhaseRequired: boolean,
  { qaGates, violations, nextActions }: RdWithoutQaInput
): void {
  if (!(rdInvoked && !qaInvoked) || !qaPhaseRequired) return;
  const allQaSkipped = qaGates.every((g) => g.status === 'skipped');
  if (allQaSkipped) return;
  violations.push(
    'CRITICAL: peaks-rd was invoked but peaks-qa was NOT — QA functional/performance/security testing is mandatory after all RD work'
  );
  nextActions.push('MUST invoke Skill(skill="peaks-qa") before declaring workflow complete');
}

/** The accepted-evidence form: contract path, deprecated fallback, or none. */
function computeAcceptedForm(rdGates: PipelineGate[]): 'suffixed' | 'legacy' | 'none' {
  const secGate = rdGates.find((g) => g.name === 'security-review');
  const perfGate = rdGates.find((g) => g.name === 'perf-baseline');
  const formOf = (gate: PipelineGate | undefined): 'suffixed' | 'legacy' =>
    gate?.passed === true && !gate.detail.includes('LEGACY_EVIDENCE_PATH') ? 'suffixed' : 'legacy';
  if (!secGate?.passed && !perfGate?.passed) return 'none';
  return formOf(secGate) === 'legacy' || formOf(perfGate) === 'legacy' ? 'legacy' : 'suffixed';
}

interface VerificationInputs {
  readonly rid: string;
  readonly requestType: PipelineVerification['requestType'];
  readonly resolvedChangeId: string;
  readonly rdInvoked: boolean;
  readonly rdState: string;
  readonly qaInvoked: boolean;
  readonly qaState: string;
  readonly qaPhaseRequired: boolean;
  readonly rdGates: PipelineGate[];
  readonly qaGates: PipelineGate[];
  readonly feedbackGates: PipelineGate[];
  readonly backcompatViolationCount: number;
  readonly violations: string[];
  readonly nextActions: string[];
  readonly anyEvidenceResolved: boolean;
  readonly allResolvedPathsCanonical: boolean;
}

function isVerificationComplete(
  input: VerificationInputs,
  allRdGatesPassed: boolean,
  allQaGatesPassed: boolean,
  allFeedbackGatesPassed: boolean
): boolean {
  return (
    input.rdInvoked &&
    (input.qaInvoked ? QA_COMPLETE_STATES.has(input.qaState) : !input.qaPhaseRequired) &&
    allRdGatesPassed &&
    allQaGatesPassed &&
    allFeedbackGatesPassed &&
    input.backcompatViolationCount === 0 &&
    RD_QA_HANDOFF_STATES.has(input.rdState)
  );
}

function usesCanonicalPath(input: VerificationInputs, allGatesSkipped: boolean): boolean {
  return !input.anyEvidenceResolved || allGatesSkipped || input.allResolvedPathsCanonical;
}

/** Compute the final summary flags and assemble the envelope. */
function buildVerificationResult(input: VerificationInputs): PipelineVerification {
  const allFeedbackGatesPassed = input.feedbackGates.every((g) => g.passed);
  const allRdGatesPassed = input.rdGates.every((g) => g.passed);
  const allQaGatesPassed = input.qaGates.every((g) => g.passed);
  const complete = isVerificationComplete(
    input,
    allRdGatesPassed,
    allQaGatesPassed,
    allFeedbackGatesPassed
  );
  const allGatesSkipped = [...input.rdGates, ...input.qaGates].every((g) => g.status === 'skipped');
  const usedCanonicalPath = usesCanonicalPath(input, allGatesSkipped);

  return {
    rid: input.rid,
    sessionId: input.resolvedChangeId,
    requestType: input.requestType,
    complete,
    rdPhase: { invoked: input.rdInvoked, state: input.rdState, gates: input.rdGates },
    qaPhase: { invoked: input.qaInvoked, state: input.qaState, gates: input.qaGates },
    feedbackPhase: { gates: input.feedbackGates },
    violations: input.violations,
    nextActions: input.nextActions,
    acceptedForm: computeAcceptedForm(input.rdGates),
    gateC: allQaGatesPassed ? 'pass' : 'fail',
    gateH: allFeedbackGatesPassed ? 'pass' : 'fail',
    usedCanonicalPath
  };
}

interface FinalizeInput {
  options: VerifyOptions;
  requestType: PipelineVerification['requestType'];
  qaPhaseRequired: boolean;
  rdGates: PipelineGate[];
  qaGates: PipelineGate[];
  skippedGateNames: Set<string>;
  rdSide: RdSide;
  qaSide: QaSide;
  violations: string[];
  nextActions: string[];
}

/** Run the post-resolution checks and assemble the envelope. */
function finalizeVerification(input: FinalizeInput): PipelineVerification {
  const { options, requestType, qaPhaseRequired, skippedGateNames, rdSide, qaSide } = input;
  const { rdGates, qaGates, violations, nextActions } = input;
  checkQaVerdict(qaSide.qa, options.rid, violations, nextActions);

  // A skipped gate counts as satisfied (`passed = true`); its `status: 'skipped'`
  // signals the bypass downstream, and its missing-evidence violations and
  // nextActions are filtered out because the user chose the skip.
  finalizeSkippedGates(rdGates, qaGates, skippedGateNames, violations);
  checkRdWithoutQa(rdSide.rd.invoked, qaSide.qa.invoked, qaPhaseRequired, {
    qaGates,
    violations,
    nextActions
  });

  // `.peaks/memory/*.md` feedback entries must be promoted to an enforcement
  // layer with a real artifact; the scan is non-throwing so a missing or
  // unreadable memory dir reads as "no feedback found, gate passes".
  const feedbackGates = evaluateFeedbackGates(options.projectRoot, violations, nextActions);

  return buildVerificationResult({
    rid: options.rid,
    requestType,
    resolvedChangeId: qaSide.qa.resolvedChangeId,
    rdInvoked: rdSide.rd.invoked,
    rdState: rdSide.rd.state,
    qaInvoked: qaSide.qa.invoked,
    qaState: qaSide.qa.state,
    qaPhaseRequired,
    rdGates,
    qaGates,
    feedbackGates,
    backcompatViolationCount: qaSide.backcompatExpiry.violations.length,
    violations,
    nextActions,
    anyEvidenceResolved: qaSide.qaTracker.anyEvidenceResolved,
    allResolvedPathsCanonical: qaSide.qaTracker.allResolvedPathsCanonical
  });
}

export async function verifyPipeline(options: VerifyOptions): Promise<PipelineVerification> {
  // ONE scope for every read: the session, or NONE — never a scan.
  const sessionId = options.sessionId ?? getSessionIdCanonical(options.projectRoot);
  const requestType = await resolveRequestType({ ...options, sessionId });
  const violations: string[] = sessionId === null ? [NO_SESSION_SCOPE] : [];
  const nextActions: string[] = [];
  const rdGates = rdGatesForType(requestType);
  const qaGates = qaGatesForType(requestType);
  const qaPhaseRequired = typeRequiresQaPhase(requestType);
  const skippedGateNames = collectSkippedGateNames({
    projectRoot: options.projectRoot,
    sessionId: options.sessionId,
    rid: options.rid,
    requestType,
    rdGates,
    qaGates,
    nextActions
  });

  // Resolve RD + QA on-disk locations via showRequestArtifact (the change-id
  // is whatever dir the file actually lives in, not the caller's session-id).
  const rdSide: RdSide = await resolveRdSide({
    options,
    sessionId,
    requestType,
    rdGates,
    violations,
    nextActions
  });
  const qaSide: QaSide = await resolveQaSide({
    options,
    sessionId,
    requestType,
    qaGates,
    qaPhaseRequired,
    rdSide,
    violations,
    nextActions
  });

  return finalizeVerification({
    options,
    requestType,
    qaPhaseRequired,
    rdGates,
    qaGates,
    skippedGateNames,
    rdSide,
    qaSide,
    violations,
    nextActions
  });
}

// External callers import `PipelineGate` / `PipelineVerification` from
// this module. Re-export them under their original names so the call
// sites compile unchanged. The types moved to `pipeline-verify-types.ts`.

export type { PipelineGate, PipelineVerification } from './pipeline-verify-types.js';
