/**
 * Result rendering for request-artifact transitions.
 *
 * Split out of `request-artifact-transition.ts` so the gate pipeline stays
 * within the file-size cap. The transition event is fire-and-forget; the
 * returned envelope carries the updated frontmatter and the prerequisite
 * outcome.
 */
import { emitObservabilityEvent } from '../observability/observability-service.js';
import type { PrerequisiteCheckResult, RequestType } from './artifact-prerequisites.js';
import type { RequestTypeSource } from './request-artifact-metadata.js';
import type { RequestArtifactState } from './request-artifact-state-helpers.js';
import type { RequestArtifactRole } from './artifact-templates.js';
import type { RequestArtifactSummary } from './request-artifact-read.js';

export type TransitionRequestArtifactResult = RequestArtifactSummary & {
  previousState: string;
  content: string;
  bypassedPrerequisites?: PrerequisiteCheckResult;
  /** Soft-passed prerequisites on a SUCCESSFUL transition (set only when non-empty). Never affects `ok`. */
  prerequisiteWarnings?: PrerequisiteCheckResult['warnings'];
};

/** Everything the event and the result need, resolved after the gates pass. */
export type TransitionBuildInput = {
  projectRoot: string;
  role: RequestArtifactRole;
  requestId: string;
  newState: RequestArtifactState;
  sessionId: string;
  path: string;
  requestType: RequestType;
  requestTypeSource: RequestTypeSource;
  previousState: string;
  content: string;
  createdAt?: string;
  timestamp: string;
  reasonForNote: string | undefined;
  prerequisiteResult: PrerequisiteCheckResult;
  allowIncomplete: boolean;
};

export function emitTransitionEvent(input: TransitionBuildInput): void {
  // Fire-and-forget: a failed emit never fails the transition.
  emitObservabilityEvent(
    {
      schemaVersion: 1,
      ts: input.timestamp,
      sessionId: input.sessionId,
      category: 'slice-transition',
      sliceRid: input.requestId,
      detail: {
        from: input.previousState,
        to: input.newState,
        artifactRole: input.role,
        prereqEvaluated: false,
        reason: input.reasonForNote
      }
    },
    { projectRoot: input.projectRoot }
  );
}

export function buildTransitionResult(
  input: TransitionBuildInput
): TransitionRequestArtifactResult {
  const result: TransitionRequestArtifactResult = {
    role: input.role,
    sessionId: input.sessionId,
    requestId: input.requestId,
    path: input.path,
    state: input.newState,
    requestType: input.requestType,
    requestTypeSource: input.requestTypeSource,
    previousState: input.previousState,
    content: input.content
  };
  if (input.createdAt !== undefined) {
    result.createdAt = input.createdAt;
  }
  if (!input.prerequisiteResult.ok && input.allowIncomplete) {
    result.bypassedPrerequisites = input.prerequisiteResult;
  }
  // Soft-passed prerequisites travel on the SUCCESS path too, not only inside
  // the throw above — otherwise `ok: true` drops what it soft-passed.
  if (input.prerequisiteResult.warnings.length > 0) {
    result.prerequisiteWarnings = input.prerequisiteResult.warnings;
  }
  return result;
}
