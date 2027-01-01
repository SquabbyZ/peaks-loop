/**
 *
 * Pure-function classifier (`canSkipSlice`) + side-effecting applicator
 * (`applySkip`). Both are testable without filesystem mocks: injected
 * read/write state functions, the real store in production.
 *
 * Three rules (per RD §Why + Tech Doc §2-4):
 *   - Rule 1 (slice type allowlist): `bugfix` / `feature` / `refactor`
 *     can never skip QA. The allowlist is DERIVED from the pipeline's
 *     QA-free set (`QA_FREE_TYPES`); today that is `docs` / `chore`.
 *   - Rule 2 (one-time semantics): the same skip on the same rid is an
 *     idempotent no-op (`applied: false`); a different one is denied with
 *     `reason: "rid already has a different skip applied"`.
 *   - Rule 3 (role-based authorization): scripts (caller kind derived
 *     from `$PEAKS_CALLER_ID` env var) MUST pass `--i-have-reviewed`
 *     in addition to `--reason`.
 */
import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';
import {
  hasControlChars,
  readSkipState,
  writeSkipState,
  type WorkflowSkipState
} from './workflow-state-store.js';
import { showRequestArtifact } from '../artifacts/request-artifact-service.js';
import type { RequestType } from '../artifacts/artifact-prerequisites.js';
import { QA_FREE_TYPES } from './pipeline-verify-qa-phase.js';
import type {
  ApplySkipResult,
  CallerKind,
  CanSkipVerdict,
  SkipArgs,
  SkipPreflight,
  SliceTypeResult
} from './workflow-skip-service-types.js';
import {
  detectCallerKind,
  parseGatesList,
  pathFromStateFile,
  sameStringSet,
  SCRIPT_CALLER_IDS
} from './workflow-skip-service-helpers.js';

export const SKIPPABLE_TYPES: ReadonlyArray<RequestType> = QA_FREE_TYPES;

export type { ApplySkipResult, CanSkipVerdict, SkipArgs };
export { detectCallerKind, parseGatesList };

/**
 * Pure three-rule classifier. Does NOT touch the filesystem; the
 * `currentState` argument is the result of a prior `readSkipState`
 * call (or null if no state file exists). The slice type is
 * read from the RD request artifact via `showRequestArtifact`.
 *
 * Returns a verdict; the caller is expected to either apply or
 * surface the rejection reason. Reasons are user-readable English
 * suitable for the `nextActions` envelope.
 */
/** Argument validation + caller kind + rule 3 (no filesystem). */
function preflightSkip(args: SkipArgs): SkipPreflight {
  if (args.reason.trim().length === 0 || hasControlChars(args.reason)) {
    return {
      ok: false,
      verdict: {
        allowed: false,
        reason:
          'skip requires a single-line --reason; what is the user-visible justification for this QA bypass?'
      }
    };
  }
  const gates = parseGatesList(args.gatesRaw);
  if (gates.length === 0 || gates.some(hasControlChars)) {
    return {
      ok: false,
      verdict: {
        allowed: false,
        reason:
          '--gates must list at least one single-line gate name (e.g. "QA" or "QA,slice-check")'
      }
    };
  }

  const callerKind = args.callerKind ?? 'human';
  // Rule 3: script callers must carry --i-have-reviewed.
  if (callerKind === 'script' && args.iHaveReviewed !== true) {
    return {
      ok: false,
      verdict: { allowed: false, reason: 'script caller must pass --i-have-reviewed' }
    };
  }
  return { ok: true, gates, callerKind };
}

/** Read the slice type from the RD request artifact. */
async function readSliceType(projectRoot: string, rid: string): Promise<SliceTypeResult> {
  try {
    const rdArtifact = await showRequestArtifact({ projectRoot, role: 'rd', requestId: rid });
    if (rdArtifact === null) {
      return {
        ok: false,
        verdict: {
          allowed: false,
          reason: `RD request artifact not found for rid "${rid}"; cannot determine slice type`
        }
      };
    }
    return { ok: true, sliceType: rdArtifact.requestType };
  } catch (error) {
    return {
      ok: false,
      verdict: {
        allowed: false,
        reason: `failed to read slice type from RD artifact: ${error instanceof Error ? error.message : 'unknown error'}`
      }
    };
  }
}

export async function canSkipSlice(
  projectRoot: string,
  sessionId: string,
  args: SkipArgs,
  currentState: WorkflowSkipState | null
): Promise<CanSkipVerdict> {
  const pre = preflightSkip(args);
  if (!pre.ok) return pre.verdict;
  const { gates, callerKind } = pre;

  const resolved = await readSliceType(projectRoot, args.rid);
  if (!resolved.ok) return resolved.verdict;
  const { sliceType } = resolved;

  // Rule 1: type allowlist.
  if (!SKIPPABLE_TYPES.includes(sliceType)) {
    return {
      allowed: false,
      reason: `slice type "${sliceType}" cannot skip QA (QA-free types: ${SKIPPABLE_TYPES.join(', ')})`,
      sliceType
    };
  }

  // Rule 2: one-time semantics — same skip on the same rid is idempotent.
  if (currentState !== null) {
    const sameGates = sameStringSet(currentState.skippedGates, gates);
    if (sameGates) {
      return { allowed: true, reason: null, sliceType, callerKind };
    }
    return {
      allowed: false,
      reason: `rid already has a different skip applied (existing: [${currentState.skippedGates.join(', ')}]; requested: [${gates.join(', ')}]); abandon or amend manually`,
      sliceType
    };
  }

  return { allowed: true, reason: null, sliceType, callerKind };
}

/**
 * Apply a skip. Caller is expected to have already called
 * `canSkipSlice` and received `allowed: true`. The function is
 * still defensive — if the verdict is `allowed: false`, it returns
 * the rejection as `applied: false` without writing.
 */
/** The rejection envelope (nothing written). */
function rejectedSkip(args: SkipArgs, reason: string): ApplySkipResult {
  return {
    applied: false,
    idempotent: false,
    skippedGates: parseGatesList(args.gatesRaw),
    rid: args.rid,
    persistedTo: null,
    reason
  };
}

/** Build and persist the skip state; returns the artifact path. */
function persistSkip(
  projectRoot: string,
  sessionId: string,
  args: SkipArgs,
  { gates, callerKind }: { gates: string[]; callerKind: CallerKind }
): string {
  const state: WorkflowSkipState = {
    rid: args.rid,
    skippedGates: gates,
    skipReason: args.reason.trim(),
    skipAppliedAt: new Date().toISOString(),
    skipAppliedBy: resolveSkipAppliedBy(),
    callerKind
  };
  return writeSkipState(projectRoot, sessionId, state);
}

export async function applySkip(
  projectRoot: string,
  sessionId: string,
  args: SkipArgs
): Promise<ApplySkipResult> {
  const verdict = await canSkipSlice(
    projectRoot,
    sessionId,
    args,
    readSkipState(projectRoot, sessionId, args.rid)
  );
  if (!verdict.allowed) {
    return rejectedSkip(args, verdict.reason);
  }

  const gates = parseGatesList(args.gatesRaw);
  const existing = readSkipState(projectRoot, sessionId, args.rid);
  if (existing !== null && sameStringSet(existing.skippedGates, gates)) {
    // Idempotent re-skip.
    return {
      applied: false,
      idempotent: true,
      skippedGates: existing.skippedGates,
      rid: args.rid,
      persistedTo: pathFromStateFile(projectRoot, sessionId, args.rid),
      sliceType: verdict.sliceType
    };
  }

  if (args.dryRun === true) {
    return {
      applied: false,
      idempotent: false,
      skippedGates: gates,
      rid: args.rid,
      persistedTo: null,
      sliceType: verdict.sliceType,
      reason: 'dry-run: no state written'
    };
  }

  return {
    applied: true,
    idempotent: false,
    skippedGates: gates,
    rid: args.rid,
    persistedTo: persistSkip(projectRoot, sessionId, args, {
      gates,
      callerKind: verdict.callerKind
    }),
    sliceType: verdict.sliceType
  };
}

/** Resolve the author of the skip. Reads `git config --global user.name`
 *  synchronously, falling back to the OS user and then 'unknown'. A value
 *  carrying a control character is not written (the reader would refuse it). */
function resolveSkipAppliedBy(): string {
  try {
    const out = execFileSync('git', ['config', '--global', 'user.name'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true
    });
    const trimmed = out.trim();
    if (trimmed.length > 0) {
      return hasControlChars(trimmed) ? 'unknown' : trimmed;
    }
  } catch (error: unknown) {
    // fall through
    void error;
  }
  try {
    const info = userInfo();
    return hasControlChars(info.username) ? 'unknown' : info.username;
  } catch {
    return 'unknown';
  }
}

/** Exposed for tests. */
export const _internal = { SKIPPABLE_TYPES, SCRIPT_CALLER_IDS, sameStringSet };
