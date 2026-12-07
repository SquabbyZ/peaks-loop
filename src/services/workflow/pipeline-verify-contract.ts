import {
  getPrerequisitesFor,
  type ArtifactPrerequisite,
  type RequestType
} from '../artifacts/artifact-prerequisites.js';
import * as qaPhase from './pipeline-verify-qa-phase.js';
import {
  showRequestArtifact,
  type RequestArtifactRole,
  type RequestArtifactState
} from '../artifacts/request-artifact-service.js';
import { readArtifactState } from '../artifacts/request-artifact-state-helpers.js';
import type { PipelineGate } from './pipeline-verify-types.js';

export function extractState(markdown: string): string {
  return readArtifactState(markdown) ?? 'unknown';
}

/** The rid's artifact file, read from ONE session: `sessionId` is required, and
 *  `null` — no resolvable scope — means NO CARRIER, never a scan (that branch
 *  reads every directory under `.peaks/_runtime/` and takes the first name that
 *  sorts). The dir the file was FOUND in comes back as `sessionId`. */
export async function findRequestFile(
  projectRoot: string,
  role: string,
  rid: string,
  sessionId: string | null
): Promise<{ path: string; content: string; sessionId: string } | null> {
  if (sessionId === null) return null;
  const artifact = await showRequestArtifact({
    projectRoot,
    role: role as 'prd' | 'ui' | 'rd' | 'qa' | 'sc',
    requestId: rid,
    sessionId
  });
  if (artifact === null) return null;
  return { path: artifact.path, content: artifact.content, sessionId: artifact.sessionId };
}

/**
 * The prerequisite the contract carries for `probeName`, or null when it
 * carries none. `contractEvidencePaths` is this object's path projection; the
 * BODY contract (`mustContain` / `mustContainAny` / `headingMustContain`) rides
 * on the same object, which is why `contractBodyViolations` consults it
 * instead of probing for the file's existence alone.
 */
export function contractPrerequisite(
  role: RequestArtifactRole,
  state: RequestArtifactState,
  requestType: RequestType,
  probeName: string
): ArtifactPrerequisite | null {
  for (const prereq of getPrerequisitesFor(role, state, requestType)) {
    const legacyPaths = [
      ...(prereq.legacyRelativePath !== undefined ? [prereq.legacyRelativePath] : []),
      ...(prereq.legacyRelativePaths ?? [])
    ];
    if (prereq.relativePath !== probeName && !legacyPaths.includes(probeName)) continue;
    return prereq;
  }
  return null;
}

export function contractEvidencePaths(
  role: RequestArtifactRole,
  state: RequestArtifactState,
  requestType: RequestType,
  probeName: string
): string[] | null {
  const prereq = contractPrerequisite(role, state, requestType, probeName);
  if (prereq === null) return null;
  const legacyPaths = [
    ...(prereq.legacyRelativePath !== undefined ? [prereq.legacyRelativePath] : []),
    ...(prereq.legacyRelativePaths ?? [])
  ];
  return [prereq.relativePath, ...legacyPaths.filter((legacy) => legacy !== prereq.relativePath)];
}

/**
 * The QA phase's gate list for one type.
 *
 * Both halves are read off the type's own table. WHICH EVIDENCE the phase owes is
 * the type's `qa:` row, resolved through the same contract accessor
 * `rdGatesForType` uses — a row the contract carries builds its gate, a row it
 * does not carry builds none. WHETHER the phase exists at all is
 * `typeRequiresQaPhase`, the same call the checker makes, which is the part that
 * used to be a list of three request types named here. The derivation and the
 * arming that keeps it total are `pipeline-verify-qa-phase.ts`.
 *
 * Two of the six types are why this reads the table instead of naming its
 * members. The minimal table — docs and chore — carries no `qa:` row, so those
 * types owe no QA evidence and get an empty list; that is how both the checker
 * and the commit-time carrier learn there is no phase to report. Config carries
 * exactly one QA row instead: a test report, and no test cases. The member list
 * was wrong about both, in opposite directions: one type was asked for a phase it
 * does not owe, and the other never for the evidence its transition requires.
 */
export function qaGatesForType(requestType: RequestType): PipelineGate[] {
  return qaPhase.qaPhaseGates(
    qaPhase.typeRequiresQaPhase(requestType),
    qaPhase.QA_EVIDENCE_GATES.filter((gate) =>
      qaPhase.QA_STATES.some(
        (state) => contractEvidencePaths('qa', state, requestType, gate.relativePath) !== null
      )
    )
  );
}

export const RD_QA_HANDOFF_STATES = new Set(['qa-handoff', 'handed-off', 'implemented']);
export const QA_COMPLETE_STATES = new Set(['verdict-issued']);

export interface CanonicalPathTracker {
  anyEvidenceResolved: boolean;
  allResolvedPathsCanonical: boolean;
}
