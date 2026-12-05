/**
 * The two result/option shapes of `checkPrerequisites`, moved out of
 * `artifact-prerequisites.ts` for the file-size cap (the same reason the commit
 * gate and the request-type tables live in siblings). Re-exported from the
 * original module, so every importer keeps its site.
 */
import type { RequestArtifactRole, RequestArtifactState } from './request-artifact-service.js';
import type { RequestType } from './artifact-prerequisites.js';

export type PrerequisiteCheckResult = {
  ok: boolean;
  missing: Array<{ path: string; description: string; kind: 'absent' | 'body' }>;
  /**
   * Missing files inside a back-compat window (see
   * `ArtifactPrerequisite.backCompat`). NOT a failure — the gate does not throw
   * on these, so legacy callers keep working. They ARE reported:
   * `transitionRequestArtifact` copies the list onto its success result and
   * `peaks request transition` prints each one as an envelope warning, so a
   * soft-passed prerequisite is not read as a passed one. `code` is derived per
   * prerequisite (`prerequisite-checks.ts`), so it names which artifact.
   */
  warnings: Array<{ path: string; code: string; message: string; expiredWindow?: string }>;
};

export type CheckPrerequisitesOptions = {
  projectRoot: string;
  /**
   * Durable scope of the artifact (the `.peaks/_runtime/<sessionId>/` directory
   * the file lives in). The gate scans under `.peaks/_runtime/<sessionId>/<role>/`
   * for prerequisite artifacts.
   */
  sessionId: string;
  role: RequestArtifactRole;
  newState: RequestArtifactState;
  requestId: string;
  /**
   * Required, with no default. The `?? DEFAULT_REQUEST_TYPE` that used to sit in
   * `getPrerequisitesFor`'s signature let a caller silently select the `feature`
   * table by omitting an argument; a caller that wants the default now has to
   * write it, and the one place that legitimately substitutes it is the artifact
   * reader (`request-artifact-metadata.ts`), which labels the substitution.
   */
  requestType: RequestType;
  /**
   * False for a caller that is not a state move — the retag command's impact
   * probe reads the table without transitioning anything, and the event stream
   * is read as a record of transitions.
   */
  emitEvents?: boolean;
  /** A release to compare back-compat windows against (tests); defaults to this build. */
  installedVersion?: string;
};
