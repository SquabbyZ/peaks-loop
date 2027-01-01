/**
 * Request-artifact state transitions for `peaks request transition`.
 *
 * Split out of `request-artifact-service.ts`. The gate order is load-bearing:
 * mode confirmation, legal state step, prerequisites, type sanity, lint gate,
 * then the role-specific RD gates; the frontmatter update and the transition
 * event follow only after every gate passes.
 */
import { writeFile } from 'node:fs/promises';

import { requireUserConfirmation } from '../mode/mode-enforcement.js';
import { checkTypeSanity } from '../scan/type-sanity-service.js';
import {
  checkPrerequisites,
  type PrerequisiteCheckResult,
  type RequestType
} from './artifact-prerequisites.js';
import { lintRequestArtifact } from './artifact-lint-service.js';
import {
  ALLOWED_STATES_PER_ROLE,
  LintGateError,
  PrerequisitesNotSatisfiedError,
  TypeSanityViolationError,
  updateStatusBlock,
  type RequestArtifactState
} from './request-artifact-state-helpers.js';
import { assertLegalStateStep } from './request-state-order.js';
import { REQUEST_ID_PATTERN } from './request-id.js';
import { isRdGatePhase, runRdTransitionGates } from './rd-transition-gates.js';
import type { RequestArtifactRole } from './artifact-templates.js';
import {
  showRequestArtifact,
  type ShowRequestArtifactOptions,
  type ShowRequestArtifactResult
} from './request-artifact-read.js';
import { VALID_ROLES, defaultClock } from './request-artifact-shared.js';

export type TransitionRequestArtifactOptions = {
  role: RequestArtifactRole;
  requestId: string;
  projectRoot: string;
  newState: RequestArtifactState;
  sessionId?: string;
  reason?: string;
  allowIncomplete?: boolean;
  confirmed?: boolean;
  forceConfirm?: boolean;
  typeSanityCheck?: { projectRoot: string; declaredType: RequestType };
  clock?: () => string;
};

import {
  buildTransitionResult,
  emitTransitionEvent,
  type TransitionBuildInput,
  type TransitionRequestArtifactResult
} from './request-artifact-transition-result.js';
export type { TransitionRequestArtifactResult };

export async function transitionRequestArtifact(
  options: TransitionRequestArtifactOptions
): Promise<TransitionRequestArtifactResult | null> {
  assertTransitionOptions(options);

  const existing = await resolveExistingArtifact(options);
  if (existing === null) {
    return null;
  }

  await requireTransitionConfirmation(options);

  // A forward jump past an intermediate state is refused (request-state-order.ts).
  assertLegalStateStep(
    options.role,
    existing.state,
    options.newState,
    options.allowIncomplete === true
  );

  const prerequisiteResult = await checkTransitionPrerequisites(options, existing);
  assertTypeSanity(options);
  await assertLintGate(options, existing);

  // The phase test is a predicate, so the narrowed state reaches the gate.
  const gateBypassNote = runRdGateIfNeeded(options, existing);

  const clock = options.clock ?? defaultClock;
  const timestamp = clock();
  const reasonForNote = buildReasonNote(options, prerequisiteResult, gateBypassNote);
  const { updated, previousState } = await applyStatusWrite(
    existing,
    options,
    timestamp,
    reasonForNote
  );

  const write: TransitionBuildInput = {
    projectRoot: options.projectRoot,
    role: options.role,
    requestId: options.requestId,
    newState: options.newState,
    sessionId: existing.sessionId,
    path: existing.path,
    requestType: existing.requestType,
    requestTypeSource: existing.requestTypeSource,
    previousState,
    content: updated,
    timestamp,
    reasonForNote,
    prerequisiteResult,
    allowIncomplete: options.allowIncomplete === true
  };
  if (existing.createdAt !== undefined) {
    write.createdAt = existing.createdAt;
  }
  emitTransitionEvent(write);
  return buildTransitionResult(write);
}

function assertTransitionOptions(options: TransitionRequestArtifactOptions): void {
  if (!VALID_ROLES.has(options.role)) {
    throw new Error(`Invalid role: ${String(options.role)} (expected prd, ui, rd, qa, sc, design)`);
  }
  if (!REQUEST_ID_PATTERN.test(options.requestId)) {
    throw new Error(
      `Invalid request id: ${options.requestId} (expected letters, digits, dots, underscores, or dashes)`
    );
  }
  const allowed = ALLOWED_STATES_PER_ROLE[options.role];
  if (!allowed.includes(options.newState)) {
    throw new Error(
      `Invalid state for role ${options.role}: ${options.newState} (expected one of ${allowed.join(', ')})`
    );
  }
}

async function resolveExistingArtifact(
  options: TransitionRequestArtifactOptions
): Promise<ShowRequestArtifactResult | null> {
  const showOptions: ShowRequestArtifactOptions = {
    projectRoot: options.projectRoot,
    role: options.role,
    requestId: options.requestId
  };
  if (options.sessionId !== undefined) {
    showOptions.sessionId = options.sessionId;
  }
  return showRequestArtifact(showOptions);
}

async function requireTransitionConfirmation(
  options: TransitionRequestArtifactOptions
): Promise<void> {
  // Mode enforcement: require user confirmation in assisted/strict modes
  const transitionKey = transitionKeyFor(options.role, options.newState);
  await requireUserConfirmation({
    projectRoot: options.projectRoot,
    transitionKey,
    confirmed: options.confirmed,
    forceConfirm: options.forceConfirm
  });
}

function transitionKeyFor(
  role: RequestArtifactRole,
  state: RequestArtifactState
): `${RequestArtifactRole}:${RequestArtifactState}` {
  return `${role}:${state}`;
}

async function checkTransitionPrerequisites(
  options: TransitionRequestArtifactOptions,
  existing: ShowRequestArtifactResult
): Promise<PrerequisiteCheckResult> {
  const prerequisiteResult = await checkPrerequisites({
    projectRoot: options.projectRoot,
    sessionId: existing.sessionId,
    role: options.role,
    newState: options.newState,
    requestId: options.requestId,
    requestType: existing.requestType
  });

  if (!prerequisiteResult.ok && options.allowIncomplete !== true) {
    throw new PrerequisitesNotSatisfiedError({
      role: options.role,
      newState: options.newState,
      sessionId: existing.sessionId,
      missing: prerequisiteResult.missing,
      warnings: prerequisiteResult.warnings
    });
  }
  return prerequisiteResult;
}

/** Type sanity check for PRD handoff. */
function assertTypeSanity(options: TransitionRequestArtifactOptions): void {
  if (
    options.typeSanityCheck === undefined ||
    options.role !== 'prd' ||
    options.newState !== 'handed-off'
  ) {
    return;
  }
  const sanityReport = checkTypeSanity({
    projectRoot: options.typeSanityCheck.projectRoot,
    declaredType: options.typeSanityCheck.declaredType
  });
  if (!sanityReport.consistent) {
    throw new TypeSanityViolationError(
      options.typeSanityCheck.declaredType,
      sanityReport.suggestedTypes,
      sanityReport.rationale
    );
  }
}

/** Lint gate: when transitioning OUT of draft, lint must pass (unless --allow-incomplete). */
async function assertLintGate(
  options: TransitionRequestArtifactOptions,
  existing: ShowRequestArtifactResult
): Promise<void> {
  if (existing.state !== 'draft' || options.allowIncomplete === true) {
    return;
  }
  const lintReport = await lintRequestArtifact({
    projectRoot: options.projectRoot,
    role: options.role,
    requestId: options.requestId,
    sessionId: existing.sessionId
  });
  if (lintReport === null || lintReport.ok) {
    return;
  }
  const errors = lintReport.findings.filter((f) => f.severity === 'error');
  if (errors.length > 0) {
    throw new LintGateError(options.role, options.newState, errors, lintReport.path);
  }
}

function runRdGateIfNeeded(
  options: TransitionRequestArtifactOptions,
  existing: ShowRequestArtifactResult
): string | null {
  if (!(options.role === 'rd' && isRdGatePhase(options.newState))) {
    return null;
  }
  return runRdTransitionGates({
    projectRoot: options.projectRoot,
    declaredType: existing.requestType,
    allowIncomplete: options.allowIncomplete === true,
    phase: options.newState,
    requestId: options.requestId,
    sessionId: existing.sessionId
  });
}

function buildReasonNote(
  options: TransitionRequestArtifactOptions,
  prerequisiteResult: PrerequisiteCheckResult,
  gateBypassNote: string | null
): string | undefined {
  const bypassNote =
    !prerequisiteResult.ok && options.allowIncomplete === true
      ? `bypassed prerequisites (${prerequisiteResult.missing.map((entry) => entry.path).join(', ')})`
      : undefined;
  const combinedReason = [options.reason, bypassNote, gateBypassNote ?? undefined]
    .filter((part): part is string => part !== undefined && part.length > 0)
    .join(' | ');
  return combinedReason.length > 0 ? combinedReason : undefined;
}

/** Rewrite the frontmatter status block and return what changed. */
async function applyStatusWrite(
  existing: ShowRequestArtifactResult,
  options: TransitionRequestArtifactOptions,
  timestamp: string,
  reasonForNote: string | undefined
): Promise<{ updated: string; previousState: string }> {
  const { updated, previousState } = updateStatusBlock(
    existing.content,
    options.newState,
    timestamp,
    reasonForNote
  );
  await writeFile(existing.path, updated, 'utf8');
  return { updated, previousState };
}
