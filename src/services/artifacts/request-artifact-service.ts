/**
 * Request-artifact service — template surface, creation, reads, and
 * state transitions.
 *
 * The implementation is split by role beside this file: creation
 * (`request-artifact-create.ts`), reads (`request-artifact-read.ts`),
 * transitions (`request-artifact-transition.ts`), and shared role / path /
 * listing helpers (`request-artifact-shared.ts`). The re-exports below keep
 * every existing import path working, including the template and state-helper
 * surfaces this module has always forwarded.
 */

export {
  VALID_REQUEST_TYPES,
  DEFAULT_REQUEST_TYPE,
  isRequestType,
  type RequestType
} from './artifact-prerequisites.js';

export type { RequestArtifactRole } from './artifact-templates.js';
export {
  formatHandoffPath,
  formatCommitBoundaryPath,
  formatSkillUsageLessonsPath
} from './artifact-templates.js';

export { REQUEST_ID_PATTERN } from './request-id.js';

export {
  allowedStatesForRole,
  FileSizeViolationError,
  LintGateError,
  PrerequisitesNotSatisfiedError,
  TypeSanityViolationError,
  updateStatusBlock
} from './request-artifact-state-helpers.js';
export type { RequestArtifactState } from './request-artifact-state-helpers.js';

export {
  createRequestArtifact,
  type CreateRequestArtifactOptions,
  type CreateRequestArtifactResult
} from './request-artifact-create.js';

export {
  listRequestArtifacts,
  showRequestArtifact,
  type ListRequestArtifactsOptions,
  type RequestArtifactSummary,
  type ShowRequestArtifactOptions,
  type ShowRequestArtifactResult
} from './request-artifact-read.js';

export {
  transitionRequestArtifact,
  type TransitionRequestArtifactOptions,
  type TransitionRequestArtifactResult
} from './request-artifact-transition.js';
