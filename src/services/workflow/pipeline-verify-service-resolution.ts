import { markQaRequestGate } from './pipeline-verify-qa-phase.js';
import { getSessionIdCanonical } from '../session/session-manager.js';
import { checkExpiredBackCompatCommitGate } from '../artifacts/artifact-prerequisites.js';
import type { PipelineGate, PipelineVerification } from './pipeline-verify-types.js';
import {
  QA_COMPLETE_STATES,
  RD_QA_HANDOFF_STATES,
  extractState,
  findRequestFile,
  resolveQaEvidencePaths,
  resolveRdEvidencePaths
} from './pipeline-verify-gate-support.js';

export interface PhaseOutcome {
  readonly invoked: boolean;
  readonly state: string;
  readonly resolvedChangeId: string;
}

export interface VerifyOptions {
  projectRoot: string;
  rid: string;
  /** Optional explicit session-id; when omitted, the RD/QA on-disk location
   * is resolved via showRequestArtifact (which scans all top-level dirs and
   * returns the actual session-id the file lives in). */
  sessionId?: string;
  requestType?: string;
}

export interface RdSide {
  readonly rd: PhaseOutcome;
  readonly rdEvidenceDir: string;
  readonly rdTracker: ReturnType<typeof resolveRdEvidencePaths>;
}

export interface QaSide {
  readonly qa: PhaseOutcome;
  readonly qaTracker: ReturnType<typeof resolveQaEvidencePaths>;
  readonly backcompatExpiry: Awaited<ReturnType<typeof checkExpiredBackCompatCommitGate>>;
}

/**
 * Resolve the RD request artifact. The resolved change-id is the on-disk
 * location the file actually lives in — the caller's `sessionId` is only a
 * path-construction hint.
 */
export async function resolveRdPhase(input: {
  options: VerifyOptions;
  sessionId: string | null;
  rdGates: PipelineGate[];
  violations: string[];
  nextActions: string[];
}): Promise<PhaseOutcome> {
  const { options, sessionId, rdGates, violations, nextActions } = input;
  const rdFile = await findRequestFile(options.projectRoot, 'rd', options.rid, sessionId);
  if (!rdFile) {
    violations.push(
      'RD phase skipped: peaks-rd was never invoked for this request (no RD request artifact found)'
    );
    nextActions.push(
      'Invoke Skill(skill="peaks-rd") with the request-id, then run unit tests + code review + security review'
    );
    const [rdGate] = rdGates;
    if (rdGate !== undefined) rdGate.detail = 'not found';
    return { invoked: false, state: 'missing', resolvedChangeId: '' };
  }
  const [rdGate] = rdGates;
  if (rdGate !== undefined) {
    rdGate.passed = true;
    rdGate.detail = `found at ${rdFile.path}`;
  }
  return { invoked: true, state: extractState(rdFile.content), resolvedChangeId: rdFile.sessionId };
}

/** Check if RD reached qa-handoff. */
export function checkRdHandoff(
  rd: PhaseOutcome,
  rid: string,
  violations: string[],
  nextActions: string[]
): void {
  if (!rd.invoked || RD_QA_HANDOFF_STATES.has(rd.state)) return;
  violations.push(
    `RD not ready for QA: state is "${rd.state}" — must reach "qa-handoff" (unit tests, karpathy-guidelines §1 Think / §2 Simplicity / §3 Surgical / §4 Goal-Driven, code review, security review complete)`
  );
  nextActions.push(
    `Complete RD gates → peaks request transition ${rid} --role rd --state qa-handoff`
  );
}

/** Resolve the QA request artifact. */
export async function resolveQaPhase(input: {
  options: VerifyOptions;
  sessionId: string | null;
  qaGates: PipelineGate[];
  qaPhaseRequired: boolean;
  resolvedChangeId: string;
  violations: string[];
  nextActions: string[];
}): Promise<PhaseOutcome> {
  const {
    options,
    sessionId,
    qaGates,
    qaPhaseRequired,
    resolvedChangeId,
    violations,
    nextActions
  } = input;
  const qaFile = await findRequestFile(options.projectRoot, 'qa', options.rid, sessionId);
  if (qaFile) {
    markQaRequestGate(qaGates, qaFile.path);
    return {
      invoked: true,
      state: extractState(qaFile.content),
      resolvedChangeId: qaFile.sessionId || resolvedChangeId
    };
  }
  if (qaPhaseRequired) {
    violations.push(
      'QA phase skipped: peaks-qa was never invoked for this request (no QA request artifact found)'
    );
    nextActions.push(
      'Invoke Skill(skill="peaks-qa") with the request-id for functional/performance/security testing'
    );
    const [qaGate] = qaGates;
    if (qaGate !== undefined) qaGate.detail = 'not found';
  }
  return { invoked: false, state: 'missing', resolvedChangeId };
}

/** Check if QA reached verdict-issued. */
export function checkQaVerdict(
  qa: PhaseOutcome,
  rid: string,
  violations: string[],
  nextActions: string[]
): void {
  if (!qa.invoked || QA_COMPLETE_STATES.has(qa.state)) return;
  violations.push(
    `QA not complete: state is "${qa.state}" — must reach "verdict-issued" (functional + performance + security checks done)`
  );
  nextActions.push(
    `Complete QA gates → peaks request transition ${rid} --role qa --state verdict-issued`
  );
}

/** RD artifact, evidence dir + tracker, and the qa-handoff check. */
export async function resolveRdSide(input: {
  options: VerifyOptions;
  sessionId: string | null;
  requestType: PipelineVerification['requestType'];
  rdGates: PipelineGate[];
  violations: string[];
  nextActions: string[];
}): Promise<RdSide> {
  const { options, sessionId, requestType, rdGates, violations, nextActions } = input;
  const rd = await resolveRdPhase({ options, sessionId, rdGates, violations, nextActions });
  // When `resolvedChangeId` is empty (no artifact on disk yet), the canonical
  // session id from the binding-store is the scope. THE RID IS NOT A SCOPE.
  const rdEvidenceDir =
    rd.resolvedChangeId || options.sessionId || getSessionIdCanonical(options.projectRoot) || '';
  // An empty gate list IS "no evidence read": the resolver walks the gates it
  // is handed, so no second branch has to be kept in step with this one.
  const rdTracker = resolveRdEvidencePaths(
    rdEvidenceDir === '' ? [] : rdGates,
    rdEvidenceDir,
    options.projectRoot,
    {
      rid: options.rid,
      requestType,
      violations,
      nextActions,
      tracker: { anyEvidenceResolved: false, allResolvedPathsCanonical: true }
    }
  );
  checkRdHandoff(rd, options.rid, violations, nextActions);
  return { rd, rdEvidenceDir, rdTracker };
}

/** QA artifact + evidence tracker, then the expired-back-compat gate. */
export async function resolveQaSide(input: {
  options: VerifyOptions;
  sessionId: string | null;
  requestType: PipelineVerification['requestType'];
  qaGates: PipelineGate[];
  qaPhaseRequired: boolean;
  rdSide: RdSide;
  violations: string[];
  nextActions: string[];
}): Promise<QaSide> {
  const {
    options,
    sessionId,
    requestType,
    qaGates,
    qaPhaseRequired,
    rdSide,
    violations,
    nextActions
  } = input;
  const qa = await resolveQaPhase({
    options,
    sessionId,
    qaGates,
    qaPhaseRequired,
    resolvedChangeId: rdSide.rd.resolvedChangeId,
    violations,
    nextActions
  });
  const qaTracker = resolveQaEvidencePaths(
    rdSide.rdEvidenceDir === '' ? [] : qaGates,
    options.projectRoot,
    rdSide.rdEvidenceDir,
    { requestType, rid: options.rid, violations, nextActions, tracker: rdSide.rdTracker }
  );
  const backcompatExpiry = await checkExpiredBackCompatCommitGate({
    projectRoot: options.projectRoot,
    sessionId: rdSide.rdEvidenceDir === '' ? undefined : rdSide.rdEvidenceDir,
    requestType,
    requestId: options.rid
  });
  violations.push(...backcompatExpiry.violations);
  nextActions.push(...backcompatExpiry.warnings);
  return { qa, qaTracker, backcompatExpiry };
}
