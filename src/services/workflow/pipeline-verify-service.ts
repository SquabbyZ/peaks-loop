/**
 *
 * `verifyPipeline` resolves RD / QA evidence files for a given rid and
 * returns a structured `PipelineVerification` envelope. Type
 * declarations live in `pipeline-verify-types.ts`; private gate
 * helpers (`rdGatesForType`, `qaGatesForType`, `extractState`,
 * `findRequestFile`, the RD/QA handoff
 * state sets, and the RD/QA evidence path probes) live in
 * `pipeline-verify-gate-support.ts`. The re-export shim at the
 * bottom preserves the original public surface so existing import
 * paths compile unchanged.
 *
 */

import { markQaRequestGate, typeRequiresQaPhase } from './pipeline-verify-qa-phase.js';
import { NO_SESSION_SCOPE, resolveRequestType } from './request-type-resolution.js';
import {
  collectSkippedGateNames,
  evaluateFeedbackGates,
  finalizeSkippedGates
} from './pipeline-verify-phases.js';

import { getSessionIdCanonical } from '../session/session-manager.js';
import { checkExpiredBackCompatCommitGate } from '../artifacts/artifact-prerequisites.js';
import type { PipelineGate, PipelineVerification } from './pipeline-verify-types.js';
import {
  QA_COMPLETE_STATES,
  RD_QA_HANDOFF_STATES,
  extractState,
  findRequestFile,
  qaGatesForType,
  rdGatesForType,
  resolveQaEvidencePaths,
  resolveRdEvidencePaths
} from './pipeline-verify-gate-support.js';

export async function verifyPipeline(options: {
  projectRoot: string;
  rid: string;
  /** Optional explicit session-id; when omitted, the RD/QA on-disk location
   * is resolved via showRequestArtifact (which scans all top-level dirs and
   * returns the actual session-id the file lives in). */
  sessionId?: string;
  requestType?: string;
}): Promise<PipelineVerification> {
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
  const rdFile = await findRequestFile(options.projectRoot, 'rd', options.rid, sessionId);
  let rdInvoked = false;
  let rdState = 'missing';
  // The resolved change-id is the on-disk location the file actually
  // lives in. The caller's `options.sessionId` is a hint used for
  // path construction (nextActions strings), NOT for the resolved
  // sessionId field — the on-disk location is the source of truth.
  let resolvedChangeId = '';

  if (rdFile) {
    rdInvoked = true;
    rdState = extractState(rdFile.content);
    rdGates[0]!.passed = true;
    rdGates[0]!.detail = `found at ${rdFile.path}`;
    resolvedChangeId = rdFile.sessionId;
  } else {
    violations.push(
      'RD phase skipped: peaks-rd was never invoked for this request (no RD request artifact found)'
    );
    nextActions.push(
      'Invoke Skill(skill="peaks-rd") with the request-id, then run unit tests + code review + security review'
    );
    rdGates[0]!.detail = 'not found';
  }

  // Check RD evidence files (under the change-id dir the RD request lives in).
  // v2.17.0 hard-kill — change-id axis removed as filesystem scope. The
  // canonical evidence location is now the session axis
  // `.peaks/_runtime/<sessionId>/<role>/...` (where `<sessionId>` is the
  // on-disk dir the request artifact lives in; for back-compat with the
  // legacy `_runtime/<sessionId>/` and `.peaks/<sessionId>/` layouts the
  // helper also probes those). When the legacy fallback fires, the gate
  // detail / nextActions surface the `DEPRECATION_LEGACY_PATH_USED`
  // warning so QA / TXT can nudge users to migrate via
  // `peaks workspace migrate`.
  // v2.18.1 bug #5 fix: when `resolvedChangeId` is empty (no RD/QA artifact on
  // disk yet), the canonical session id from the binding-store is the scope.
  //
  // THE RID IS NOT A SCOPE: this chain used to end at `options.rid`, reading
  // EVIDENCE out of a directory named after the rid. An empty scope reads none.
  const rdEvidenceDir =
    resolvedChangeId || options.sessionId || getSessionIdCanonical(options.projectRoot) || '';
  // An empty gate list IS "no evidence read": the resolver walks the gates it is
  // handed, so no second branch has to be kept in step with this one.
  const rdTracker = resolveRdEvidencePaths(
    rdEvidenceDir === '' ? [] : rdGates,
    rdEvidenceDir,
    options.projectRoot,
    options.rid,
    requestType,
    violations,
    nextActions,
    { anyEvidenceResolved: false, allResolvedPathsCanonical: true }
  );

  // Check if RD reached qa-handoff
  if (rdInvoked && !RD_QA_HANDOFF_STATES.has(rdState)) {
    violations.push(
      `RD not ready for QA: state is "${rdState}" — must reach "qa-handoff" (unit tests, karpathy-guidelines §1 Think / §2 Simplicity / §3 Surgical / §4 Goal-Driven, code review, security review complete)`
    );
    nextActions.push(
      `Complete RD gates → peaks request transition ${options.rid} --role rd --state qa-handoff`
    );
  }

  // Check QA phase
  const qaFile = await findRequestFile(options.projectRoot, 'qa', options.rid, sessionId);

  let qaInvoked = false;
  let qaState = 'missing';

  if (qaFile) {
    qaInvoked = true;
    qaState = extractState(qaFile.content);
    markQaRequestGate(qaGates, qaFile.path);
    resolvedChangeId = qaFile.sessionId || resolvedChangeId;
  } else if (qaPhaseRequired) {
    violations.push(
      'QA phase skipped: peaks-qa was never invoked for this request (no QA request artifact found)'
    );
    nextActions.push(
      'Invoke Skill(skill="peaks-qa") with the request-id for functional/performance/security testing'
    );
    qaGates[0]!.detail = 'not found';
  }

  // Check QA evidence files. (The v2.18.1 bug #5 `changeIdForResolver`
  // fallback — current session id when no RD/QA artifact is on disk yet —
  // the security/perf findings branch that was its only consumer.)
  const qaTracker = resolveQaEvidencePaths(
    rdEvidenceDir === '' ? [] : qaGates,
    options.projectRoot,
    rdEvidenceDir,
    requestType,
    options.rid,
    violations,
    nextActions,
    rdTracker
  );
  const anyEvidenceResolved = qaTracker.anyEvidenceResolved;
  const allResolvedPathsCanonical = qaTracker.allResolvedPathsCanonical;

  const backcompatExpiry = await checkExpiredBackCompatCommitGate({
    projectRoot: options.projectRoot,
    sessionId: rdEvidenceDir === '' ? undefined : rdEvidenceDir,
    requestType,
    requestId: options.rid
  });
  violations.push(...backcompatExpiry.violations);
  nextActions.push(...backcompatExpiry.warnings);

  // Check if QA reached verdict-issued
  if (qaInvoked && !QA_COMPLETE_STATES.has(qaState)) {
    violations.push(
      `QA not complete: state is "${qaState}" — must reach "verdict-issued" (functional + performance + security checks done)`
    );
    nextActions.push(
      `Complete QA gates → peaks request transition ${options.rid} --role qa --state verdict-issued`
    );
  }

  // RD invoked without QA — check is moved to AFTER markIfSkipped
  // values are only final after the post-process pass. We track the
  // decision with a placeholder here and resolve it below.
  const rdInvokedWithoutQaRaw = rdInvoked && !qaInvoked;

  // A skipped gate counts as satisfied (`passed = true`); its `status: 'skipped'`
  // signals the bypass downstream, and its missing-evidence violations and
  // nextActions are filtered out because the user chose the skip.
  finalizeSkippedGates(rdGates, qaGates, skippedGateNames, violations);

  // Resolve the "RD invoked without QA" check now that markIfSkipped
  // has run. The check is suppressed when every QA gate is skipped
  // to skip the QA phase).
  if (rdInvokedWithoutQaRaw && qaPhaseRequired) {
    const allQaSkipped = qaGates.every((g) => g.status === 'skipped');
    if (!allQaSkipped) {
      violations.push(
        'CRITICAL: peaks-rd was invoked but peaks-qa was NOT — QA functional/performance/security testing is mandatory after all RD work'
      );
      nextActions.push('MUST invoke Skill(skill="peaks-qa") before declaring workflow complete');
    }
  }

  // `.peaks/memory/*.md` feedback entries must be promoted to an enforcement
  // layer with a real artifact; the scan is non-throwing so a missing or
  // unreadable memory dir reads as "no feedback found, gate passes".
  const feedbackGates = evaluateFeedbackGates(options.projectRoot, violations, nextActions);
  const allFeedbackGatesPassed = feedbackGates.every((g) => g.passed);

  const allRdGatesPassed = rdGates.every((g) => g.passed);
  const allQaGatesPassed = qaGates.every((g) => g.passed);
  const complete =
    rdInvoked &&
    (qaInvoked ? QA_COMPLETE_STATES.has(qaState) : !qaPhaseRequired) &&
    allRdGatesPassed &&
    allQaGatesPassed &&
    allFeedbackGatesPassed &&
    backcompatExpiry.violations.length === 0 &&
    RD_QA_HANDOFF_STATES.has(rdState);

  // 'suffixed' when the contract's current path served the file and 'legacy'
  // when the deprecated fallback did; 'none' if neither gate passed.
  //
  // QA phase to the RD phase, because that is where the current contract puts
  // the evidence (`AUDIT_SECURITY` / `AUDIT_PERF` at `rd:qa-handoff`). The
  // `-<rid>.md` suffix that used to distinguish the forms is a real one again
  // paths; the resolver marks which form served the file with
  // `[LEGACY_EVIDENCE_PATH]`.
  const secGate = rdGates.find((g) => g.name === 'security-review');
  const perfGate = rdGates.find((g) => g.name === 'perf-baseline');
  const formOf = (gate: PipelineGate | undefined): 'suffixed' | 'legacy' =>
    gate?.passed === true && !gate.detail.includes('LEGACY_EVIDENCE_PATH') ? 'suffixed' : 'legacy';
  const secForm = formOf(secGate);
  const perfForm = formOf(perfGate);
  const acceptedForm: 'suffixed' | 'legacy' | 'none' =
    !secGate?.passed && !perfGate?.passed
      ? 'none'
      : secForm === 'legacy' || perfForm === 'legacy'
        ? 'legacy'
        : 'suffixed';
  const gateC: 'pass' | 'fail' = allQaGatesPassed ? 'pass' : 'fail';
  const gateH: 'pass' | 'fail' = allFeedbackGatesPassed ? 'pass' : 'fail';

  // `true` when every resolved gate used the canonical path (or nothing resolved,
  // or every gate was skipped). `false` when one fell back to a legacy form; QA /
  // TXT surface it so the user moves the content with `peaks workspace migrate`.
  const allGatesSkipped = [...rdGates, ...qaGates].every((g) => g.status === 'skipped');
  const usedCanonicalPath = !anyEvidenceResolved || allGatesSkipped || allResolvedPathsCanonical;

  return {
    rid: options.rid,
    sessionId: resolvedChangeId,
    requestType,
    complete,
    rdPhase: { invoked: rdInvoked, state: rdState, gates: rdGates },
    qaPhase: { invoked: qaInvoked, state: qaState, gates: qaGates },
    feedbackPhase: { gates: feedbackGates },
    violations,
    nextActions,
    acceptedForm,
    gateC,
    gateH,
    usedCanonicalPath
  };
}

// External callers import `PipelineGate` / `PipelineVerification` from
// this module. Re-export them under their original names so the call
// sites compile unchanged. The types moved to `pipeline-verify-types.ts`.

export type { PipelineGate, PipelineVerification } from './pipeline-verify-types.js';
